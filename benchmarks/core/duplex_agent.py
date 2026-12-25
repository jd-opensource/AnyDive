from __future__ import annotations

import asyncio
import copy
import math
import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from benchmarks.core.model import (
    ContextPolicy,
    ModelProfile,
    ModelTransport,
    ModelTurnResult,
    WindowedImagesPolicy,
    get_profile,
)
from benchmarks.core.protocol import (
    InvalidActionError,
    JsonBlockProtocol,
    NoActionBlockError,
)
from benchmarks.core.schema import (
    ClockMode,
    EndReason,
    EnvEvent,
    EpisodeSpec,
    RunTag,
    TrajectoryRecord,
    TurnTrace,
)
from benchmarks.core.streaming import (
    AdaptiveFrameGate,
    FrameRingBuffer,
    StreamingBenchmarkEnv,
    VideoFramePacket,
)


class AdaptiveEffortController:
    LEVELS = ("low", "medium", "xhigh")

    def __init__(self, initial: str = "low", *, enabled: bool = True) -> None:
        self.enabled = enabled
        self._initial_idx = self.LEVELS.index(initial) if initial in self.LEVELS else 0
        self._idx = self._initial_idx
        self._stall_streak = 0
        # Lock phase/event escalations across intermediate frame outcomes until a
        # coarse action commits, preventing `on_outcome("reached")` from dropping
        # effort back to `low` before the follow-up turn actually runs.
        self._hold_escalation = False

    @property
    def current(self) -> str:
        return self.LEVELS[self._idx]

    def reset(self) -> str:
        self._idx = self._initial_idx
        self._stall_streak = 0
        self._hold_escalation = False
        return self.current

    def _ensure_at_least(self, level: str) -> str:
        if not self.enabled or level not in self.LEVELS:
            return self.current
        target = self.LEVELS.index(level)
        if self._idx < target:
            self._idx = target
        self._stall_streak = 0
        self._hold_escalation = True
        return self.current

    def on_event(self, kind: str) -> str:
        if not self.enabled:
            return self.current
        if kind in ("instruction_update", "user_utterance", "scene_change"):
            return self._ensure_at_least("medium")
        return self.current

    def on_action(self, *, is_fine: bool) -> str:
        if not self.enabled:
            return self.current
        if is_fine:
            return self._ensure_at_least("medium")
        self._hold_escalation = False
        return self.current

    def on_outcome(self, phase: str, diff_score: float) -> str:
        if not self.enabled:
            return self.current
        if phase == "stopped" or diff_score < 0.005:
            self._stall_streak += 1
            if self._stall_streak >= 2 and self._idx < len(self.LEVELS) - 1:
                self._idx += 1
                self._stall_streak = 0
        elif phase in ("reached", "executing") and diff_score >= 0.015:
            self._stall_streak = 0
            if not self._hold_escalation and self._idx > 0:
                self._idx -= 1
        return self.current


@dataclass(frozen=True)
class StreamingAgentConfig:
    stream_hz: float = 2.5
    clock_mode: ClockMode = ClockMode.WALLCLOCK
    realtime_pacing: bool = True
    max_wall_s: float = 240.0
    max_actions: int = 60
    max_frames: int = 600
    motion_threshold: float = 0.012
    interrupt_threshold: float = 0.18
    heartbeat_s: float = 1.5
    replan_during_motion: bool = True
    min_replan_interval_s: float = 0.5
    motion_compensation: bool = True
    fine_motion_guard: bool = True
    fine_distance_cm: float = 3.0
    fine_angle_rad: float = 0.25
    max_concurrent_requests: int = 2
    early_dispatch_on_json: bool = True
    prewarm_kv: bool = False
    interrupt_on_scene_change: bool = True
    adaptive_effort: bool = False
    initial_effort: str = "xhigh"
    video_frames_per_turn: int = 2
    sampling: dict[str, Any] | None = None
    stable_system_prompt: bool = False


_ANGLE_QUANTITIES = frozenset({"roll", "pitch", "yaw"})


def _wrap_pi(rad: float) -> float:
    return ((rad + math.pi) % (2.0 * math.pi)) - math.pi


def compensate_action_delta(
    action: dict[str, dict[str, float]],
    state_at_obs: dict[str, dict[str, float]] | None,
    state_now: dict[str, dict[str, float]] | None,
) -> tuple[dict[str, dict[str, float]], bool]:
    if not state_at_obs or not state_now:
        return copy.deepcopy(action), False

    adjusted = False
    out: dict[str, dict[str, float]] = {}
    for part, quantities in action.items():
        if "gripper" in part.lower() or part not in state_at_obs or part not in state_now:
            out[part] = dict(quantities)
            continue
        obs_part = state_at_obs[part]
        now_part = state_now[part]
        new_q: dict[str, float] = {}
        for q, raw_delta in quantities.items():
            d = float(raw_delta)
            if d == 0.0 or q not in obs_part or q not in now_part:
                new_q[q] = d
                continue
            target = float(obs_part[q]) + d
            diff = target - float(now_part[q])
            if q in _ANGLE_QUANTITIES:
                diff = _wrap_pi(diff)
            comp = round(diff, 4) + 0.0
            if abs(comp - d) > 1e-4:
                adjusted = True
            new_q[q] = comp
        out[part] = new_q
    return out, adjusted


