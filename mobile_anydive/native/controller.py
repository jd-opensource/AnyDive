"""Bind mobile actions to task revisions and dispatch each gesture once."""

import asyncio
from collections import deque
import re
from time import monotonic
from . import diagnostics as log
from . import intent, navigation, plans, safety, speech, watch
from .plans import UnsupportedAction
from .intent import Reference, answer_only
from ..android import changed, invalidated, swipe_changed, W, H
from .duplex import DECISION_LIMIT_MESSAGE, MAX_DECISIONS, Duplex

MAX_ACTIONS = 50


def is_stop(text):
    if re.fullmatch(r"(?:请|先|你|帮我)*(?:停|暂停|停止)(?:一下|下来)?[，,。\s]+"
                    r"(?:别|不用|不要)(?:再|继续)?(?:回|回复|发|发送|监控|盯着)了?[。！! ]*", text.strip()):
        return True
    return text.strip().rstrip("。！!").lower() in (
        "停止", "停", "暂停", "停下", "停止监控", "取消监控", "结束监控",
        "不用监控了", "取消发送", "stop", "cancel", "取消", "全部停止", "全部取消",
    )


def recent_frames(device, frame, handset=True):
    for past in reversed(device.recent):
        if (past.seq < frame.seq and frame.when - past.when < 2.5
                and (handset or changed(past, frame))):
            return [past]
    return []


def plan_context(text, previous, history, feedback, evidence=None, *, targets=False, reference=None):
    limit = safety.constraint(text)
    context = dict(previous_requests=previous, current_request=text,
                   recent_actions=list(history)[-8:], feedback=feedback, submission_limit=limit)
    if reference and not evidence and targets and (data := reference.resolve(text)):
        context["reference_data"] = data
    if evidence:
        context["watch_evidence"] = evidence
        if title := watch.conversation(evidence):
            context["watch_conversation"] = title
    if limit == "existing":
        context.update(previous_requests=[], recent_actions=[])
    if targets:
        context["action_plan"] = True
    return context


def repeated_press(previous, cmd, arg, size):
    """Allow for small coordinate jitter on a visually unchanged target."""
    if previous is None or cmd not in ("tap", "hold"):
        return False
    before, point = parse(previous, size=size)
    return (
        before in ("tap", "hold")
        and sum((a - b) ** 2 for a, b in zip(point, arg)) <= 18**2
    )


def parse(line, *, manual=False, size=(W, H)):
    if not isinstance(line, str) or len(line) > 200 or not line.isprintable():
        raise ValueError("指令必须为单行")
    cmd, _, arg = line.partition(" ")
    if cmd in ("ask", "done") and arg and not manual:
        return cmd, arg
    if (
        cmd in ("back", "home", "recents", "enter", "backspace", "select_all")
        and not arg
    ):
        return cmd, None
    if cmd == "wait" and not arg and not manual:
        return cmd, None
    if cmd == "swipe" and arg in ("up", "down", "left", "right"):
        return cmd, arg
    if (
        cmd == "type"
        and 0 < len(arg) <= 160
        and all(not c.isascii() or c.isalnum() or c in " .,!_?@:/#=+&-" for c in arg)
        and not manual
    ):
        return cmd, arg
    if cmd in ("tap", "hold", "swipe") and re.fullmatch(
        r"[0-9]{1,4}( [0-9]{1,4})+", arg
    ):
        v = tuple(map(int, arg.split()))
        if cmd == "swipe" and (len(v) != 5 or not 80 <= v[4] <= 1500):
            raise ValueError("滑动参数无效")
        if cmd != "swipe" and len(v) != 2:
            raise ValueError("点击参数无效")
        for x, y in zip(v[::2], v[1::2]):
            if x >= size[0] or y >= size[1]:
                raise ValueError("坐标越界")
        return cmd, v
    raise ValueError("无法安全执行此动作")


