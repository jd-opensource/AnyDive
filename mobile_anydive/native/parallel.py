"""One handset session. Observers and predictions read, only one worker acts."""

import asyncio
from collections import deque
from dataclasses import dataclass, field
import re
from time import monotonic

from . import diagnostics as log, navigation, plans, safety, speech, watch
from .controller import Controller, is_stop, plan_context, recent_frames
from .duplex import Duplex
from .intent import Reference


MAX_WATCHES = 2
MAX_WAITING = 8
CORRECTION = re.compile(
    r"^(?:请|帮我|麻烦|你|先|\s)*(?:等(?:等|一下)[，,。！!\s]+(?=先|改|别|不用|不要)|"
    r"不对|纠正|改口|改成|改为|换成|说错了|取消上|停止上|"
    r"不要再|别再|不用了|算了|不要发|别发|停止发送|不发了|打断|改一下|instead\b|cancel\b)", re.I
)
FOLLOW_UP = re.compile(
    r"^(?:请|你|帮我|麻烦|\s)*(?:接着|然后|再|之后|继续|顺便|等.+?再|完成后|下一步|"
    r"and then\b|after\b|next\b)", re.I
)


def command_key(text):
    # Only normalise openings and terminal punctuation, never message content.
    if safety.constraint(text) != "automatic" or re.search(r"发|回复|输入|写|说|[“「\"]", text):
        return text
    return re.sub(r"^(?:麻烦|请|你|帮我|替我|给我|\s)+", "", text).rstrip("。！! ")


@dataclass
class Work:
    number: int
    text: str
    voice: bool
    runner: Controller
    planner: Duplex
    trigger: str | None
    submission: plans.PendingSubmission | None
    confirm: bool
    queued: float
    predicted: tuple | None = None
    attempts: int = 0
    events: deque = field(default_factory=lambda: deque(maxlen=24))
    execution: asyncio.Task | None = None
    superseded: bool = False