def is_fine_action(
    action: dict[str, dict[str, float]],
    *,
    fine_distance_cm: float = 3.0,
    fine_angle_rad: float = 0.25,
) -> bool:
    max_dist_cm = 0.0
    max_rot_rad = 0.0
    for part, quantities in action.items():
        if "gripper" in part.lower():
            if any(abs(float(v)) > 1e-4 for v in quantities.values()):
                return True
            continue
        dx = float(quantities.get("x", 0.0))
        dy = float(quantities.get("y", 0.0))
        dz = float(quantities.get("z", 0.0))
        dist = math.sqrt(dx * dx + dy * dy + dz * dz)
        if dist > max_dist_cm:
            max_dist_cm = dist
        for ang in _ANGLE_QUANTITIES:
            if ang in quantities:
                rot = abs(float(quantities[ang]))
                if rot > max_rot_rad:
                    max_rot_rad = rot
    return max_dist_cm <= fine_distance_cm and max_rot_rad <= fine_angle_rad


def make_early_action_predicate(
    action_schema: dict[str, tuple[str, ...]],
    *,
    think_end: str | None = "</think>",
) -> Callable[[str], bool]:
    def _predicate(text: str) -> bool:
        if think_end and "<think>" in text and think_end not in text:
            return False
        if text.count("```") < 2:
            return False
        try:
            JsonBlockProtocol.extract_action(text, action_schema, think_end=think_end)
            return True
        except (NoActionBlockError, InvalidActionError):
            return False

    return _predicate


@dataclass(eq=False)
class _PlanPipe:
    req_id: int
    rev: int
    pkt_snap: VideoFramePacket
    user_msg: dict[str, Any]
    t_sim_start: float
    sent: bool = False
    stopping: bool = False
    task: asyncio.Task[None] | None = None
    effort: str = "default"