class Controller:
    def __init__(self, device, model, emit, *, duplex=False):
        self.device, self.model, self.emit = device, model, emit
        self.duplex = duplex
        self.continuous = False
        self.watching = False
        self.monitor = None
        self.handset = getattr(device, "handset", False)
        self.pending_submission = None
        self.pending = None
        self.active = None
        self.rev = 0
        self.job = None
        self.history = deque(maxlen=8)
        self.requests = deque(maxlen=3)
        self.reference = None
        self.parallel = False
        self.on_scene = None
        self.outcome = "unknown"
        self.latest_evidence = None
        self.evidence_seq = 0
        self.trigger_frame = None
        self.proposal = None
        self.effect_started = False
        self.clarification = False
        self.lookup = None
        self.following = asyncio.Event()

    def guard(self, rev):
        if rev != self.rev:
            raise asyncio.CancelledError

    async def stop(self):
        self.pending_submission = None
        self.monitor = None
        self.rev += 1
        job, self.job = self.job, None
        pending, self.pending = self.pending, None
        active, self.active = self.active, None
        if job:
            job.cancel()
            await asyncio.gather(job, return_exceptions=True)
        for planner in (pending, active):
            if planner:
                await planner.close()

    def planner(self):
        rev = self.rev
        return Duplex(self.device, self.model, lambda: self.guard(rev), handset=self.handset)

    def lookup_goal(self, text):
        if (self.handset and getattr(self.device, "visual_only", False)
                and getattr(self.device, "unified", False)
                and not getattr(self.device, "fast_demo", False)):
            return intent.lookup(text)

    async def discard_preview(self):
        pending, self.pending = self.pending, None
        if pending:
            await pending.close()

    def preview_voice(self, text):
        # At most one speculative read per utterance. Only a subsequent
        # completed TASK starts run().
        if (
            not self.duplex
            or (self.continuous and (watch.requested(text) or safety.confirmation(text)))
            or self.job is not None
            or self.pending
            or not self.device.online
            or not self.device.frame
            or not 0 < len(text) <= 500
        ):
            return
        self.pending = self.planner()
        context = plan_context(text, list(self.requests), self.history, "",
                               targets=plans.supported(self.device), reference=self.reference)
        if goal := self.lookup_goal(text):
            context["lookup_only"] = goal
        with log.scope(task=self.rev):
            self.pending.prefetch(self.device.frame, context, "voice")

    async def start(self, text, voice=False):
        if self.watching and self.monitor and self.monitor.text == text:
            self.monitor.refresh.set()
            log.event("watch.refresh")
            return
        interrupted = self.job and not self.job.done()
        suspended = self.monitor if interrupted else None
        confirm = (self.handset or self.continuous) and safety.confirmation(text)
        submission, self.pending_submission = self.pending_submission, None
        if voice and self.pending and not confirm and not watch.requested(text):
            planner, self.pending = self.pending, None
        else:
            await self.stop()
            planner = self.planner() if self.duplex else None
        if suspended and not watch.requested(text):
            self.monitor = suspended
        elif interrupted:
            await self.emit("notice", text="已中断上一条指令")
        self.active = planner
        with log.scope(task=self.rev):
            self.job = asyncio.create_task(self.run(
                self.rev, text, voice, planner, confirm=confirm, submission=submission
            ))

    async def manual(self, line):
        await self.stop()
        cmd, arg = parse(line, manual=True)
        if not self.device.online:
            return
        rev = self.rev
        await self.device.act(cmd, arg, None, lambda: self.guard(rev))
        self.reference = None
        self.history.append("User: " + line)
        await self.emit("status", state="ready", text="已手动接管")

    async def run(self, rev, text, voice, planner, *, confirm=False, submission=None, trigger=None):
        self.voice = voice
        start = monotonic()
        log.event("task.start", source="voice" if voice else "text", duplex=self.duplex)
        log.text("task.input", text, source="voice" if voice else "text")
        self.actions = 0
        try:
            if is_stop(text):
                self.reference = None
                self.monitor = None
                await self.emit("status", state="stop", text="已停止")
                log.event("task.stop", ms=log.elapsed(start))
                return
            if not 0 < len(text) <= 500:
                raise ValueError("请输入 1 至 500 个字符")
            self.lookup = None if trigger or confirm else self.lookup_goal(text)
            if (self.handset or self.continuous) and (reason := safety.protected_reason(text)):
                self.reference = None
                await self.emit("result", state="ask", text=f"涉及{reason}，请本人处理",
                                ms=log.elapsed(start), total=log.elapsed(start))
                log.event("task.result", result="ask", actions=0, ms=log.elapsed(start))
                return
            if self.continuous and not trigger and watch.requested(text):
                self.monitor = watch.Monitor(text)
            await self.emit("user", text="正在处理监控事件" if trigger else text, voice=voice)
            previous = list(self.requests)
            self.requests.append(text)
            observing = self.monitor is not None and self.monitor.text == text
            while True:
                self.guard(rev)
                self.outcome = "unknown"
                evidence = trigger
                if observing:
                    text = self.monitor.text
                    self.watching = True
                    try:
                        evidence = await watch.observe(self, rev, self.monitor)
                    finally:
                        self.watching = False
                    if evidence is None:
                        return
                    self.guard(rev)
                    # Returning from a different command must not transfer its
                    # goals, recipients or contact details to a new reply.
                    previous = []
                    await self.emit("user", text="正在处理监控事件", voice=False)
                began = monotonic()
                try:
                    if confirm:
                        outcome, summary = await plans.confirm(self, rev, submission)
                        confirm = False
                    else:
                        # A triggered action cannot reuse another event's prediction.
                        outcome, summary = await self._execute(
                            rev, text, previous, None if observing else planner, evidence
                        )
                except safety.Takeover as exc:
                    outcome, summary = "ask", str(exc)
                except safety.Blocked as exc:
                    log.event("plan.blocked")
                    outcome, summary = "skip", str(exc)
                except (TimeoutError, ConnectionError) as exc:
                    if not (observing or trigger) or not self.device.online or not self.device.control:
                        raise
                    log.event("watch.skipped", **log.failure(exc))
                    outcome = "uncertain" if self.outcome == "uncertain" else "skip"
                    summary = "本次请求中断，不重发，继续监控"
                self.guard(rev)
                self.outcome = outcome
                self.reference = (None if observing or trigger or submission else
                                  Reference.capture(text, outcome, summary))
                self.effect_started = True
                if observing and evidence:
                    self.monitor.finish(evidence, outcome)
                resume = (self.monitor is not None and outcome != "ask"
                          and not (observing and watch.one_shot(text)))
                log.event("watch.cycle" if resume or trigger else "task.result",
                          result=outcome, actions=self.actions, ms=log.elapsed(start))
                state = {"pressed": "done", "uncertain": "skip"}.get(outcome, outcome)
                await self.emit("result", state=state,
                                text=summary, ms=log.elapsed(began), total=log.elapsed(start))
                if not resume:
                    return
                observing = True
        except asyncio.CancelledError:
            log.event("task.cancel", ms=log.elapsed(start), actions=self.actions)
            raise
        except Exception as exc:
            if rev == self.rev:
                if log.enabled():
                    log.event("task.error", step=self.actions + 1, ms=log.elapsed(start),
                              **log.failure(exc))
                else:
                    print("task error", type(exc).__name__, flush=True)
                if isinstance(exc, (ValueError, RuntimeError)):
                    reason = str(exc)
                elif isinstance(exc, TimeoutError):
                    reason = "模型或设备响应超时"
                elif isinstance(exc, ConnectionError):
                    reason = "设备或模型连接中断"
                else:
                    reason = "任务执行异常，请查看本机日志"
                await self.emit("status", state="error", text=reason[:160])
        finally:
            if rev == self.rev:
                self.effect_started = True
                self.monitor = None
            if planner:
                await planner.close()
                if self.active is planner:
                    self.active = None

    async def _execute(self, rev, text, previous, planner, evidence):
        """One user goal or a single triggered event. No action is replayed."""
        native = self.handset or self.continuous
        progress = []
        while True:
            self.guard(rev)
            initial = self.device.frame
            before = self.actions
            try:
                return await self._segment(rev, text, previous, planner, evidence)
            except RuntimeError as exc:
                if not native or str(exc) != DECISION_LIMIT_MESSAGE:
                    raise
            if planner:
                await planner.close()
                planner = None
            current = await self.device.stable()
            if self.actions == before:
                return "skip", "没有观察到新进展，已停止重复尝试"
            answer = await log.decide(
                self.model, current,
                dict(checkpoint=True, current_request=text, recent_actions=list(self.history),
                     past_frames=[initial], previous_progress=progress[-4:]),
                number=len(progress) + 1, origin="checkpoint",
            )
            self.guard(rev)
            cmd, _, reason = answer.partition(" ")
            if cmd in ("ask", "done", "skip") and reason:
                return cmd, reason[:160]
            if cmd != "continue" or not reason or reason in progress:
                return "skip", "未确认后续步骤，已停止重复尝试"
            progress.append(reason)
            log.event("task.continue", actions=self.actions)

    async def _await_change(self, frame):
        """Sleep without polling the model. A queued task must not wait behind an idle one."""
        if self.following.is_set():
            return False
        log.event("decision.idle", frame=frame.seq)
        await self.emit("status", state="think", text="等待画面变化或新指令")
        change = asyncio.create_task(self.device.wait_for_change(frame))
        following = asyncio.create_task(self.following.wait())
        try:
            await asyncio.wait((change, following), return_when=asyncio.FIRST_COMPLETED)
            if self.following.is_set():
                return False
            change.result()
            return True
        finally:
            change.cancel()
            following.cancel()
            await asyncio.gather(change, following, return_exceptions=True)

    def include_trigger_frame(self, context, frame):
        # Retain one source image for the life of this queued reply. A banner
        # can disappear before the chat opens, outliving the recent-frame ring.
        source = self.trigger_frame
        if (context.get("watch_conversation") and source and source.seq < frame.seq
                and changed(source, frame)):
            context["watch_trigger_frame"] = source.seq
            context["past_frames"] = [source]

    async def _segment(self, rev, text, previous, planner, evidence):
        step = 1
        native = self.handset or self.continuous
        limit = safety.constraint(text)
        demo = getattr(self.device, "fast_demo", False) and limit == "automatic" and not evidence
        repairs = 0
        format_errors = 0
        missed_swipe = None
        last_swipe = None
        scroll_start = None
        scroll_retries = 0
        retry_format = False
        action_history = [] if evidence else list(self.history)
        feedback = ""
        last_failed = None
        unchanged_frame = None
        unavailable = {}
        # Only a confirmed pre-dispatch failure permits a new focus tap and one retry.
        focus_next = None
        consecutive_changes = 0
        last_read = None
        pending_review = None
        before_action = None
        reviewed = False
        targets = plans.supported(self.device)
        target_error = None
        recipient_retry = False
        answer_retry = False
        route = navigation.path(text) if planner and planner.parallel_navigation else ()
        # Replanning during a transition should not consume an action.
        # Bound both the total paid decisions and the number of gestures.
        for attempt in range(1, MAX_DECISIONS + 1):
            self.guard(rev)
            await self.emit("status", state="think", text="正在观察屏幕", step=step)
            observing = monotonic()
            frame = await self.device.stable()
            review = pending_review is not None and not changed(pending_review, frame)
            pending_review = None
            # A -> B -> A is a real transition. An identical image with a
            # new sequence number, or a heartbeat alone, is not.
            if missed_swipe and (swipe_changed(missed_swipe[0], frame, missed_swipe[1])
                                 or changed(missed_swipe[0], frame)):
                missed_swipe = None
                feedback = "A delayed change occurred. Verify the latest screen."
            if (self.handset and not review and not retry_format and not missed_swipe
                    and last_read and not invalidated(self.device, last_read)
                    and (last_read is frame or not changed(last_read, frame))
                    and not (last_swipe and swipe_changed(last_read, frame, last_swipe))
                    and not any(last_read.seq < f.seq < frame.seq and changed(last_read, f)
                                for f in self.device.recent)):
                if feedback:
                    if unavailable:
                        raise RuntimeError(next(reversed(unavailable.values())))
                    if focus_next:
                        return "skip", "手机未提供可编辑焦点，画面未变化，本次未写入"
                    if format_errors:
                        return "skip", "动作格式无效，画面未变化，本次未执行"
                    if target_error:
                        return "skip", f"{target_error}，画面未变化，已停止本次操作"
                    return "skip", "画面未变化，本次未继续操作，可重新发出指令"
                # A trigger is tied to one event. Do not let an idle reply
                # wake on an unrelated message minutes later.
                try:
                    async with asyncio.timeout(1.5 if evidence and self.parallel else None):
                        updated = await self._await_change(last_read)
                except TimeoutError:
                    log.event("watch.expired", frame=last_read.seq)
                    return "skip", "本次事件画面未更新，继续观察新消息"
                if not updated:
                    return "skip", "画面未变化，继续处理下一条指令"
                observing = monotonic()
                frame = await self.device.stable()
            retry_format = False
            target_error = None
            edit_epoch = getattr(self.device, "edit_epoch", 0)
            log.event(
                "screen.sample",
                frame=frame.seq,
                step=step,
                ms=log.elapsed(observing),
            )
            # Slow launches can outlast the post-action wait. Check the new
            # observation before treating an earlier lack of change as final.
            if unchanged_frame is not None and changed(unchanged_frame, frame):
                last_failed = unchanged_frame = None
                feedback = "A delayed screen transition occurred. Verify the visible result."
            evidence = self.latest_evidence or evidence
            context = plan_context(text, previous, action_history, feedback, evidence, targets=targets,
                                   reference=self.reference)
            if self.lookup:
                context["lookup_only"] = self.lookup
            if 0 < self.actions < len(route):
                context["navigation_step"] = self.actions
            context["past_frames"] = (recent_frames(self.device, frame, self.handset)
                                      if not evidence and limit != "existing" else [])
            self.include_trigger_frame(context, frame)
            if (before_action is not None and not evidence and limit == "automatic"

                    and changed(before_action, frame) and (review or not feedback)):
                # A relative goal (add one, toggle, etc.) needs the state before
                # the last action even if inference outlasted the recent-frame TTL.
                context["past_frames"] = [before_action]
            if review:
                reviewed = True
                context["verify_result"] = True
            elif last_swipe and scroll_start and not evidence and limit == "automatic":
                context["scroll_start_frame"] = scroll_start.seq
                context["past_frames"] = [scroll_start]
            if self.on_scene:
                self.on_scene()
            proposal, self.proposal = self.proposal, None
            if (proposal and context.get("action_plan") and evidence
                    and proposal.sample.valid(self.device)
                    and proposal.sample.scene.seq >= self.evidence_seq):
                frame, line, ms = proposal.sample.scene, proposal.line, proposal.ms
                log.event("decision.promote", origin="watch", frame=frame.seq, ms=ms)
            elif planner:
                answer = await planner.decide(frame, context)
                await self.emit("duplex", **planner.stats)
                if answer is None:
                    if last_swipe and swipe_changed(frame, self.device.frame, last_swipe):
                        _, quiet = await self.device.after_swipe(frame, last_swipe)
                        if not quiet:
                            return "skip", "滑动区域仍在变化，无法确认选中项"
                    feedback = "The screen changed. Re-evaluate."
                    consecutive_changes += 1
                    # Repeated animation frames should not consume the
                    # entire budget at the cost of a short transition.
                    if consecutive_changes > 1:
                        await asyncio.sleep(min(0.25 * consecutive_changes, 1))
                    continue
                consecutive_changes = 0
                frame, line, ms = answer
            else:
                t = monotonic()
                line = await log.decide(
                    self.model, frame, context, number=attempt, origin="plan"
                )
                ms = round(1000 * (monotonic() - t))
            self.guard(rev)
            if invalidated(self.device, frame):
                log.event("decision.discard", frame=frame.seq, reason="screen_hidden")
                feedback = "Screen temporarily unavailable. Recheck the current target before acting."
                continue
            if self.latest_evidence and self.latest_evidence != evidence:
                # Results can arrive out of order. A later observation only
                # supersedes this plan if the captured event postdates its input.
                if (0 < self.evidence_seq <= frame.seq and evidence and watch.sender(evidence)
                        and watch.sender(evidence) == watch.sender(self.latest_evidence)
                        and isinstance(line, str) and line.startswith("plan ")):
                    log.event("decision.covered", frame=frame.seq, latest=self.evidence_seq)
                    evidence = self.latest_evidence
                    self.proposal = None
                else:
                    log.event("decision.discard", frame=frame.seq, reason="new_message")
                    continue
            last_read = frame
            if review:
                # A review consumes one normal decision. It is never an
                # opportunity to repeat a click, submit, or start another plan.
                if self.device.frame is None or not self.device.online:
                    raise RuntimeError("手机画面已中断")
                if changed(frame, self.device.frame) or getattr(self.device, "edit_epoch", 0) != edit_epoch:
                    continue
                if (not isinstance(line, str) or not line.isprintable()
                        or not line.startswith(("done ", "ask ", "skip "))):
                    return "skip", "未能核实操作结果，本次未重复操作"
            if self.parallel and (self.device.editing or self.device.edit_epoch != edit_epoch):
                feedback = "The user edited the command bar. Inspect the current screen again."
                continue
            try:
                if not isinstance(line, str) or (not line.startswith("plan ") and not line.isprintable()):
                    raise ValueError("指令必须为单行")
                unified = context.get("action_plan") and getattr(self.device, "unified", False)
                if context.get("action_plan") and line.startswith("plan "):
                    cmd, arg = plans.decode(line, frame.image.size, demo=demo) if unified else ("plan", plans.parse(line))
                elif unified and not (line == "wait" or line.startswith(("ask ", "skip ", "done "))):
                    raise ValueError("请使用单行 plan 数组")
                elif native and line.startswith("skip "):
                    cmd, arg = "skip", line[5:165]
                else:
                    cmd, arg = parse(line, size=frame.image.size)
            except ValueError as exc:
                # Count only parse failures. Never salvage an action prefix.
                format_errors += 1
                log.event("decision.invalid", frame=frame.seq, attempt=format_errors, **log.failure(exc))
                if format_errors > 2:
                    if native:
                        return "skip", "连续三次动作格式无效，已跳过本次操作"
                    raise
                feedback = (
                    f"Invalid action format ({exc}). No action was dispatched. "
                    "Re-evaluate the latest image and return exactly one action. "
                    "For a tap use only tap X Y with two integer pixels. "
                    "Never append wait or another action. If the banner disappeared, "
                    "locate the app from the current screen."
                )
                if context.get("action_plan") and getattr(self.device, "unified", False):
                    feedback = "Invalid action. No step ran. Return one plan JSON array or wait/ask/skip/done."
                    if isinstance(exc, plans.PlanStructureError):
                        retry_format = format_errors == 1
                        feedback += (" Each later action requires a visible scope or relation. "
                                     "Navigation keys including enter must be standalone. "
                                     "For search return a single edit with focus first, then inspect the result. "
                                     "Do not split a submission.")
                await self.emit("notice", text="动作格式有误，正在重新判断")
                continue
            format_errors = 0
            current = self.device.frame
            if not self.device.online or current is None:
                raise RuntimeError("手机画面已中断")
            # A transient notification can vanish during inference. A point
            # on it must not turn into a tap on the underlying conversation.
            watch_point = evidence and (cmd in ("tap", "hold") or (cmd == "plan" and arg[0].point))
            if last_swipe and swipe_changed(frame, current, last_swipe):
                log.event("decision.discard", frame=frame.seq, reason="scroll_changed")
                scroll_retries += 1
                if scroll_retries > 2:
                    return "skip", "滑动区域仍在变化，无法确认选中项"
                _, quiet = await self.device.after_swipe(frame, last_swipe)
                if not quiet:
                    return "skip", "滑动区域仍在变化，无法确认选中项"
                feedback = "The earlier proposal was discarded. Act from the latest settled image."
                continue
            if (not self.handset or watch_point) and changed(frame, current):
                log.event("decision.discard", frame=frame.seq, reason="screen_changed")
                feedback = "The screen changed. Re-evaluate."
                await self.emit("notice", text="画面已更新，重新判断")
                continue
            log.event("decision.use", frame=frame.seq,
                      cmd=cmd, step=step, ms=ms)
            if self.lookup:
                if cmd in ("ask", "done", "skip"):
                    if self.actions == 0 and not answer_retry:
                        answer_retry = retry_format = True
                        feedback = "Locate the search entry first. Never perform the protected action."
                        continue
                    if not self.actions:
                        return "ask", "未能定位安全的搜索入口，请打开相应页面。"
                    if self.lookup["kind"] == "store":
                        return "ask", "已停止自动操作，请核对应用后自行下载和安装。"
                    return "ask", arg
                words = await self.device.reader.read(frame) if cmd in ("plan", "tap") else ()
                self.guard(rev)
                history = action_history[-self.actions:] if self.actions else []
                cmd, arg = intent.bind_search(self.lookup, cmd, arg, words, history)
                if (self.device.frame is not frame or self.actions >= 6
                        or not intent.check_lookup(self.lookup, cmd, arg, words, history)):
                    log.event("lookup.handoff", cmd=cmd, step=step)
                    return "ask", "无法核对下一步的应用或搜索入口，已停下，请本人操作。"
            if native and cmd != "plan":
                safety.authorize_single(cmd, arg, limit, self.device)
            if focus_next and cmd not in (focus_next, "ask", "skip", "wait", "plan"):
                return "skip", "未取得输入焦点，本次未写入"
            if missed_swipe:
                if changed(missed_swipe[0], current):
                    missed_swipe = None
                    feedback = "The screen changed after the swipe. Inspect the new frame."
                    continue
                if cmd in ("done", "wait") or (cmd == "swipe" and arg == missed_swipe[1]):
                    return "skip", "滑动后未看到画面变化，无法确认进展"
                missed_swipe = None
            if cmd in ("done", "ask", "skip"):
                self.clarification = (cmd == "ask" and not evidence and not self.actions
                                      and not self.effect_started and limit == "automatic"
                                      and arg.endswith(("？", "?"))
                                      and not re.search(r"本人|手动|确认|授权|接管|允许|批准|支付|密码", arg))
                if cmd == "done" and unavailable:
                    raise RuntimeError(next(reversed(unavailable.values())))
                if cmd == "done" and last_failed:
                    raise RuntimeError("画面没有变化，无法确认结果")
                if (cmd == "done" and unified and not review and not evidence and not demo
                        and limit == "automatic" and step == 1 and not self.effect_started
                        and answer_only(text, arg, self.actions)):
                    log.event("decision.answer_only", retry=not answer_retry)
                    if answer_retry:
                        return "skip", "未能确认目标页面或操作结果，本次没有执行"
                    answer_retry = retry_format = True
                    feedback = ("No action was taken. Recheck the user's intent. Perform a requested "
                                "operation via a plan. If already satisfied, describe the visible "
                                "current state. Do not act on a question or override a restriction.")
                    continue
                return cmd, arg
            if cmd == "wait":
                if evidence and self.following.is_set() and not self.effect_started:
                    return "skip", "未确认回复目标，继续处理下一项"
                if (self.handset and unified and step > 1 and not reviewed and not demo
                        and not evidence and not self.monitor and not feedback

                        and not self.following.is_set() and attempt < MAX_DECISIONS
                        and not changed(frame, current)):
                    # A finished edit can settle on a static screen. Give a
                    # pending animation time to render before a single review.
                    after = await self.device.wait_for_change(frame, timeout=.55)
                    if not changed(frame, after) and not self.following.is_set():
                        pending_review = after
                if not self.handset:
                    await asyncio.sleep(0.55)
                continue
            if repeated_press(last_failed, cmd, arg, frame.image.size):
                # No second press while a slow app may still be opening.
                later = await self.device.stable(frame)
                self.guard(rev)
                if changed(frame, later):
                    last_failed = unchanged_frame = None
                    feedback = "The screen changed after a delay. Re-evaluate."
                    continue
                if native:
                    if repairs >= 2:
                        return "skip", "未找到有效控件，已跳过重复点击"
                    repairs += 1
                    feedback = "Repeated tap blocked. Try a different control, route or gesture, or report failure."
                    continue
                raise RuntimeError(
                    "目标区域仍未响应，已拦截重复点击。请确认画面后继续"
                )
            if line == last_failed:
                if native:
                    if repairs >= 2:
                        return "skip", "动作没有生效，已停止重复操作"
                    repairs += 1
                    feedback = "No effect, this action was not repeated. Try a different visible route."
                    continue
                raise RuntimeError("界面没有响应，已拦截重复操作")
            if line in unavailable:
                if self.continuous:
                    if repairs >= 2:
                        return "skip", unavailable[line]
                    repairs += 1
                    feedback = "That control is unavailable. Choose another route."
                    continue
                raise RuntimeError(unavailable[line])
            if step + (len(arg) - 1 if cmd == "plan" else 0) > MAX_ACTIONS:
                if native:
                    raise RuntimeError(DECISION_LIMIT_MESSAGE)
                raise RuntimeError(f"已达 {MAX_ACTIONS} 个动作上限，等待新指令")
            self.guard(rev)
            # The next observation is measured from dispatch, not model input.
            # A handset plan is still valid if more captures arrived during inference.
            if self.handset:
                if unified:
                    before_action = last_read
                frame = current
            last_swipe = None
            if cmd != "swipe":
                scroll_start = None
            scroll_retries = 0
            if cmd == "type":
                self.effect_started = True
            if cmd == "plan":
                if self.voice and not evidence and getattr(self.device, "visual_only", False):
                    speech.check_destination(text, arg)
                if focus_next and not (arg[0].action == focus_next or focus_next == "type" and arg[0].text):
                    return "skip", "未取得输入焦点，本次未写入"
                if evidence and ("|" in evidence or watch.REPLY.search(text)):
                    effects = [item for item in arg if item.text or item.submit]
                    if any(not watch.matches_recipient(evidence, item.target.get("scope"))
                           for item in effects):
                        log.event("watch.recipient_mismatch", frame=frame.seq)
                        if recipient_retry or self.effect_started:
                            return "skip", "会话与触发消息不一致，未发送"
                        recipient_retry = retry_format = True
                        feedback = ("Wrong conversation. Nothing executed. Navigate to the exact "
                                    "watch_conversation via the chat list, never a member's chat. "
                                    "Verify the incoming message before replying or skip.")
                        continue
                    if getattr(self.device, "visual_only", False):
                        editor = next((item.focus for item in effects if item.text), None)
                        for item in effects:
                            item.target["chat_header"] = True
                            if editor:
                                item.target["editor_x"] = editor[0]
                if any(item.text or item.submit for item in arg):
                    self.effect_started = True
                before = self.actions
                outcome, feedback = await plans.execute(
                    self, rev, arg, edit_epoch, evidence, action_history, step, ms,
                    request=text, source=last_read, spare=step + len(arg) <= MAX_ACTIONS, demo=demo)
                if outcome:
                    return outcome, feedback
                if self.actions > before:
                    unavailable.clear()
                step += self.actions - before
                focus_next = None
                if isinstance(feedback, UnsupportedAction):
                    targets = getattr(self.device, "unified", False)
                    target_error = feedback
                    feedback = (f"Step {step} not dispatched ({target_error.code}). Discard the remaining "
                                "steps. Do not repeat completed steps or retype existing text. ")
                    if targets:
                        feedback += ("Use a point inside the intended visible control for ordinary "
                                     "navigation. Do not reuse the failed label or submit by point.")
                    await self.emit("notice", text=f"{target_error}，已取消后续步骤")
                # Sample once after the sequence, never between its steps.
                if (unified and not demo and not feedback and not evidence
                        and self.actions > before and hasattr(self.device, "after_plan")
                       ):
                    await self.device.after_plan(frame)
                else:
                    await self.device.stable(frame)
                continue
            action = asyncio.create_task(
                self.device.act(cmd, arg, frame, lambda: self.guard(rev))
            )
            watcher = None
            settle = (self.handset and unified and cmd == "swipe"
                     )
            # A frame captured with the finger still down can show the target
            # only in passing. Keep overlapping inference for ordinary actions.
            if planner and not focus_next and not settle:
                predicted = plan_context(text, previous, [*action_history, line], "", evidence,
                                         targets=targets, reference=self.reference)
                watcher = asyncio.create_task(
                    planner.observe_action(action, frame, predicted)
                )
            try:
                issued = await asyncio.shield(action)
                if not issued:
                    log.event("action.skipped", step=step, cmd=cmd, reason="stale")
                    feedback = "Preflight screen changed. Replan."
                    continue
                self.guard(rev)
                unavailable.clear()
                if focus_next:
                    focus_next = "type" if cmd == "tap" else None
                if cmd in ("type", "replace") and self.handset:
                    self.device.failed_edit = False
                self.history.append(line)
                action_history.append(line)
                self.actions += 1
                await self.emit("action", cmd=cmd, value=arg, ms=ms, step=step)
                step += 1
                observing = monotonic()
                if settle:
                    last_swipe = arg
                    scroll_start = scroll_start or frame

                    def predict_scroll(scene):
                        if (self.device.edit_epoch != edit_epoch or self.device.editing
                                or self.latest_evidence or self.following.is_set()):
                            return
                        predicted = plan_context(text, previous, action_history, "",
                                                 targets=targets, reference=self.reference)
                        predicted.update(scroll_start_frame=scroll_start.seq, past_frames=[scroll_start])
                        planner.prefetch(scene, predicted, "settle")

                    anticipate = (planner and not demo and not evidence and limit == "automatic"
                                  and step <= MAX_ACTIONS and attempt < MAX_DECISIONS)
                    after, quiet = await self.device.after_swipe(
                        frame, arg, predict=predict_scroll if anticipate else None,
                        eager=bool(anticipate and planner.parallel_navigation))
                    if not quiet:
                        return "skip", "滑动区域仍在变化，无法确认选中项"
                else:
                    after = await self.device.stable(frame)
            except UnsupportedAction as exc:
                if cmd in ("type", "replace") and exc.code == "disabled":
                    return "skip", f"本次未写入。{exc}"
                if native and cmd in ("type", "replace") and exc.code == "no_focus":
                    if focus_next:
                        return "skip", f"本次未写入。{exc}"
                    focus_next = "tap"
                    feedback = (
                        "No text was inserted. Tap the intended editor once to refocus "
                        "even if the keyboard is visible. Skip if unsure. Do not submit."
                    )
                    await self.emit("notice", text="正在重新定位输入框")
                    continue
                if len(unavailable) >= 2:
                    if self.continuous:
                        return "skip", str(exc)
                    raise RuntimeError(str(exc)) from None
                unavailable[line] = str(exc)
                feedback = (
                    f"Not executed: {line}. {exc} Choose a different visible control or "
                    "action. Do not repeat or claim completion. Ask if no alternative."
                )
                await self.emit("notice", text="当前控件不支持，正在找其他操作方式")
                continue
            except asyncio.CancelledError:
                await asyncio.gather(action, return_exceptions=True)
                raise
            finally:
                if watcher:
                    watcher.cancel()
                    await asyncio.gather(watcher, return_exceptions=True)
            observed = after.seq != frame.seq if self.handset else changed(frame, after)
            if settle:
                observed = swipe_changed(frame, after, arg) or changed(frame, after)
                if not observed:
                    missed_swipe = frame, arg
            log.event("action.effect", step=step - 1, frame=after.seq,
                      changed=observed, ms=log.elapsed(observing))
            last_failed = None if self.handset or observed else line
            unchanged_frame = frame if last_failed else None
            feedback = "No observed effect. Do not repeat." if last_failed else ""
            if missed_swipe:
                feedback = ("Swipe had no visible effect. Do not claim progress or repeat the gesture. "
                            "Choose a different valid direction if requested, otherwise skip.")
            if focus_next == "type":
                feedback = (
                    "The refocus tap was dispatched. No text was inserted yet. "
                    "If the intended editor is active, type once now. Otherwise skip."
                )
        raise RuntimeError(DECISION_LIMIT_MESSAGE)
