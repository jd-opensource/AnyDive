"""Overlap immutable visual requests. Only Controller can issue a device action."""

import asyncio
from dataclasses import dataclass
from time import monotonic

from . import diagnostics as log, navigation
from ..android import Frame, changed, invalidated
from .vision import PipelinedReader

MAX_DECISIONS = 100
DECISION_LIMIT_MESSAGE = f"已达 {MAX_DECISIONS} 次决策上限，等待新指令"


@dataclass
class Prediction:
    frame: Frame
    context: dict
    origin: str
    started: float
    edit_epoch: int
    serial: int
    task: asyncio.Task | None = None
    sent: bool = False

    def stale_scroll(self, device):
        if self.origin != "settle":
            return None
        if (device.editing or device.edit_epoch != self.edit_epoch
                or getattr(device, "serial", 0) != self.serial or getattr(device, "pending", None)):
            return "user_interrupted"
        if self.frame is not device.frame:
            return "screen_changed"
        return None


class Duplex:
    """One revision, at most two HTTP readers and one uncommitted prediction."""

    def __init__(self, device, model, guard, *, handset=False):
        self.handset = handset
        self.device, self.model, self.guard = device, model, guard
        self.live = set()
        self.warm = None
        self.retired = None
        self.stats = dict(
            requests=0,
            superseded=0,
            overlaps=0,
            prefetched=0,
            promoted=0,
            discarded=0,
            during_action=0,
            voice_hits=0,
        )
        self.slots = asyncio.Semaphore(2)
        self.raced_steps = set()
        self.parallel_navigation = bool(
            handset and getattr(model, "parallel_navigation", False) is True
            and getattr(device, "unified", False) and getattr(device, "visual_only", False)
            and not getattr(device, "fast_demo", False))

    async def close(self):
        tasks = list(self.live)
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        # gather can return before the done callbacks of already finished tasks.
        self.live.difference_update(tasks)
        self.warm = self.retired = None

    def _finished(self, task):
        self.live.discard(task)
        if not task.cancelled():
            task.exception()  # A discarded speculative request may have failed.

    def _launch(self, frame, context, origin, action=None):
        self.guard()
        if self.stats["requests"] >= MAX_DECISIONS:
            raise RuntimeError(DECISION_LIMIT_MESSAGE)
        self.stats["requests"] += 1
        number = self.stats["requests"]
        prediction = Prediction(frame, context, origin, monotonic(),
                                getattr(self.device, "edit_epoch", 0), getattr(self.device, "serial", 0))
        old, self.retired = self.retired, None

        def sent():
            prediction.sent = True
            if action is not None and not action.done():
                self.stats["during_action"] += 1
            if old and not old.task.done():
                if old.sent:
                    self.stats["overlaps"] += 1
                old.task.cancel()

        async def request():
            try:
                async with self.slots:
                    self.guard()
                    line = await log.decide(
                        self.model,
                        frame,
                        context,
                        number=number,
                        origin=origin,
                        on_sent=sent,
                    )
                    return line, round(1000 * (monotonic() - prediction.started))
            finally:
                if old and not old.task.done():
                    old.task.cancel()

        prediction.task = asyncio.create_task(request())
        self.live.add(prediction.task)
        prediction.task.add_done_callback(self._finished)
        return prediction

    def prefetch(self, frame, context, origin, action=None):
        if (self.parallel_navigation and origin == "settle" and self.warm
                and self.warm.origin == "settle" and frame is not self.warm.frame
                and self.warm.edit_epoch == self.device.edit_epoch):
            # Phone bounds the replacement count per gesture. Leave the last
            # request slot for a normal decision on the settled scene.
            self.discard_warm("updated_scroll")
        if (
            self.warm
            or not self.device.online
            or invalidated(self.device, frame)
            or self.stats["requests"] >= MAX_DECISIONS
            or (origin == "settle" and self.stats["requests"] >= MAX_DECISIONS - 1)
        ):
            return
        self.stats["prefetched"] += 1
        self.warm = self._launch(frame, context, origin, action)

    def discard_warm(self, reason="unused_prefetch"):
        p, self.warm = self.warm, None
        if p:
            self.stats["discarded"] += 1
            log.event("decision.discard", origin=p.origin, frame=p.frame.seq,
                      reason=reason)
            p.task.cancel()

    def current(self, prediction):
        d = self.device
        return (d.online and not d.pending and not d.editing and d.frame is prediction.frame
                and d.edit_epoch == prediction.edit_epoch and d.serial == prediction.serial
                and not invalidated(d, prediction.frame))

    async def _race(self, primary, reader):
        """A second read has no authority to write, submit, or bypass the main plan."""
        backup = self._launch(primary.frame, primary.context, "race")
        try:
            done, _ = await asyncio.wait((primary.task, backup.task),
                                         return_when=asyncio.FIRST_COMPLETED)
            self.guard()
            if (primary.task not in done and not backup.task.cancelled()
                    and not backup.task.exception() and self.current(backup)
                    and navigation.verified(backup.task.result()[0], backup.context,
                                            backup.frame, reader.prepared(backup.frame))):
                log.event("race.result", result="verified", frame=backup.frame.seq)
                return backup
            log.event("race.result", result="primary" if primary.task in done else "unverified",
                      frame=primary.frame.seq)
            await primary.task
            return primary
        finally:
            for item in (primary, backup):
                if not item.task.done():
                    item.task.cancel()
            await asyncio.gather(primary.task, backup.task, return_exceptions=True)

    async def observe_action(self, action, before, context):
        # Prefetch from the next capture. Only the desktop waits for quiet pixels.
        while True:
            await asyncio.sleep(0.03)
            self.guard()
            frame = self.device.frame
            if (
                not self.device.online
                or not frame
                or frame.seq <= before.seq
                or not changed(before, frame)
            ):
                continue
            # Only speculative work waits here. A real ACK never waits for this timer.
            await asyncio.sleep(0.04 if self.handset else 0.18)
            self.guard()
            if self.device.online and (self.handset or not changed(frame, self.device.frame)):
                self.prefetch(self.device.frame, context, "action", action)
                return

    async def decide(self, frame, context):
        self.guard()
        p, self.warm = self.warm, None
        if p:
            # History, goal and feedback must all match the actual receipt.
            # Scroll decisions also need the same original selection and final frame.
            stale = p.stale_scroll(self.device)
            if p.origin == "transcript" and (not self.current(p) or p.context != context):
                stale = "voice_context_changed"
            if (stale == "screen_changed" and self.parallel_navigation and frame is self.device.frame
                    and context.get("scroll_start_frame") and not changed(p.frame, frame)):
                # Only keep reading. Validate the actual action and its whole
                # row below, and return the original frame for the strip check.
                stale = None
            if p.origin == "settle" and not stale and p.context != context:
                stale = "context_changed"
            if (
                not self.device.online
                or invalidated(self.device, p.frame)
                or stale
                or ((not self.handset or context.get("watch_evidence")) and changed(p.frame, frame))
                or p.context.get("reference_data") != context.get("reference_data")
                or any(
                    p.context.get(k) != v
                    for k, v in context.items()
                    if k != "past_frames"
                )
                or p.task.cancelled()
                or (p.task.done() and p.task.exception())
            ):
                self.stats["discarded"] += 1
                log.event(
                    "decision.discard",
                    origin=p.origin,
                    frame=p.frame.seq,
                    reason=stale or "unused_prefetch",
                )
                p.task.cancel()
                p = None
        if not p:
            p = self._launch(frame, context, "plan")

        lead = log.elapsed(p.started)
        if self.handset:
            # Unrelated capture updates must not cancel or restart a mobile plan.
            reader = getattr(self.device, "reader", None)
            stage = context.get("navigation_step", 0)
            if (self.parallel_navigation and isinstance(reader, PipelinedReader)
                    and p.origin == "plan" and (stage or self.stats["requests"] == 1)
                    and stage not in self.raced_steps
                    and self.stats["requests"] < MAX_DECISIONS - 1 and self.current(p)
                    and navigation.eligible(context)):
                self.raced_steps.add(stage)
                race = asyncio.create_task(self._race(p, reader))
                await reader.during_plan(race)
                p = race.result()
                if p.origin == "race" and not self.current(p):
                    log.event("decision.discard", origin=p.origin, frame=p.frame.seq,
                              reason="race_scene_changed")
                    return None
            elif (isinstance(reader, PipelinedReader) and context.get("action_plan")
                    and not context.get("verify_result") and not p.task.done()):
                await reader.during_plan(p.task)
            else:
                await p.task
        while not p.task.done():
            await asyncio.wait({p.task}, timeout=0.08)
            self.guard()
            current = self.device.frame
            if not self.device.online or not current or (
                current is not p.frame and changed(p.frame, current)
            ):
                # Detach immediately. Let the next request upload before
                # cancelling this reader. No stale result can reach dispatch.
                self.stats["superseded"] += 1
                log.event(
                    "decision.discard",
                    origin=p.origin,
                    frame=p.frame.seq,
                    reason="screen_changed",
                )
                if not p.sent or p.task.done():
                    p.task.cancel()
                else:
                    self.retired = p
                return None
        self.guard()
        line, ms = p.task.result()
        if p.origin == "transcript" and not self.current(p):
            log.event("decision.discard", origin=p.origin, frame=p.frame.seq,
                      reason="voice_context_changed")
            return None
        stale = p.stale_scroll(self.device)
        if (stale == "screen_changed" and self.parallel_navigation and self.device.online
                and context.get("scroll_start_frame") and p.context == context
                and not invalidated(self.device, p.frame)
                and navigation.stable_tap(line, p.frame, self.device.frame)):
            log.event("swipe.revalidated", frame=p.frame.seq, current=self.device.frame.seq)
            stale = None
        if stale:
            self.stats["discarded"] += 1
            log.event("decision.discard", origin=p.origin, frame=p.frame.seq, reason=stale)
            return None
        if p.origin != "plan":
            self.stats["promoted"] += 1
            log.event("decision.promote", origin=p.origin, frame=p.frame.seq, ms=ms,
                      overlap_ms=min(lead, ms))
            if p.origin in ("voice", "transcript"):
                self.stats["voice_hits"] += 1
        return p.frame, line, ms