class StreamingDuplexAgent:
    def __init__(
        self,
        transport: ModelTransport,
        *,
        profile: ModelProfile | str = "qwen3_vl",
        context_policy: ContextPolicy | None = None,
        config: StreamingAgentConfig | None = None,
    ) -> None:
        self.transport = transport
        self.profile = get_profile(profile) if isinstance(profile, str) else profile
        self.context_policy = context_policy or WindowedImagesPolicy(keep_image_turns=5)
        self.config = config or StreamingAgentConfig()

    async def run_episode(
        self,
        env: StreamingBenchmarkEnv,
        episode: EpisodeSpec,
        *,
        step: int = 0,
        split: str = "stream",
        scheduled_events: list[EnvEvent] | None = None,
        on_frame: Callable[[VideoFramePacket, dict[str, Any]], list[EnvEvent] | None] | None = None,
    ) -> TrajectoryRecord:
        wall_start = time.monotonic()
        ring = FrameRingBuffer(maxlen=64)
        gate = AdaptiveFrameGate(
            motion_threshold=self.config.motion_threshold,
            interrupt_threshold=self.config.interrupt_threshold,
            heartbeat_s=self.config.heartbeat_s,
        )
        effort_ctrl = AdaptiveEffortController(
            initial=self.config.initial_effort, enabled=self.config.adaptive_effort
        )
        early_pred = (
            make_early_action_predicate(env.spec.action_schema, think_end=self.profile.think_end)
            if self.config.early_dispatch_on_json
            else None
        )

        pending_events = sorted(list(scheduled_events or []), key=lambda e: e.t_sim)
        dispatched_events: list[dict[str, Any]] = []
        event_reaction_latencies: list[float] = []
        unanswered_event_t: float | None = None

        stop_event = asyncio.Event()
        plan_trigger = asyncio.Event()
        prewarm_queue: asyncio.Queue[VideoFramePacket] = asyncio.Queue(maxsize=4)
        completed_queue: asyncio.Queue[
            tuple[_PlanPipe, ModelTurnResult | None, BaseException | None]
        ] = asyncio.Queue()

        max_conc = max(1, int(self.config.max_concurrent_requests))
        req_slots = asyncio.Semaphore(max_conc)
        live_pipes: set[_PlanPipe] = set()

        messages: list[dict[str, Any]] = []
        turns: list[TurnTrace] = []
        chunk_rewards: list[float] = []
        side_channel_traces: list[dict[str, Any]] = []
        side_tasks: set[asyncio.Task[None]] = set()

        stats = {
            "frames_streamed": 0,
            "frames_admitted": 0,
            "frames_skipped": 0,
            "kv_prewarms": 0,
            "sse_cancellations": 0,
            "overlapping_requests": 0,
            "stale_discards": 0,
            "early_dispatches": 0,
            "action_preemptions": 0,
            "motion_compensations": 0,
            "mid_motion_replans": 0,
            "fine_motion_holds": 0,
            "side_channel_queries": 0,
            "total_prompt_tokens": 0,
            "total_cached_tokens": None,
            "total_completion_tokens": 0,
            "total_reasoning_tokens": 0,
        }

        scene_rev = 0
        req_counter = 0
        latest_req_id = 0
        latest_pkt: VideoFramePacket | None = None
        last_plan_t_sim = -1e9
        last_action_t_sim = -1e9
        active_action_is_fine = False
        fine_hold_recorded = False
        dispatching = False
        end_reason = EndReason.ENV
        env_end_reason: str | None = None
        done = False
        success = False
        instruction = ""
        paused = False
        pending_event_notes: list[str] = []

        def _prune_pipes(before_req_id: int | None = None) -> None:
            for p in list(live_pipes):
                if before_req_id is None or p.req_id < before_req_id:
                    if p.task is not None and not p.task.done() and not p.stopping:
                        p.stopping = True
                        p.task.cancel()
                        stats["sse_cancellations"] += 1

        def _has_current_pipe() -> bool:
            return any(
                p.rev == scene_rev
                and not p.stopping
                and p.task is not None
                and not p.task.done()
                for p in live_pipes
            )

        def _launch_pipe() -> _PlanPipe | None:
            nonlocal req_counter, latest_req_id, last_plan_t_sim
            if latest_pkt is None or latest_pkt.done or stop_event.is_set() or paused:
                return None
            req_counter += 1
            req_id = req_counter
            latest_req_id = req_id

            if max_conc <= 1:
                _prune_pipes(before_req_id=req_id)
            else:
                _prune_pipes(before_req_id=req_id - (max_conc - 1))

            pkt_snap = latest_pkt
            last_plan_t_sim = pkt_snap.t_sim
            rev_snap = scene_rev
            notes = list(pending_event_notes)
            recent_pkts = ring.recent(self.config.video_frames_per_turn)

            user_msg = _build_video_user_message(pkt_snap, recent_pkts, notes or None)
            prepared = self.context_policy.prepare(list(messages) + [user_msg], profile=self.profile)
            effort_snap = effort_ctrl.current if self.config.adaptive_effort else "default"
            pipe = _PlanPipe(
                req_id=req_id,
                rev=rev_snap,
                pkt_snap=pkt_snap,
                user_msg=user_msg,
                t_sim_start=pkt_snap.t_sim,
                effort=effort_snap,
            )

            def _on_transport(event: str) -> None:
                if event == "released":
                    pipe.sent = False
                    return
                if event == "uploaded":
                    pipe.sent = True
                    others = [
                        p
                        for p in live_pipes
                        if p.req_id < pipe.req_id
                        and p.task is not None
                        and not p.task.done()
                        and p.sent
                    ]
                    if others:
                        stats["overlapping_requests"] += 1
                    _prune_pipes(before_req_id=pipe.req_id)

            async def _runner() -> None:
                try:
                    async with req_slots:
                        if (
                            stop_event.is_set()
                            or pipe.stopping
                            or pipe.rev != scene_rev
                            or pipe.req_id < latest_req_id
                        ):
                            raise asyncio.CancelledError()
                        res = await self.transport.generate(
                            prepared,
                            profile=self.profile,
                            sampling=self.config.sampling,
                            effort=pipe.effort,
                            on_transport=_on_transport,
                            early_stop_predicate=early_pred,
                        )
                    await completed_queue.put((pipe, res, None))
                except asyncio.CancelledError as exc:
                    await completed_queue.put((pipe, None, exc))
                except BaseException as exc:
                    await completed_queue.put((pipe, None, exc))
                finally:
                    live_pipes.discard(pipe)

            live_pipes.add(pipe)
            pipe.task = asyncio.create_task(_runner())
            return pipe

        try:
            init_pkt = await env.start_stream(
                episode,
                stream_hz=self.config.stream_hz,
                clock_mode=self.config.clock_mode,
            )
            wall_start = time.monotonic()
            instruction = init_pkt.instruction
            latest_pkt = init_pkt
            ring.push(init_pkt)
            gate.evaluate(init_pkt)
            stats["frames_streamed"] += 1
            stats["frames_admitted"] += 1

            sys_prompt = JsonBlockProtocol.system_prompt(env.spec.environment_prompt, instruction)
            messages.append({"role": "system", "content": sys_prompt})
            if on_frame is not None:
                extra_evs = on_frame(
                    init_pkt,
                    {
                        "instruction": instruction,
                        "actions_dispatched": 0,
                        "in_flight": False,
                        "stats": dict(stats),
                    },
                )
                if extra_evs:
                    pending_events.extend(extra_evs)
                    pending_events.sort(key=lambda e: e.t_sim)
            plan_trigger.set()

            async def _video_producer() -> None:
                nonlocal latest_pkt, scene_rev, done, success, env_end_reason, paused
                nonlocal unanswered_event_t, active_action_is_fine, fine_hold_recorded, instruction
                try:
                    async for pkt in env.stream_frames(
                        stop_event=stop_event,
                        realtime_pacing=self.config.realtime_pacing,
                        stream_hz=self.config.stream_hz,
                    ):
                        latest_pkt = pkt
                        ring.push(pkt)
                        stats["frames_streamed"] += 1

                        if on_frame is not None:
                            extra_evs = on_frame(
                                pkt,
                                {
                                    "instruction": instruction,
                                    "actions_dispatched": len(chunk_rewards),
                                    "in_flight": _has_current_pipe(),
                                    "stats": dict(stats),
                                },
                            )
                            if extra_evs:
                                pending_events.extend(extra_evs)
                                pending_events.sort(key=lambda e: e.t_sim)

                        while pending_events and pending_events[0].t_sim <= pkt.t_sim:
                            ev = pending_events.pop(0)
                            await env.inject_event(ev)
                            dispatched_events.append(ev.to_dict())
                            if ev.kind in ("readonly_query", "side_query"):
                                q_text = str(
                                    ev.payload.get("question") or ev.payload.get("text") or ""
                                ).strip()
                                if q_text:
                                    msg_snap = list(messages)
                                    recent_snap = ring.recent(self.config.video_frames_per_turn)
                                    goal_snap = instruction

                                    async def _run_side(
                                        q: str = q_text,
                                        t_ev: float = ev.t_sim,
                                        pkt_s: VideoFramePacket = pkt,
                                        rec_s: list[VideoFramePacket] = recent_snap,
                                        msgs_s: list[dict[str, Any]] = msg_snap,
                                        g_s: str = goal_snap,
                                    ) -> None:
                                        side_eff = "low" if self.config.adaptive_effort else "default"
                                        try:
                                            ans, s_res = await query_forked_side_channel(
                                                messages=msgs_s,
                                                latest_pkt=pkt_s,
                                                recent_pkts=rec_s,
                                                question=q,
                                                transport=self.transport,
                                                profile=self.profile,
                                                context_policy=self.context_policy,
                                                active_goal=g_s,
                                                sampling=self.config.sampling,
                                                effort=side_eff,
                                            )
                                        except asyncio.CancelledError:
                                            return
                                        except Exception as exc:
                                            side_channel_traces.append(
                                                {
                                                    "t_sim": t_ev,
                                                    "question": q,
                                                    "answer": "",
                                                    "error": str(exc),
                                                }
                                            )
                                            return
                                        if stop_event.is_set():
                                            return
                                        stats["side_channel_queries"] += 1
                                        side_channel_traces.append(
                                            {
                                                "t_sim": t_ev,
                                                "question": q,
                                                "answer": ans,
                                                "wall_time_s": s_res.wall_time_s,
                                                "ttft_s": s_res.ttft_s,
                                                "prompt_tokens": s_res.prompt_tokens,
                                                "cached_tokens": s_res.cached_tokens,
                                            }
                                        )

                                    st_task = asyncio.create_task(_run_side())
                                    side_tasks.add(st_task)
                                    st_task.add_done_callback(side_tasks.discard)
                                continue

                            scene_rev += 1
                            if ev.kind in ("pause", "stop"):
                                paused = True
                                active_action_is_fine = False
                                stats["action_preemptions"] += 1
                                _prune_pipes()
                                await env.preempt_action()
                            elif ev.kind == "resume":
                                paused = False
                                unanswered_event_t = ev.t_sim
                            elif ev.kind == "instruction_update":
                                unanswered_event_t = ev.t_sim
                                new_inst = str(ev.payload.get("instruction", "")).strip()
                                if new_inst:
                                    instruction = new_inst
                                    # Preserve messages[0] when stable_system_prompt is enabled so
                                    # prefix KV-caches survive interrupts; the new goal is delivered
                                    # via the appended [EVENT] note below.
                                    if (
                                        not self.config.stable_system_prompt
                                        and messages
                                        and messages[0].get("role") == "system"
                                    ):
                                        messages[0]["content"] = JsonBlockProtocol.system_prompt(
                                            env.spec.environment_prompt, instruction
                                        )
                                effort_ctrl.on_event(ev.kind)
                                # Only the latest goal counts if the previous one is still pending.
                                pending_event_notes[:] = [
                                    n for n in pending_event_notes if not n.startswith("INSTRUCTION UPDATED")
                                ]
                                pending_event_notes.append(
                                    f"INSTRUCTION UPDATED — stop the previous goal immediately and follow ONLY the new TASK: {new_inst}"
                                )
                            elif ev.kind == "user_utterance":
                                unanswered_event_t = ev.t_sim
                                effort_ctrl.on_event(ev.kind)
                                pending_event_notes.append(f"User says: {ev.payload.get('text', '')}")
                            if not paused:
                                plan_trigger.set()

                        admit, should_interrupt, diff = gate.evaluate(pkt)
                        if admit:
                            stats["frames_admitted"] += 1
                            if self.config.prewarm_kv and not pkt.done:
                                if prewarm_queue.full():
                                    try:
                                        prewarm_queue.get_nowait()
                                    except asyncio.QueueEmpty:
                                        pass
                                prewarm_queue.put_nowait(pkt)
                        else:
                            stats["frames_skipped"] += 1

                        if pkt.done:
                            done = True
                            success = pkt.is_success
                            env_end_reason = pkt.env_end_reason
                            stop_event.set()
                            plan_trigger.set()
                            break

                        if (
                            self.config.interrupt_on_scene_change
                            and should_interrupt
                            and pkt.action_phase == "idle"
                            and _has_current_pipe()
                        ):
                            effort_ctrl.on_event("scene_change")
                            scene_rev += 1
                            plan_trigger.set()

                        if pkt.action_phase in ("idle", "reached", "stopped", "preempted"):
                            if not dispatching:
                                active_action_is_fine = False
                                fine_hold_recorded = False
                                if not paused and not _has_current_pipe():
                                    if pkt.action_phase != "idle":
                                        effort_ctrl.on_outcome(pkt.action_phase, diff)
                                    plan_trigger.set()
                        elif (
                            pkt.action_phase == "executing"
                            and self.config.replan_during_motion
                            and admit
                            and not paused
                            and not _has_current_pipe()
                            and (pkt.t_sim - max(last_plan_t_sim, last_action_t_sim))
                            >= self.config.min_replan_interval_s
                        ):
                            if self.config.fine_motion_guard and active_action_is_fine:
                                if not fine_hold_recorded:
                                    stats["fine_motion_holds"] += 1
                                    fine_hold_recorded = True
                            else:
                                stats["mid_motion_replans"] += 1
                                effort_ctrl.on_outcome(pkt.action_phase, diff)
                                plan_trigger.set()

                        if (
                            stats["frames_streamed"] >= self.config.max_frames
                            or (time.monotonic() - wall_start) >= self.config.max_wall_s
                        ):
                            stop_event.set()
                            plan_trigger.set()
                            break
                finally:
                    stop_event.set()
                    plan_trigger.set()

            async def _kv_prewarmer() -> None:
                while not stop_event.is_set():
                    try:
                        pkt = await asyncio.wait_for(prewarm_queue.get(), timeout=0.3)
                    except asyncio.TimeoutError:
                        continue
                    if stop_event.is_set() or pkt.done:
                        break
                    try:
                        prewarm_msgs = list(messages) + [
                            _build_video_user_message(
                                pkt, ring.recent(self.config.video_frames_per_turn), None
                            )
                        ]
                        prepared = self.context_policy.prepare(prewarm_msgs, profile=self.profile)
                        fast_profile = _without_thinking(self.profile)
                        await self.transport.generate(
                            prepared,
                            profile=fast_profile,
                            sampling={"max_tokens": 1, "temperature": 0.0},
                        )
                        stats["kv_prewarms"] += 1
                    except asyncio.CancelledError:
                        raise
                    except Exception:
                        pass

            producer_task = asyncio.create_task(_video_producer())
            prewarm_task = asyncio.create_task(_kv_prewarmer()) if self.config.prewarm_kv else None
            trigger_task: asyncio.Task[bool] | None = None
            result_task: asyncio.Task[
                tuple[_PlanPipe, ModelTurnResult | None, BaseException | None]
            ] | None = None

            try:
                turn_idx = 0
                while not stop_event.is_set() and turn_idx < self.config.max_actions:
                    if trigger_task is None:
                        trigger_task = asyncio.create_task(plan_trigger.wait())
                    if result_task is None:
                        result_task = asyncio.create_task(completed_queue.get())

                    wait_set: set[asyncio.Task[Any]] = {trigger_task, result_task}
                    if not producer_task.done():
                        wait_set.add(producer_task)
                    done_set, _ = await asyncio.wait(
                        wait_set,
                        return_when=asyncio.FIRST_COMPLETED,
                    )

                    if producer_task in done_set:
                        prod_exc = producer_task.exception()
                        if prod_exc is not None:
                            raise prod_exc
                        stop_event.set()
                        break

                    if result_task in done_set:
                        pipe, model_res, exc = result_task.result()
                        result_task = None

                        if isinstance(exc, asyncio.CancelledError):
                            turns.append(
                                TurnTrace(
                                    turn_idx=turn_idx,
                                    t_sim_start=pipe.t_sim_start,
                                    t_sim_after_think=latest_pkt.t_sim if latest_pkt else pipe.t_sim_start,
                                    t_sim_end=latest_pkt.t_sim if latest_pkt else pipe.t_sim_start,
                                    think_wall_s=0.0,
                                    think_virtual_s=0.0,
                                    env_wall_s=0.0,
                                    cancelled=True,
                                    effort=pipe.effort if pipe.effort != "default" else None,
                                )
                            )
                        elif exc is not None:
                            if pipe.rev != scene_rev or pipe.req_id != latest_req_id:
                                stats["stale_discards"] += 1
                            else:
                                raise exc
                        else:
                            assert model_res is not None
                            stats["total_prompt_tokens"] += model_res.prompt_tokens
                            if model_res.cached_tokens is not None:
                                stats["total_cached_tokens"] = (
                                    stats["total_cached_tokens"] or 0
                                ) + model_res.cached_tokens
                            stats["total_completion_tokens"] += model_res.completion_tokens
                            stats["total_reasoning_tokens"] += model_res.reasoning_tokens

                            if (
                                stop_event.is_set()
                                or paused
                                or pipe.rev != scene_rev
                                or pipe.req_id != latest_req_id
                            ):
                                stats["stale_discards"] += 1
                                turns.append(
                                    TurnTrace(
                                        turn_idx=turn_idx,
                                        t_sim_start=pipe.t_sim_start,
                                        t_sim_after_think=latest_pkt.t_sim if latest_pkt else pipe.t_sim_start,
                                        t_sim_end=latest_pkt.t_sim if latest_pkt else pipe.t_sim_start,
                                        think_wall_s=model_res.wall_time_s,
                                        think_virtual_s=0.0,
                                        env_wall_s=0.0,
                                        cancelled=True,
                                        effort=pipe.effort if pipe.effort != "default" else None,
                                    )
                                )
                            else:
                                if model_res.early_stopped:
                                    stats["early_dispatches"] += 1

                                # Every new note bumps scene_rev, so this reply has seen all of them.
                                # Replies that were cancelled or discarded leave them pending.
                                pending_event_notes.clear()
                                messages.append(pipe.user_msg)
                                assistant_msg: dict[str, Any] = {
                                    "role": "assistant",
                                    "content": model_res.text,
                                }
                                if model_res.reasoning_text:
                                    assistant_msg["reasoning_content"] = model_res.reasoning_text
                                messages.append(assistant_msg)

                                parse_source = (
                                    model_res.text
                                    if model_res.text.strip()
                                    else model_res.reasoning_text
                                )
                                try:
                                    action = JsonBlockProtocol.extract_action(
                                        parse_source,
                                        env.spec.action_schema,
                                        think_end=self.profile.think_end,
                                    )
                                except (NoActionBlockError, InvalidActionError) as parse_exc:
                                    end_reason = (
                                        EndReason.PARSE
                                        if isinstance(parse_exc, NoActionBlockError)
                                        else EndReason.INVALID_ACTION
                                    )
                                    turns.append(
                                        TurnTrace(
                                            turn_idx=turn_idx,
                                            t_sim_start=pipe.t_sim_start,
                                            t_sim_after_think=latest_pkt.t_sim if latest_pkt else pipe.t_sim_start,
                                            t_sim_end=latest_pkt.t_sim if latest_pkt else pipe.t_sim_start,
                                            think_wall_s=model_res.wall_time_s,
                                            think_virtual_s=0.0,
                                            env_wall_s=0.0,
                                            prompt_tokens=model_res.prompt_tokens,
                                            cached_tokens=model_res.cached_tokens,
                                            completion_tokens=model_res.completion_tokens,
                                            reasoning_tokens=model_res.reasoning_tokens,
                                            ttft_s=model_res.ttft_s,
                                            response_text=model_res.text,
                                            reasoning_text=model_res.reasoning_text,
                                            error=str(parse_exc),
                                            effort=pipe.effort if pipe.effort != "default" else None,
                                        )
                                    )
                                    stop_event.set()
                                    break

                                if unanswered_event_t is not None and latest_pkt is not None:
                                    event_reaction_latencies.append(
                                        max(0.0, latest_pkt.t_sim - unanswered_event_t)
                                    )
                                    unanswered_event_t = None

                                exec_action = action
                                if self.config.motion_compensation and latest_pkt is not None:
                                    exec_action, was_comp = compensate_action_delta(
                                        action, pipe.pkt_snap.state, latest_pkt.state
                                    )
                                    if was_comp:
                                        stats["motion_compensations"] += 1

                                active_action_is_fine = is_fine_action(
                                    exec_action,
                                    fine_distance_cm=self.config.fine_distance_cm,
                                    fine_angle_rad=self.config.fine_angle_rad,
                                )
                                effort_ctrl.on_action(is_fine=active_action_is_fine)
                                fine_hold_recorded = False

                                t_env0 = time.monotonic()
                                dispatching = True
                                try:
                                    status = await env.submit_action(
                                        exec_action, action_id=f"a{turn_idx}", preempt=True
                                    )
                                finally:
                                    dispatching = False
                                last_action_t_sim = (
                                    latest_pkt.t_sim if latest_pkt is not None else pipe.t_sim_start
                                )
                                if not pending_event_notes:
                                    plan_trigger.clear()
                                    if trigger_task is not None:
                                        if not trigger_task.done():
                                            trigger_task.cancel()
                                        trigger_task = None
                                if status.status == "preempted":
                                    stats["action_preemptions"] += 1
                                chunk_rewards.append(0.0)

                                turns.append(
                                    TurnTrace(
                                        turn_idx=turn_idx,
                                        t_sim_start=pipe.t_sim_start,
                                        t_sim_after_think=latest_pkt.t_sim if latest_pkt else pipe.t_sim_start,
                                        t_sim_end=latest_pkt.t_sim if latest_pkt else pipe.t_sim_start,
                                        think_wall_s=model_res.wall_time_s,
                                        think_virtual_s=0.0,
                                        env_wall_s=time.monotonic() - t_env0,
                                        prompt_tokens=model_res.prompt_tokens,
                                        cached_tokens=model_res.cached_tokens,
                                        completion_tokens=model_res.completion_tokens,
                                        reasoning_tokens=model_res.reasoning_tokens,
                                        ttft_s=model_res.ttft_s,
                                        action=exec_action,
                                        outcome=status.status,
                                        response_text=model_res.text,
                                        reasoning_text=model_res.reasoning_text,
                                        effort=pipe.effort if pipe.effort != "default" else None,
                                    )
                                )
                                turn_idx += 1

                    if trigger_task is not None and trigger_task in done_set:
                        trigger_task = None
                        plan_trigger.clear()
                        if not stop_event.is_set() and not paused and not _has_current_pipe():
                            _launch_pipe()

                if not done and not stop_event.is_set():
                    end_reason = EndReason.STEP_LIMIT
                    stop_event.set()
                elif not done and end_reason == EndReason.ENV:
                    end_reason = EndReason.TIME_LIMIT

                if side_tasks:
                    await asyncio.gather(*list(side_tasks), return_exceptions=True)

            finally:
                stop_event.set()
                for waiter in (trigger_task, result_task):
                    if waiter is not None and not waiter.done():
                        waiter.cancel()
                _prune_pipes()
                bg_tasks: list[asyncio.Task[Any]] = [
                    p.task for p in list(live_pipes) if p.task is not None
                ] + list(side_tasks)
                for st in list(side_tasks):
                    if not st.done():
                        st.cancel()
                for bg in (producer_task, prewarm_task, trigger_task, result_task):
                    if bg is not None:
                        if not bg.done():
                            bg.cancel()
                        bg_tasks.append(bg)
                if bg_tasks:
                    await asyncio.gather(*bg_tasks, return_exceptions=True)
        finally:
            await env.close()

        wall_total = max(1e-6, time.monotonic() - wall_start)
        if success and chunk_rewards:
            chunk_rewards[-1] = 1.0
        metrics = {
            **stats,
            "strategy": "kv_prewarm_duplex",
            "effective_stream_fps": round(stats["frames_streamed"] / wall_total, 2),
            "event_reaction_latencies_s": event_reaction_latencies,
        }
        if side_channel_traces:
            metrics["side_channel_traces"] = side_channel_traces
        return TrajectoryRecord(
            step=step,
            uid=episode.uid,
            benchmark=env.spec.name,
            data_source=episode.data_source,
            env_args=dict(episode.env_args),
            instruction=instruction,
            score=1.0 if success else 0.0,
            success=success,
            done=done,
            num_turns=len([m for m in messages if m["role"] in ("user", "assistant")]),
            num_chunks=len(chunk_rewards),
            executed_steps=latest_pkt.total_steps if latest_pkt else 0,
            end_reason=end_reason,
            env_end_reason=env_end_reason,
            run_tag=RunTag(
                benchmark=env.spec.name,
                benchmark_version=env.spec.version,
                split=split,
                clock_mode=self.config.clock_mode,
                context_policy=self.context_policy.name,
                harness_level="streaming_duplex_a",
                model=self.transport.model_name,
                profile=self.profile.name,
                effort=self.config.initial_effort,
                sampling=dict(self.config.sampling or self.profile.default_sampling),
            ),
            chunk_rewards=chunk_rewards,
            turns=turns,
            events=dispatched_events,
            metrics=metrics,
            wall_time_s=wall_total,
            sim_time_s=latest_pkt.t_sim if latest_pkt else 0.0,
        )