class ParallelSession:
    """Used only by the continuous duplex phone transport."""

    duplex = continuous = handset = True

    def __init__(self, device, model, emit):
        self.device, self.model, self.emit = device, model, emit
        self.monitors = {}
        self.observers = {}
        self.queue = deque()
        self.worker = self.current = self.pending = self.pending_submission = None
        self.sequence = 0
        self.recent = deque(maxlen=24)
        self.requests = deque(maxlen=3)
        self.history = deque(maxlen=8)
        self.reference = None
        self.halted = False

    @property
    def watching(self):
        return bool(self.monitors)

    @property
    def job(self):
        return self.worker or next(iter(self.monitors.values()), None)

    def _runner(self):
        self.sequence += 1
        runner = Controller(self.device, self.model, self._emit, duplex=True)
        runner.handset = runner.continuous = runner.parallel = True
        runner.rev = self.sequence
        return runner

    async def _watch_status(self):
        count = len(self.monitors)
        # Keep the original wire keys for installed clients.
        limits = [safety.constraint(text) for text in self.monitors if watch.follow_up(self.device, text)]
        replies, previews = limits.count("automatic"), limits.count("preview")
        log.event("watch.active", count=count, replies=replies, previews=previews)
        if self.device.online:
            await self.emit("monitors", count=count, replies=replies, previews=previews)

    async def _emit(self, kind, **values):
        if kind == "result" and values.get("state") == "ask":
            # A simple question about an unstarted foreground goal is local
            # to that goal. Previews and takeovers still halt unattended work.
            if not (self.current and self.current.runner.clarification):
                self._interrupt()
        if self.current and kind == "status" and values.get("state") == "watch":
            return
        await self.emit(kind, **values)

    async def _drop_waiting(self):
        waiting, self.queue = self.queue, deque()
        for work in waiting:
            await work.planner.close()

    async def discard_preview(self):
        pending, self.pending = self.pending, None
        if pending:
            await pending[1].close()

    def _interrupt(self):
        self.halted = True
        tasks = list(self.monitors.values())
        # A takeover can be requested from inside the current child itself.
        if self.worker and not (self.current and self.current.execution is asyncio.current_task()):
            tasks.append(self.worker)
        if self.current and self.worker in tasks and self.worker is not asyncio.current_task():
            self.current.runner.rev += 1
        for task in tasks:
            if task is not asyncio.current_task() and not task.cancelling():
                task.cancel()
        return tasks

    async def stop(self):
        tasks = self._interrupt()
        await asyncio.gather(*tasks, return_exceptions=True)
        await self._drop_waiting()
        await self.discard_preview()
        self.monitors.clear()
        self.observers.clear()
        self.worker = self.current = self.pending_submission = None
        self.reference = None
        self.history.clear()
        self.requests.clear()
        self.recent.clear()

    def preview_transcript(self, text):
        if (getattr(self.model, "parallel_navigation", False) is not True
                or not self.device.unified or not self.device.visual_only
                or self.device.fast_demo or self.halted or self.pending_submission
                or self.device.editing or self.device.pending or self.queue
                or self.pending or not 0 < len(text) <= 500):
            return
        # Transcription and routing can use different Chinese scripts. Only
        # predict the likely wording. Never change the authorized TASK, a
        # person's name or a draft, or loosen the exact match on adoption.
        candidate = speech.simplified(text)
        if navigation.destination(candidate):
            self.preview_voice(candidate, transcript=True)

    def preview_voice(self, text, *, transcript=False):
        if (self.pending or (self.worker and not transcript) or not self.device.online or not self.device.frame
                or not 0 < len(text) <= 500 or is_stop(text) or CORRECTION.match(text)
                or safety.protected_reason(text) or watch.requested(text)
                or safety.confirmation(text)):
            return
        runner = self._runner()
        planner = runner.planner()
        with log.scope(task=runner.rev):
            ctx = plan_context(text, [] if self.worker else list(self.requests),
                               [] if self.worker else self.history, "",
                               targets=plans.supported(self.device),
                               reference=None if self.worker else self.reference)
            if goal := runner.lookup_goal(text):
                ctx["lookup_only"] = goal
            if transcript:
                ctx["past_frames"] = recent_frames(self.device, self.device.frame)
                if not navigation.eligible(ctx):
                    return
            planner.prefetch(self.device.frame, ctx, "transcript" if transcript else "voice")
        self.pending = (runner, planner, text)

    async def start(self, text, voice=False):
        if is_stop(text):
            await self.stop()
            log.event("task.stop", ms=0, actions=0)
            await self.emit("status", state="stop", text="已停止所有任务和监控")
            return
        if self.monitors:
            text = watch.foreground_clause(text)
        replace = CORRECTION.match(text) or safety.protected_reason(text)
        if replace or self.halted:
            # Finish any cancellation caused by a takeover before accepting new work.
            reference = self.reference
            if self.current and not self.current.trigger:
                reference = Reference.capture(self.current.text, "cancel", "")
            submission = self.pending_submission if not replace else None
            await self.stop()
            self.pending_submission = submission
            if reference and not submission and not watch.requested(text) and reference.resolve(text):
                self.reference = reference
            self.halted = False
        if not voice or (self.pending and (self.pending[2] != text or
                         (self.worker and getattr(self.pending[1].warm, "origin", None) != "transcript"))):
            await self.discard_preview()
        if watch.requested(text) and not safety.protected_reason(text):
            self.pending_submission = None
            if text in self.monitors:
                self.observers[text].refresh.set()
                log.event("watch.refresh")
                return
            if len(self.monitors) >= MAX_WATCHES:
                await self.emit("result", state="skip", text="已有两条监控，本条未启动")
                return
            runner = self._runner()
            self.observers[text] = watch.Monitor(text)
            with log.scope(task=runner.rev):
                task = asyncio.create_task(self._observe(runner, text, voice))
            self.monitors[text] = task
            await self._watch_status()
            return
        await self._enqueue(text, voice)

    async def _observe(self, runner, text, voice):
        started = monotonic()
        log.event("task.start", source="voice" if voice else "text", duplex=True)
        log.text("task.input", text, source="voice" if voice else "text")
        monitor = self.observers[text]

        async def trigger(description, frame_seq, proposal):
            if self.halted:
                return False
            # Reservations live only as long as the work. Failed or rejected work
            # leaves no completed-event marker, even when the queue was full.
            key = watch.event_key(description)
            active = [w for w in (self.current, *self.queue) if w and w.trigger]
            if not key or any(
                watch.same_event(key, previous, pending=frame_seq <= completed)
                for previous, completed in self.recent
            ) or any(
                watch.same_in_flight(key, previous) for w in active for previous in w.events
            ):
                log.event("watch.duplicate")
                return False
            sender = watch.sender(description)
            for work in active:
                if (sender and work.text == text and sender == watch.sender(work.trigger)
                        and not work.runner.effect_started):
                    work.trigger = work.runner.latest_evidence = description
                    work.runner.evidence_seq = frame_seq
                    work.runner.trigger_frame = monitor.previous
                    work.runner.proposal = proposal
                    work.events.append(key)
                    work.planner.discard_warm()
                    log.event("watch.merged", reply_task=work.number)
                    return True
            return await self._enqueue(text, voice, description, frame_seq, proposal, monitor.previous)

        try:
            await self.emit("user", text=text, voice=voice)
            await watch.observe(runner, runner.rev, monitor, on_trigger=trigger)
        except asyncio.CancelledError:
            log.event("task.cancel", ms=log.elapsed(started), actions=0)
            raise
        except Exception as exc:
            log.event("task.error", ms=log.elapsed(started), **log.failure(exc))
            await self.emit("result", state="skip", text="这条监控已停止，请检查连接和监控条件")
        finally:
            self.monitors.pop(text, None)
            self.observers.pop(text, None)
            await self._watch_status()

    async def _enqueue(self, text, voice, trigger=None, frame_seq=0, proposal=None, trigger_frame=None):
        active = self.current
        if not trigger and not FOLLOW_UP.match(text) and not safety.confirmation(text):
            for earlier in (active, *self.queue):
                if (earlier and not earlier.trigger and not earlier.superseded
                        and command_key(earlier.text) == command_key(text)):
                    await self.discard_preview()
                    log.event("task.coalesced", task=earlier.number)
                    await self.emit("notice", text="同一条指令正在处理，已合并重复请求")
                    return True
        if len(self.queue) >= MAX_WAITING:
            if not trigger:
                await self.discard_preview()
            await self.emit("result", state="skip", text="等待队列已满，本条未执行")
            return False
        if not trigger and voice and self.pending and self.pending[2] == text:
            runner, planner, _ = self.pending
            self.pending = None
        else:
            runner = self._runner()
            planner = runner.planner()
        # Sequential follow-ups can resolve references. Triggers and queued
        # tasks never inherit the foreground task's history.
        if not trigger and not self.worker and safety.constraint(text) != "existing":
            runner.requests.extend(self.requests)
            runner.history.extend(self.history)
            runner.reference = self.reference
        confirm = not trigger and safety.confirmation(text)
        work = Work(runner.rev, text, voice, runner, planner, trigger,
                    self.pending_submission if confirm else None, confirm, monotonic())
        if trigger:
            work.events.append(watch.event_key(trigger))
            runner.latest_evidence = trigger
            runner.evidence_seq = frame_seq
            runner.trigger_frame = trigger_frame
            runner.proposal = proposal
        if not trigger:
            self.pending_submission = None
        # A direct command must not sit behind a backlog of automatic
        # replies. Finish the current operation (including its receipt) and
        # preserve arrival order within each class. No subscription is lost.
        if trigger:
            self.queue.append(work)
        else:
            index = next((i for i, item in enumerate(self.queue) if item.trigger), len(self.queue))
            self.queue.insert(index, work)
        if self.current:
            self.current.runner.following.set()
        with log.scope(task=work.number):
            log.event("task.queued", count=len(self.queue), source="watch" if trigger else
                      "voice" if voice else "text")
            if not self.worker:
                self.worker = asyncio.create_task(self._consume())
            elif self.current:
                unified = getattr(self.device, "unified", False)
                can_yield = not self.current.trigger or (unified and not self.current.runner.effect_started)
                if (not trigger and can_yield and not confirm
                        and not FOLLOW_UP.match(text) and not self.current.superseded
                        and (voice or unified or monotonic() - self.current.queued >= 2)):
                    # Cancel reasoning now. An issued gesture still owns the
                    # transport until its ACK is drained by Controller.
                    old = self.current
                    old.superseded = True
                    old.runner.rev += 1
                    if old.execution:
                        old.execution.cancel()
                    log.event("task.switch", previous=old.number, pending=self.device.pending is not None)
                    await self.emit("notice", text="已中断上一条指令，正在切换任务")
                    return True
                self._look_ahead()
                if not trigger:
                    await self.emit("notice", text="新指令已排队，当前操作完成后处理")
        return True

    def _look_ahead(self):
        if not self.queue or not self.device.online or self.halted or self.device.pending:
            return
        work = self.queue[0]
        frame = self.device.frame
        if work.runner.proposal and work.runner.proposal.sample.valid(self.device):
            return
        if (not frame or work.confirm or work.attempts >= 2 or self.device.editing
                or safety.protected_reason(work.text)):
            return
        key = (self.device.serial, self.device.edit_epoch)
        if key == work.predicted:
            return
        if work.predicted is not None:
            work.planner.discard_warm()
        with log.scope(task=work.number):
            work.predicted = key
            work.attempts += 1
            context = plan_context(work.text, [], [], "",
                                   work.trigger, targets=plans.supported(self.device))
            if not work.trigger and (goal := work.runner.lookup_goal(work.text)):
                context["lookup_only"] = goal
            work.runner.include_trigger_frame(context, frame)
            work.planner.prefetch(frame, context, "queue")

    async def _consume(self):
        try:
            while self.queue and not self.halted:
                work = self.current = self.queue.popleft()
                runner = work.runner
                monitor = self.observers.get(work.text) if work.trigger else None
                with log.scope(task=work.number):
                    try:
                        if monitor:
                            monitor.responding = True
                        await self.device.stable()
                        log.event("task.dequeued", ms=log.elapsed(work.queued))
                        if work.predicted and work.predicted != (
                                self.device.serial, self.device.edit_epoch):
                            work.planner.discard_warm()
                        runner.on_scene = self._look_ahead
                        if self.queue:
                            runner.following.set()
                        if work.superseded:
                            continue
                        execute = runner.run(
                            work.number, work.text, work.voice, work.planner,
                            confirm=work.confirm, submission=work.submission, trigger=work.trigger)
                        if not work.trigger or getattr(self.device, "unified", False):
                            work.execution = asyncio.create_task(execute)
                        try:
                            await (work.execution or execute)
                        except asyncio.CancelledError:
                            if not work.superseded or self.halted or asyncio.current_task().cancelling():
                                raise
                        if work.superseded:
                            log.event("task.yielded", actions=runner.actions)
                            if monitor:
                                monitor.finish(work.trigger, "skip")
                            continue
                        if runner.pending_submission:
                            self.pending_submission = runner.pending_submission
                        if work.trigger and runner.outcome in ("pressed", "uncertain"):
                            # A late observation of a frame captured during this
                            # task still describes an in-flight event.
                            completed = self.device.frame.seq
                            self.recent.extend((key, completed) for key in work.events)
                        if work.trigger and monitor and work.text in self.observers:
                            if runner.outcome in ("pressed", "uncertain"):
                                monitor.handled.extend(list(work.events)[:-1])
                            monitor.finish(work.trigger, runner.outcome)
                            log.event("watch.continues", result=runner.outcome)
                            await self._watch_status()
                        if not work.trigger:
                            self.requests.append(work.text)
                            self.history = runner.history
                            self.reference = runner.reference
                    finally:
                        if monitor:
                            monitor.responding = False
                        await work.planner.close()
                        self.current = None
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            log.event("task.error", **log.failure(exc))
            await self.emit("status", state="error", text="手机连接中断，已停止等待中的动作")
        finally:
            await self._drop_waiting()
            self.worker = None