def _without_thinking(profile: ModelProfile) -> ModelProfile:
    extra = copy.deepcopy(profile.extra_body)
    if "deepseek" in profile.name.lower():
        extra.pop("chat_template_kwargs", None)
        extra.pop("reasoning_effort", None)
        extra["thinking"] = {"type": "disabled"}
    else:
        ctk = dict(extra.get("chat_template_kwargs") or {})
        ctk["enable_thinking"] = False
        extra["chat_template_kwargs"] = ctk
    return ModelProfile(
        name=profile.name + "_nothink",
        think_end=profile.think_end,
        strip_historical_think=profile.strip_historical_think,
        replay_reasoning_content=False,
        image_format=profile.image_format,
        default_sampling=dict(profile.default_sampling),
        extra_body=extra,
        max_context_tokens=profile.max_context_tokens,
        max_images=profile.max_images,
    )


def _build_video_user_message(
    latest_pkt: VideoFramePacket,
    recent_pkts: list[VideoFramePacket],
    notes: list[str] | None,
) -> dict[str, Any]:
    text = JsonBlockProtocol.turn_text(latest_pkt.state, event_notes=notes)
    blocks: list[dict[str, Any]] = [{"type": "text", "text": text}]
    pkts = recent_pkts or [latest_pkt]
    for pkt in pkts:
        multi = len(pkts) > 1
        for frame in pkt.frames:
            label = f"[{frame.name} @ t={pkt.t_sim:.2f}s]" if multi else f"[{frame.name}]"
            blocks.append({"type": "text", "text": label})
            blocks.append({"type": "image", "frame": frame})
    return {"role": "user", "content": blocks}


_READONLY_FALLBACK_SYSTEM_PROMPT = (
    "You are a visual side-channel observer for a real-time agent harness. "
    "Answer only the user's question concisely in their language using the live camera frames. "
    "Do NOT output any action JSON block."
)


def build_readonly_side_message(
    latest_pkt: VideoFramePacket,
    recent_pkts: list[VideoFramePacket],
    question: str,
    *,
    active_goal: str = "",
) -> dict[str, Any]:
    goal_clause = (
        f" Active task (do NOT modify or advance): {active_goal}." if active_goal else ""
    )
    header = (
        "[READ-ONLY SIDE-CHANNEL QUERY — answer only the user's question concisely in their "
        f"language from the current observation; do NOT output a ```json action block.]{goal_clause}\n"
        f"Question: {question.strip()}"
    )
    state_text = JsonBlockProtocol.turn_text(latest_pkt.state, event_notes=[header])
    blocks: list[dict[str, Any]] = [{"type": "text", "text": state_text}]
    pkts = recent_pkts or [latest_pkt]
    for pkt in pkts:
        multi = len(pkts) > 1
        for frame in pkt.frames:
            label = f"[{frame.name} @ t={pkt.t_sim:.2f}s]" if multi else f"[{frame.name}]"
            blocks.append({"type": "text", "text": label})
            blocks.append({"type": "image", "frame": frame})
    return {"role": "user", "content": blocks}


async def query_forked_side_channel(
    *,
    messages: list[dict[str, Any]],
    latest_pkt: VideoFramePacket,
    recent_pkts: list[VideoFramePacket],
    question: str,
    transport: ModelTransport,
    profile: ModelProfile,
    context_policy: ContextPolicy,
    active_goal: str = "",
    sampling: dict[str, Any] | None = None,
    effort: str = "low",
) -> tuple[str, ModelTurnResult]:
    """Fork an ephemeral read-only turn off `messages` without mutating the main prefix."""
    base = (
        list(messages)
        if messages
        else [{"role": "system", "content": _READONLY_FALLBACK_SYSTEM_PROMPT}]
    )
    side_msg = build_readonly_side_message(
        latest_pkt,
        recent_pkts,
        question,
        active_goal=active_goal,
    )
    prepared = context_policy.prepare(base + [side_msg], profile=profile)
    res = await transport.generate(
        prepared,
        profile=profile,
        sampling=sampling,
        effort=effort,
    )
    raw = res.text
    if profile.think_end and profile.think_end in raw:
        raw = raw.rpartition(profile.think_end)[2]
    cleaned = JsonBlockProtocol.JSON_BLOCK_PATTERN.sub("", raw).strip()
    return (cleaned or raw.strip()), res
