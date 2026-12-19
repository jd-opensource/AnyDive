from __future__ import annotations

import asyncio
import copy
import json
import math
import os
import re
import time
from collections import deque
from dataclasses import dataclass, replace
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from aiohttp import WSMsgType, web

from benchmarks.core.duplex_agent import (
    AdaptiveEffortController,
    compensate_action_delta,
    is_fine_action,
    make_early_action_predicate,
    query_forked_side_channel,
)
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
from benchmarks.core.schema import ClockMode, EpisodeSpec
from benchmarks.core.streaming import (
    AdaptiveFrameGate,
    FrameRingBuffer,
    StreamingBenchmarkEnv,
    VideoFramePacket,
)
from benchmarks.live.views import compose_live_grid_jpeg
from benchmarks.live.voice import RealtimeVoiceSession

_WEB_DIR = Path(__file__).with_name("web")
_CHINA_TZ = timezone(timedelta(hours=8))

_PAUSE_CMD_RE = re.compile(r"^(停|暂停|停一下|等一下|先别动|pause|wait|hold on)$", re.IGNORECASE)
_RESUME_CMD_RE = re.compile(r"^(继续|继续执行|接着做|resume|continue)$", re.IGNORECASE)
_CANCEL_CMD_RE = re.compile(r"^(取消|取消任务|停止任务|cancel|cancel task)$", re.IGNORECASE)
_STATUS_CMD_RE = re.compile(
    r"^(进度怎么样|进度如何|现在到哪了|你在做什么|what are you doing|status)$",
    re.IGNORECASE,
)
_IMPERATIVE_ACTION_RE = re.compile(
    r"^(请|帮我|把|将|去|拿|抓|放|移|往|向|打开|关闭|拉开|推开|凑近|看看|查看|检查|你能帮|可以帮|"
    r"please\b|can you\b|could you\b|pick\b|place\b|move\b|put\b|open\b|close\b|grasp\b|hover\b|reach\b|"
    r"look\s+inside\b|check\s+inside\b|inspect\b|find\b)",
    re.IGNORECASE,
)
_ACTION_CLAUSE_ZH_RE = re.compile(
    r"(放到|放进|放在|拿到|拿起|抓起|移到|推到|拉出|拉开|推开|打开|关上|看看.*里|查看.*里|检查)"
)
_INTERROGATIVE_ZH_RE = re.compile(r"(什么|哪些|在哪|哪里|哪边|多少|多远|多高|为什么|怎么|吗|呢|[?？]$)")
_READONLY_PREFIX_RE = re.compile(
    r"^(为什么|现在是什么情况|你看到了什么|桌面上?有(什么|哪些)|桌子上?有(什么|哪些)|"
    r"画面(里|上)?有(什么|哪些)|场景里?有(什么|哪些)|还要多久|"
    r"what\s+(did you|is on|are on|do you see|objects)|where\s+(is|are)\b|why\b|"
    r"how\s+(far|long|many)\b|is\s+the\b|are\s+there\b)",
    re.IGNORECASE,
)
_READONLY_ZH_TAIL_RE = re.compile(
    r"(在哪|在哪里|哪边|多远|多高|张开了吗|闭合了吗|抓到了吗)[?？]?$"
)


def _is_readonly_question(text: str, *, has_active_goal: bool = True) -> bool:
    clean = text.strip()
    if clean.lower().startswith("/ask "):
        return True
    if not has_active_goal:
        return False
    if _IMPERATIVE_ACTION_RE.search(clean):
        return False
    if _ACTION_CLAUSE_ZH_RE.search(clean):
        return False
    norm = clean.rstrip(".。!！?？,， ")
    return bool(_READONLY_PREFIX_RE.search(norm) or _READONLY_ZH_TAIL_RE.search(clean))


def _live_environment_prompt(raw_env_prompt: str) -> str:
    live_clause = (
        "- Live interactive session: simulation keeps running continuously across operator instructions. "
        "Move in smooth, observable increments; once the current instruction is satisfied and stable, "
        "output 0 for all quantities to hold position."
    )
    if "- the episode ends by itself" in raw_env_prompt:
        lines = [
            ln
            for ln in raw_env_prompt.splitlines()
            if "episode ends by itself" not in ln
        ]
        lines.append(live_clause)
        return "\n".join(lines)
    if "Ending:" in raw_env_prompt and "Answer format:" in raw_env_prompt:
        head, _, tail = raw_env_prompt.partition("Ending:")
        _, sep, ans = tail.partition("Answer format:")
        return f"{head}Live session:\n{live_clause}\n\n{sep}{ans}"
    return f"{raw_env_prompt}\n{live_clause}"


def _clamp_action_step(
    action: dict[str, dict[str, float]],
    *,
    max_step_cm: float | None,
) -> tuple[dict[str, dict[str, float]], bool]:
    if not max_step_cm or max_step_cm <= 0:
        return action, False
    out: dict[str, dict[str, float]] = {}
    clamped = False
    for part, quantities in action.items():
        if "gripper" in part.lower():
            out[part] = dict(quantities)
            continue
        dx = float(quantities.get("x", 0.0))
        dy = float(quantities.get("y", 0.0))
        dz = float(quantities.get("z", 0.0))
        norm = math.hypot(dx, dy, dz)
        if norm > max_step_cm and norm > 1e-6:
            scale = max_step_cm / norm
            clamped = True
            new_q = dict(quantities)
            for axis in ("x", "y", "z"):
                if axis in new_q:
                    new_q[axis] = round(float(new_q[axis]) * scale, 3) + 0.0
            out[part] = new_q
        else:
            out[part] = dict(quantities)
    return out, clamped


def _is_zero_action(action: dict[str, dict[str, float]]) -> bool:
    for quantities in action.values():
        for v in quantities.values():
            if abs(float(v)) > 1e-4:
                return False
    return True


def _format_action_summary(benchmark: str, action: dict[str, dict[str, float]]) -> tuple[str, list[dict[str, str]]]:
    if benchmark == "robodojo":
        cards: list[dict[str, str]] = []
        parts_txt: list[str] = []
        for side, arm_k, grip_k in (
            ("L", "left_arm", "left_gripper"),
            ("R", "right_arm", "right_gripper"),
        ):
            arm = action.get(arm_k, {})
            grip = action.get(grip_k, {})
            dx, dy, dz = float(arm.get("x", 0.0)), float(arm.get("y", 0.0)), float(arm.get("z", 0.0))
            gw = float(grip.get("width", 0.0))
            cards.extend(
                [
                    {"label": f"{side}·ΔX", "value": f"{dx:+.1f} cm"},
                    {"label": f"{side}·ΔY", "value": f"{dy:+.1f} cm"},
                    {"label": f"{side}·ΔZ", "value": f"{dz:+.1f} cm"},
                    {"label": f"{side}·Grip", "value": "close" if gw < -1e-3 else ("open" if gw > 1e-3 else "hold")},
                ]
            )
            parts_txt.append(f"{side}({dx:+.1f}, {dy:+.1f}, {dz:+.1f} cm, grip={gw:+.0f})")
        return " · ".join(parts_txt), cards

    arm = action.get("arm", {})
    grip = action.get("gripper", {})
    dx, dy, dz = float(arm.get("x", 0.0)), float(arm.get("y", 0.0)), float(arm.get("z", 0.0))
    gw = float(grip.get("width", 0.0))
    grip_str = "close" if gw < -1e-3 else ("open" if gw > 1e-3 else "hold")
    cards = [
        {"label": "ΔX", "value": f"{dx:+.1f} cm"},
        {"label": "ΔY", "value": f"{dy:+.1f} cm"},
        {"label": "ΔZ", "value": f"{dz:+.1f} cm"},
        {"label": "Gripper", "value": grip_str},
    ]
    return f"Move arm: ({dx:+.1f}, {dy:+.1f}, {dz:+.1f}) cm · gripper={grip_str}", cards


@dataclass(frozen=True)
class LiveConsoleConfig:
    benchmark: str = "libero"
    host: str = "127.0.0.1"
    port: int = 8772
    stream_hz: float = 2.5
    video_frames_per_turn: int = 2
    image_turns: int = 5
    motion_threshold: float = 0.012
    interrupt_threshold: float = 0.18
    heartbeat_s: float = 1.5
    replan_during_motion: bool = True
    min_replan_interval_s: float = 0.5
    motion_compensation: bool = True
    fine_motion_guard: bool = True
    fine_distance_cm: float = 3.0
    fine_angle_rad: float = 0.25
    max_step_cm: float | None = 12.0
    max_concurrent_requests: int = 2
    early_dispatch_on_json: bool = True
    interrupt_on_scene_change: bool = True
    max_requests_per_goal: int = 60
    decision_model_label: str = "model"
    realtime_base_url: str | None = None
    realtime_api_key: str | None = None
    voice_model: str = "gpt-4o-realtime-preview"
    transcription_model: str = "gpt-4o-mini-transcribe"
    voice_silence_ms: int = 450
    sampling: dict[str, Any] | None = None
    stable_system_prompt: bool = False
    adaptive_effort: bool = False
    initial_effort: str = "low"


@dataclass(eq=False)
class _LivePipe:
    req_id: int
    rev: int
    pkt_snap: VideoFramePacket
    user_msg: dict[str, Any]
    t_wall_start: float
    moving_at_start: bool
    sent: bool = False
    stopping: bool = False
    task: asyncio.Task[None] | None = None
    effort: str = "default"


class LiveConsoleServer:
    def __init__(
        self,
        *,
        env: StreamingBenchmarkEnv,
        episodes: list[EpisodeSpec],
        transport: ModelTransport,
        profile: ModelProfile | str = "qwen3_vl",
        context_policy: ContextPolicy | None = None,
        config: LiveConsoleConfig | None = None,
        initial_episode_index: int = 0,
    ) -> None:
        if not episodes:
            raise ValueError("LiveConsoleServer requires at least one EpisodeSpec")
        self.config = config or LiveConsoleConfig()
        if self.config.benchmark not in ("libero", "robodojo"):
            raise ValueError(f"Unsupported live console benchmark {self.config.benchmark!r}")

        self.env = env
        self.episodes = list(episodes)
        self.episode_index = max(0, min(len(self.episodes) - 1, int(initial_episode_index)))
        self.transport = transport
        base_prof = get_profile(profile) if isinstance(profile, str) else profile
        self.profile = base_prof
        self.context_policy = context_policy or WindowedImagesPolicy(keep_image_turns=self.config.image_turns)

        self._ring = FrameRingBuffer(maxlen=64)
        self._gate = AdaptiveFrameGate(
            motion_threshold=self.config.motion_threshold,
            interrupt_threshold=self.config.interrupt_threshold,
            heartbeat_s=self.config.heartbeat_s,
        )
        self._early_pred = (
            make_early_action_predicate(self.env.spec.action_schema, think_end=self.profile.think_end)
            if self.config.early_dispatch_on_json
            else None
        )
        self._live_env_prompt = _live_environment_prompt(self.env.spec.environment_prompt)

        self.worker_id = os.getpid()
        self.rev: int = 0
        self.cleared_at: int = 0
        self.goal: str = ""
        self.goal_active: bool = False
        self.paused: bool = False
        self._speech_held: bool = False
        self.side_channel_queries: int = 0
        self.scene_task: str = ""
        self.status: str = "Starting simulation…"
        self.latest_action_text: str = "No action yet"
        self.latest_axes: list[dict[str, str]] = []
        self.latest_result_text: str = "No result yet"
        self.goal_reached: bool = False

        self.frame_jpeg: bytes | None = None
        self.frame_seq: int = 0
        self.latest_pkt: VideoFramePacket | None = None
        self.sim_time_s: float = 0.0
        self.total_steps: int = 0
        self.actions_dispatched: int = 0
        self.motion_requests: int = 0
        self.requests_for_goal: int = 0
        self.zero_hold_streak: int = 0
        self.last_latency_ms: dict[str, float] | None = None

        self.history: deque[dict[str, Any]] = deque(maxlen=150)
        self._event_id: int = 0
        self._messages: list[dict[str, Any]] = []
        self._pending_notes: list[str] = []

        self._resetting: bool = False
        self._reset_target_index: int | None = None
        self._stop_event = asyncio.Event()
        self._plan_trigger = asyncio.Event()
        self._frame_cond = asyncio.Condition()
        self._env_lock = asyncio.Lock()

        self._sem = asyncio.Semaphore(max(1, int(self.config.max_concurrent_requests)))
        self._pipes: set[_LivePipe] = set()
        self._req_seq: int = 0
        self._latest_req_id: int = 0
        self._completed_queue: asyncio.Queue[
            tuple[_LivePipe, ModelTurnResult | None, BaseException | None]
        ] = asyncio.Queue()

        self._active_action_is_fine: bool = False
        self._effort_ctrl = AdaptiveEffortController(
            initial=self.config.initial_effort,
            enabled=self.config.adaptive_effort,
        )
        self._last_plan_wall: float = 0.0
        self._last_dispatch_wall: float = 0.0

        self._runner: web.AppRunner | None = None
        self._bound_port: int = self.config.port
        self._stream_task: asyncio.Task[None] | None = None
        self._coord_task: asyncio.Task[None] | None = None
        self._voice_ws: web.WebSocketResponse | None = None
        self._voice_task: asyncio.Task[Any] | None = None

    @property
    def port(self) -> int:
        return self._bound_port

    @property
    def realtime_voice_available(self) -> bool:
        return bool(self.config.realtime_base_url and self.config.realtime_api_key)

    def _record(
        self,
        kind: str,
        text: str,
        *,
        rev: int | None = None,
        interruption: bool = False,
    ) -> dict[str, Any]:
        self._event_id += 1
        entry = {
            "id": self._event_id,
            "kind": kind,
            "text": text,
            "rev": self.rev if rev is None else rev,
            "interruption": bool(interruption),
            "time": datetime.now(_CHINA_TZ).strftime("%H:%M:%S"),
        }
        self.history.append(entry)
        return entry

    def _has_current_pipe(self) -> bool:
        return any((not p.stopping and p.rev == self.rev) for p in self._pipes)

    def _prune_pipes(self, keep: _LivePipe | None = None) -> int:
        cancelled = 0
        for p in list(self._pipes):
            if p is not keep and not p.stopping:
                p.stopping = True
                if p.task is not None and not p.task.done():
                    p.task.cancel()
                    cancelled += 1
        return cancelled

    def _rebuild_system_message(self, instruction: str) -> None:
        sys_prompt = JsonBlockProtocol.system_prompt(self._live_env_prompt, instruction)
        if self._messages and self._messages[0].get("role") == "system":
            # Keep messages[0] immutable when --stable-prefix is enabled so prefix KV-cache stays valid.
            if not self.config.stable_system_prompt:
                self._messages[0]["content"] = sys_prompt
        else:
            self._messages = [{"role": "system", "content": sys_prompt}]

    def _build_video_user_message(self, pkt: VideoFramePacket) -> dict[str, Any]:
        notes = list(self._pending_notes)
        user_text = JsonBlockProtocol.turn_text(pkt.state, event_notes=notes or None)
        blocks: list[dict[str, Any]] = [{"type": "text", "text": user_text}]
        recent = self._ring.recent(self.config.video_frames_per_turn) or [pkt]
        for snap in recent:
            for f in snap.frames:
                label = f"[{f.name} @ t={snap.t_sim:.2f}s]" if len(recent) > 1 else f"[{f.name}]"
                blocks.append({"type": "text", "text": label})
                blocks.append({"type": "image", "frame": f})
        return {"role": "user", "content": blocks}

    def _launch_pipe(self, pkt: VideoFramePacket) -> None:
        if not self.goal_active or not self.goal or self._resetting:
            return
        if self.requests_for_goal >= self.config.max_requests_per_goal:
            self.goal_active = False
            self.status = "Action request budget reached"
            self._record("system", self.status)
            return

        self._req_seq += 1
        req_id = self._req_seq
        self._latest_req_id = req_id
        moving = pkt.action_phase == "executing"
        if moving:
            self.motion_requests += 1

        user_msg = self._build_video_user_message(pkt)
        req_messages = list(self._messages) + [user_msg]
        effort_snap = self._effort_ctrl.current if self.config.adaptive_effort else "default"
        pipe = _LivePipe(
            req_id=req_id,
            rev=self.rev,
            pkt_snap=pkt,
            user_msg=user_msg,
            t_wall_start=time.monotonic(),
            moving_at_start=moving,
            effort=effort_snap,
        )
        self._pipes.add(pipe)
        self.requests_for_goal += 1
        self._last_plan_wall = time.monotonic()

        def _on_transport(stage: str) -> None:
            if stage == "uploaded":
                pipe.sent = True
                if not pipe.stopping and pipe.req_id == self._latest_req_id:
                    self._prune_pipes(keep=pipe)

        async def _run_pipe() -> None:
            res: ModelTurnResult | None = None
            err: BaseException | None = None
            try:
                async with self._sem:
                    if pipe.stopping or self._stop_event.is_set() or pipe.rev != self.rev:
                        raise asyncio.CancelledError()
                    prepared = self.context_policy.prepare(req_messages, profile=self.profile)
                    res = await self.transport.generate(
                        prepared,
                        profile=self.profile,
                        sampling=self.config.sampling,
                        effort=pipe.effort,
                        on_transport=_on_transport,
                        early_stop_predicate=self._early_pred,
                    )
                    if not pipe.sent:
                        _on_transport("uploaded")
            except BaseException as exc:
                err = exc
            finally:
                self._pipes.discard(pipe)
                await self._completed_queue.put((pipe, res, err))

        pipe.task = asyncio.create_task(_run_pipe())

    async def pause_motion(
        self,
        *,
        reason: str = "Paused · Resume or add instructions",
        speech_hold: bool = False,
    ) -> int:
        had_running = (
            self.goal_active
            or self._has_current_pipe()
            or (self.latest_pkt is not None and self.latest_pkt.action_phase == "executing")
        )
        self.rev += 1
        self.goal_active = False
        self.paused = bool(self.goal)
        self._speech_held = bool(speech_hold and self.goal)
        self._active_action_is_fine = False
        self._prune_pipes()
        self.status = reason if self.goal else "No active task to pause."
        if had_running or self.goal:
            self._record("system", self.status, interruption=had_running)

        async with self._env_lock:
            try:
                await self.env.preempt_action()
            except Exception:
                pass
        return self.rev

    async def resume_motion(self, *, quiet_if_not_held: bool = False) -> int:
        if not self.goal:
            if not quiet_if_not_held:
                self.status = "No task is paused."
                self._record("system", self.status)
            return self.rev
        self.rev += 1
        self.paused = False
        self._speech_held = False
        self.goal_active = True
        if self.requests_for_goal >= self.config.max_requests_per_goal:
            self.requests_for_goal = 0
        self.zero_hold_streak = 0
        self.status = "Resumed task"
        self._record("system", f"Resumed task: {self.goal}")
        self._plan_trigger.set()
        return self.rev

    async def cancel_goal(self) -> int:
        self.rev += 1
        self.goal = ""
        self.goal_active = False
        self.paused = False
        self._speech_held = False
        self._active_action_is_fine = False
        self._pending_notes.clear()
        self._prune_pipes()
        self.status = "Task cancelled"
        self._record("system", "Task cancelled.", interruption=True)

        async with self._env_lock:
            try:
                await self.env.preempt_action()
            except Exception:
                pass
        return self.rev

    async def on_speech_started(self) -> int:
        if self.goal_active or self._has_current_pipe():
            return await self.pause_motion(
                reason="Listening · Motion held",
                speech_hold=True,
            )
        return self.rev

    async def on_speech_aborted(self) -> int:
        if self._speech_held and self.goal:
            return await self.resume_motion(quiet_if_not_held=True)
        self._speech_held = False
        return self.rev

    async def ask_readonly(self, question: str, *, source: str = "text") -> dict[str, Any]:
        _ = source
        raw = question.strip()
        clean = raw[5:].strip() if raw.lower().startswith("/ask ") else raw
        if not clean:
            return {"ok": False, "rev": self.rev, "answer": ""}
        if self._resetting or self.latest_pkt is None:
            raise web.HTTPServiceUnavailable(text="Simulation warming up")

        if self.goal_active or self._has_current_pipe():
            await self.pause_motion(reason="Paused · Answering question")

        ask_rev = self.rev
        self._record("user", clean, rev=ask_rev)
        pkt = self.latest_pkt
        recent = self._ring.recent(self.config.video_frames_per_turn) or [pkt]
        base_messages = list(self._messages)
        side_effort = "low" if self.config.adaptive_effort else "default"
        try:
            answer, res = await query_forked_side_channel(
                messages=base_messages,
                latest_pkt=pkt,
                recent_pkts=recent,
                question=clean,
                transport=self.transport,
                profile=self.profile,
                context_policy=self.context_policy,
                active_goal=self.goal,
                sampling=self.config.sampling,
                effort=side_effort,
            )
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            if self.rev == ask_rev and not self._resetting and not self._stop_event.is_set():
                err_msg = f"Model error: {exc}"
                self.status = err_msg
                self._record("error", err_msg, rev=ask_rev)
            return {"ok": False, "rev": self.rev, "answer": "", "error": str(exc)}

        # Drop stale side-channel replies if /clear, /reset, or a new instruction arrived mid-query.
        if self.rev != ask_rev or self._resetting or self._stop_event.is_set():
            return {"ok": False, "rev": self.rev, "answer": "", "stale": True}

        self.side_channel_queries += 1
        self._record("model", answer, rev=ask_rev)
        self.status = "Paused · Say resume to continue" if self.paused else "Ready"
        return {
            "ok": True,
            "rev": self.rev,
            "answer": answer,
            "paused": self.paused,
            "goal": self.goal,
            "prompt_tokens": res.prompt_tokens,
            "cached_tokens": res.cached_tokens,
            "ttft_s": res.ttft_s,
        }

    async def instruct(self, text: str, *, source: str = "text") -> int:
        clean = text.strip()
        self._speech_held = False
        if not clean:
            await self.stop_motion()
            return self.rev
        if self._resetting:
            return self.rev

        norm_cmd = clean.lower().rstrip(".。!！?？,， ")
        if _PAUSE_CMD_RE.match(norm_cmd):
            self._record("user", clean)
            return await self.pause_motion()
        if _RESUME_CMD_RE.match(norm_cmd):
            self._record("user", clean)
            return await self.resume_motion()
        if _CANCEL_CMD_RE.match(norm_cmd):
            self._record("user", clean)
            return await self.cancel_goal()
        if _STATUS_CMD_RE.match(norm_cmd):
            self._record("user", clean)
            if self.goal:
                state_label = "Paused" if (self.paused or not self.goal_active) else "Running"
                msg = f"{state_label} · Actions completed {self.actions_dispatched} · Goal: {self.goal}"
            else:
                msg = "Idle · No active task."
            self.status = msg
            self._record("system", msg)
            return self.rev
        if _is_readonly_question(clean, has_active_goal=bool(self.goal)):
            await self.ask_readonly(clean, source=source)
            return self.rev

        was_busy = self.goal_active or self._has_current_pipe() or (
            self.latest_pkt is not None and self.latest_pkt.action_phase == "executing"
        )
        if was_busy and self.goal:
            self._record(
                "system",
                "Cancelled the remaining actions for the previous task.",
                interruption=True,
            )

        self.rev += 1
        self.goal = clean
        self.goal_active = True
        self.paused = False
        self.requests_for_goal = 0
        self.motion_requests = 0
        self.zero_hold_streak = 0
        self._active_action_is_fine = False
        self._prune_pipes()

        had_system = bool(self._messages and self._messages[0].get("role") == "system")
        self._rebuild_system_message(clean)
        if had_system:
            self._effort_ctrl.on_event("instruction_update")
        if (self.config.stable_system_prompt and had_system) or len(self._messages) > 1:
            self._pending_notes[:] = [
                n for n in self._pending_notes if not n.startswith("INSTRUCTION UPDATED")
            ]
            self._pending_notes.append(
                f"INSTRUCTION UPDATED ({source}) — stop any previous task immediately and follow ONLY: {clean}"
            )

        self._record("user", clean)
        self.status = "Instruction received"

        async with self._env_lock:
            try:
                await self.env.preempt_action()
            except Exception:
                pass

        self._plan_trigger.set()
        return self.rev

    async def stop_motion(self, *, close_voice: bool = False) -> int:
        had_goal = self.goal_active or bool(self.goal)
        self.rev += 1
        self.goal_active = False
        self.paused = False
        self._speech_held = False
        self._active_action_is_fine = False
        self._prune_pipes()
        if had_goal:
            self._record("system", "Stop requested.", interruption=True)
        self.status = "Stopped"

        if close_voice and self._voice_task is not None:
            self._voice_task.cancel()

        async with self._env_lock:
            try:
                await self.env.preempt_action()
            except Exception:
                pass
        return self.rev

    async def clear_context(self) -> int:
        self.rev += 1
        self.cleared_at = self.rev
        self.goal = ""
        self.goal_active = False
        self.paused = False
        self._speech_held = False
        self.side_channel_queries = 0
        self._active_action_is_fine = False
        self.requests_for_goal = 0
        self.motion_requests = 0
        self.actions_dispatched = 0
        self.zero_hold_streak = 0
        self.last_latency_ms = None
        self.latest_action_text = "No action yet"
        self.latest_axes = []
        self.latest_result_text = "No result yet"
        self._messages.clear()
        self._pending_notes.clear()
        self._effort_ctrl.reset()
        self.history.clear()
        self._prune_pipes()
        self.status = "Ready"

        if self._voice_task is not None:
            self._voice_task.cancel()

        async with self._env_lock:
            try:
                await self.env.preempt_action()
            except Exception:
                pass
        return self.cleared_at

    async def request_reset(self, episode_index: int | None = None) -> int:
        if self._resetting:
            return self.rev
        self._resetting = True
        if episode_index is not None:
            self._reset_target_index = max(0, min(len(self.episodes) - 1, int(episode_index)))
        else:
            self._reset_target_index = self.episode_index

        self.rev += 1
        self.goal = ""
        self.goal_active = False
        self.paused = False
        self._speech_held = False
        self._active_action_is_fine = False
        self._prune_pipes()
        self.status = "Resetting scene…"
        self._record("system", "Resetting simulation scene and robot pose.")

        if self._voice_task is not None:
            self._voice_task.cancel()
        return self.rev

    async def _open_current_episode(self) -> None:
        ep = self.episodes[self.episode_index]
        async with self._env_lock:
            pkt = await self.env.start_stream(
                ep,
                stream_hz=self.config.stream_hz,
                clock_mode=ClockMode.WALLCLOCK,
            )
        self.scene_task = pkt.instruction
        self.goal_reached = False
        self.zero_hold_streak = 0
        self._ring = FrameRingBuffer(maxlen=64)
        self._gate = AdaptiveFrameGate(
            motion_threshold=self.config.motion_threshold,
            interrupt_threshold=self.config.interrupt_threshold,
            heartbeat_s=self.config.heartbeat_s,
        )
        await self._publish_packet(pkt)
        self.status = "Ready"

    async def _publish_packet(self, pkt: VideoFramePacket) -> tuple[bool, bool, float]:
        self.latest_pkt = pkt
        self._ring.push(pkt)
        self.sim_time_s = pkt.t_sim
        self.total_steps = pkt.total_steps
        admit, should_interrupt, diff = self._gate.evaluate(pkt)
        jpeg = await asyncio.to_thread(compose_live_grid_jpeg, self.config.benchmark, pkt.frames)
        async with self._frame_cond:
            self.frame_jpeg = jpeg
            self.frame_seq += 1
            self._frame_cond.notify_all()
        return admit, should_interrupt, diff

    async def _env_stream_loop(self) -> None:
        try:
            await self._open_current_episode()
            self._record("system", f"Scene ready: {self.scene_task}")
            period = 1.0 / max(0.5, float(self.config.stream_hz))

            while not self._stop_event.is_set():
                t0 = time.monotonic()
                if self._resetting:
                    try:
                        if self._reset_target_index is not None:
                            self.episode_index = self._reset_target_index
                        self._messages.clear()
                        self._pending_notes.clear()
                        self._effort_ctrl.reset()
                        self.latest_action_text = "No action yet"
                        self.latest_axes = []
                        self.latest_result_text = "No result yet"
                        await self._open_current_episode()
                        self._record("system", f"Reset complete · Scene goal: {self.scene_task}")
                    except Exception as exc:
                        self.status = f"Reset failed: {exc}"
                        self._record("error", self.status)
                    finally:
                        self._resetting = False
                        self._reset_target_index = None
                    continue

                async with self._env_lock:
                    pkt = await self.env.tick_frame()
                admit, should_interrupt, diff = await self._publish_packet(pkt)

                newly_reached = bool(pkt.extra.get("goal_reached")) or pkt.reward > 0.0
                if newly_reached and not self.goal_reached:
                    self.goal_reached = True
                    self.latest_result_text = "Scene benchmark goal reached ✓"
                    self._record("receipt", self.latest_result_text)

                if pkt.action_phase in ("reached", "stopped"):
                    self.latest_result_text = (
                        "Motion reached target" if pkt.action_phase == "reached" else "Motion stopped (contact / limit)"
                    )
                    self._record("receipt", self.latest_result_text)

                if pkt.done:
                    if self.goal_active:
                        self.goal_active = False
                        self._prune_pipes()
                        msg = (
                            "Scene goal completed ✓ (select Reset scene for a fresh episode)"
                            if self.goal_reached
                            else "Scene reached episode step limit (select Reset scene)"
                        )
                        self.status = msg
                        self._record("system", msg)
                elif self.goal_active and self.goal:
                    if (
                        self.config.interrupt_on_scene_change
                        and should_interrupt
                        and pkt.action_phase == "idle"
                        and self._has_current_pipe()
                    ):
                        self._effort_ctrl.on_event("scene_change")
                        self.rev += 1
                        self._prune_pipes()
                        self._record("system", "Scene shifted unexpectedly — reassessing…")
                        self._plan_trigger.set()
                    elif pkt.action_phase in ("idle", "reached", "stopped", "preempted"):
                        self._active_action_is_fine = False
                        if not self._has_current_pipe():
                            if pkt.action_phase != "idle":
                                self._effort_ctrl.on_outcome(pkt.action_phase, diff)
                            self._plan_trigger.set()
                    elif (
                        pkt.action_phase == "executing"
                        and self.config.replan_during_motion
                        and admit
                        and not self._has_current_pipe()
                        and (time.monotonic() - max(self._last_plan_wall, self._last_dispatch_wall))
                        >= self.config.min_replan_interval_s
                    ):
                        if not (self.config.fine_motion_guard and self._active_action_is_fine):
                            self._effort_ctrl.on_outcome(pkt.action_phase, diff)
                            self._plan_trigger.set()

                elapsed = time.monotonic() - t0
                if elapsed < period:
                    try:
                        await asyncio.wait_for(self._stop_event.wait(), timeout=period - elapsed)
                    except asyncio.TimeoutError:
                        pass
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            self.status = f"Simulation error: {exc}"
            self._record("error", self.status)

    async def _coordinator_loop(self) -> None:
        trigger_task: asyncio.Task[bool] | None = None
        result_task: asyncio.Task[
            tuple[_LivePipe, ModelTurnResult | None, BaseException | None]
        ] | None = None
        try:
            while not self._stop_event.is_set():
                if trigger_task is None:
                    trigger_task = asyncio.create_task(self._plan_trigger.wait())
                if result_task is None:
                    result_task = asyncio.create_task(self._completed_queue.get())

                done_set, _ = await asyncio.wait(
                    {trigger_task, result_task},
                    return_when=asyncio.FIRST_COMPLETED,
                )

                if result_task in done_set:
                    pipe, model_res, exc = result_task.result()
                    result_task = None
                    if isinstance(exc, asyncio.CancelledError):
                        pass
                    elif exc is not None:
                        if pipe.rev == self.rev and pipe.req_id == self._latest_req_id:
                            self.goal_active = False
                            self.status = f"Model error: {exc}"
                            self._record("error", self.status)
                    elif (
                        model_res is not None
                        and self.goal_active
                        and not self._resetting
                        and pipe.rev == self.rev
                        and pipe.req_id == self._latest_req_id
                    ):
                        await self._commit_model_result(pipe, model_res)

                if trigger_task in done_set:
                    trigger_task = None
                    self._plan_trigger.clear()
                    if (
                        self.goal_active
                        and self.goal
                        and not self._resetting
                        and self.latest_pkt is not None
                        and not self.latest_pkt.done
                        and not self._has_current_pipe()
                    ):
                        self.status = (
                            "Thinking during motion"
                            if self.latest_pkt.action_phase == "executing"
                            else "Waiting for model…"
                        )
                        self._launch_pipe(self.latest_pkt)
        finally:
            for t in (trigger_task, result_task):
                if t is not None and not t.done():
                    t.cancel()

    async def _commit_model_result(self, pipe: _LivePipe, model_res: ModelTurnResult) -> None:
        t_ready = time.monotonic()
        parse_source = (
            model_res.text
            if model_res.text.strip()
            else model_res.reasoning_text
        )
        try:
            raw_action = JsonBlockProtocol.extract_action(
                parse_source,
                self.env.spec.action_schema,
                think_end=self.profile.think_end,
            )
        except (NoActionBlockError, InvalidActionError) as exc:
            self.goal_active = False
            self.status = f"Invalid model action: {exc}"
            self._record("error", self.status)
            return

        # Clear pending notes only once a reply commits so cancelled requests do not drop interrupts.
        self._pending_notes.clear()
        self._messages.append(pipe.user_msg)
        assistant_msg: dict[str, Any] = {"role": "assistant", "content": model_res.text}
        if model_res.reasoning_text:
            assistant_msg["reasoning_content"] = model_res.reasoning_text
        self._messages.append(assistant_msg)

        exec_action = copy.deepcopy(raw_action)
        compensated = False
        if self.config.motion_compensation and self.latest_pkt is not None:
            exec_action, compensated = compensate_action_delta(
                raw_action, pipe.pkt_snap.state, self.latest_pkt.state
            )
        exec_action, clamped = _clamp_action_step(exec_action, max_step_cm=self.config.max_step_cm)

        if compensated:
            self._record("system", "Adjusted remaining motion to current robot pose.")

        if _is_zero_action(exec_action):
            self.zero_hold_streak += 1
            summary, cards = _format_action_summary(self.config.benchmark, exec_action)
            self.latest_action_text = summary
            self.latest_axes = cards
            self._record("model", summary)
            if self.zero_hold_streak >= 2:
                self.goal_active = False
                self.status = "Holding position · Ready for next instruction"
                self.latest_result_text = "Holding steady"
                self._record("receipt", "Robot holding position — waiting for your next instruction.")
            else:
                self.status = "Verifying hold…"
            return

        self.zero_hold_streak = 0
        self._active_action_is_fine = is_fine_action(
            exec_action,
            fine_distance_cm=self.config.fine_distance_cm,
            fine_angle_rad=self.config.fine_angle_rad,
        )
        self._effort_ctrl.on_action(is_fine=self._active_action_is_fine)

        t_disp0 = time.monotonic()
        async with self._env_lock:
            if pipe.rev != self.rev or not self.goal_active:
                return
            await self.env.submit_action(exec_action, preempt=True)
        t_disp1 = time.monotonic()

        self._last_dispatch_wall = t_disp1
        self.actions_dispatched += 1
        self.last_latency_ms = {
            "request": round(1000.0 * (t_ready - pipe.t_wall_start), 1),
            "dispatch": round(1000.0 * (t_disp1 - t_disp0), 1),
        }
        summary, cards = _format_action_summary(self.config.benchmark, exec_action)
        if clamped:
            summary += " [clamped]"
        self.latest_action_text = summary
        self.latest_axes = cards
        self.status = summary
        self._record("model", summary)


    def _check_host_and_origin(self, request: web.Request, *, require_origin: bool) -> None:
        if self.config.host in ("127.0.0.1", "localhost"):
            if not re.fullmatch(r"(?:localhost|127\.0\.0\.1)(?::[0-9]{1,5})?", request.host):
                raise web.HTTPForbidden(text="Loopback Host header required")
        if require_origin:
            origin = request.headers.get("Origin", "")
            allowed = {f"http://{request.host}", f"https://{request.host}"}
            if origin not in allowed:
                raise web.HTTPForbidden(text="Matching Origin header required")

    def state_snapshot(self) -> dict[str, Any]:
        ep_summaries = [
            {
                "index": idx,
                "label": f"#{idx} · {ep.data_source} · {json.dumps(ep.env_args, ensure_ascii=False)}",
            }
            for idx, ep in enumerate(self.episodes[:60])
        ]
        thinking_during_motion = bool(
            self.latest_pkt is not None
            and self.latest_pkt.action_phase == "executing"
            and self._has_current_pipe()
        )
        mode = "offline" if self._stop_event.is_set() else (
            "working" if (self.goal_active or self._resetting) else "ready"
        )
        return {
            "worker_id": self.worker_id,
            "benchmark": self.config.benchmark,
            "embodiment": "dual_x5" if self.config.benchmark == "robodojo" else "libero_franka",
            "decision_model": self.config.decision_model_label,
            "realtime_voice": self.realtime_voice_available,
            "cleared_at": self.cleared_at,
            "resetting": self._resetting,
            "status": "Thinking during motion" if thinking_during_motion else self.status,
            "mode": mode,
            "goal": self.goal,
            "goal_active": self.goal_active,
            "paused": self.paused,
            "side_channel_queries": self.side_channel_queries,
            "scene_task": self.scene_task,
            "goal_reached": self.goal_reached,
            "episode_index": self.episode_index,
            "episodes": ep_summaries,
            "actions": self.actions_dispatched,
            "frame_seq": self.frame_seq,
            "sample_hz": self.config.stream_hz,
            "sim_time_s": round(self.sim_time_s, 2),
            "total_steps": self.total_steps,
            "latency_ms": self.last_latency_ms,
            "motion_requests": self.motion_requests,
            "thinking_during_motion": thinking_during_motion,
            "latest_action": self.latest_action_text,
            "latest_axes": self.latest_axes,
            "latest_result": self.latest_result_text,
            "history": list(self.history),
        }

    async def handle_http(self, request: web.Request) -> web.StreamResponse:
        headers = {"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"}
        path = request.path

        if request.method == "GET" and path in {"/", "/i18n.js", "/voice.js", "/pcm.js"}:
            self._check_host_and_origin(request, require_origin=False)
            fname = "index.html" if path == "/" else path.lstrip("/")
            return web.FileResponse(_WEB_DIR / fname, headers=headers)

        if request.method == "GET" and path == "/state":
            self._check_host_and_origin(request, require_origin=False)
            return web.json_response(self.state_snapshot(), headers=headers)

        if request.method == "GET" and path == "/eye":
            self._check_host_and_origin(request, require_origin=False)
            if self.frame_jpeg is None:
                raise web.HTTPServiceUnavailable(text="Simulation warming up")
            return web.Response(body=self.frame_jpeg, content_type="image/jpeg", headers=headers)

        if request.method == "GET" and path == "/frames":
            self._check_host_and_origin(request, require_origin=True)
            ws = web.WebSocketResponse(max_msg_size=64, compress=False)
            await ws.prepare(request)
            seen_seq = -1
            try:
                while not ws.closed and not self._stop_event.is_set():
                    async with self._frame_cond:
                        while (
                            self.frame_jpeg is None or self.frame_seq == seen_seq
                        ) and not self._stop_event.is_set():
                            try:
                                await asyncio.wait_for(self._frame_cond.wait(), timeout=1.0)
                            except asyncio.TimeoutError:
                                break
                        jpeg = self.frame_jpeg
                        cur_seq = self.frame_seq
                    if jpeg is None or cur_seq == seen_seq:
                        continue
                    seen_seq = cur_seq
                    await ws.send_bytes(jpeg)
                    ack = await ws.receive(timeout=12.0)
                    if ack.type != WSMsgType.TEXT or ack.data != "next":
                        break
            except (ConnectionError, asyncio.TimeoutError, asyncio.CancelledError):
                pass
            finally:
                await ws.close()
            return ws

        if request.method == "GET" and path == "/voice":
            self._check_host_and_origin(request, require_origin=True)
            if not self.realtime_voice_available:
                raise web.HTTPConflict(text="Server Realtime voice not configured; using browser speech recognition.")
            if self._voice_ws is not None:
                raise web.HTTPConflict(text="Microphone stream already active in another tab.")
            ws = web.WebSocketResponse(max_msg_size=8192, heartbeat=15.0)
            self._voice_ws = ws
            self._voice_task = asyncio.current_task()
            try:
                await ws.prepare(request)
                assert self.config.realtime_base_url and self.config.realtime_api_key
                session = RealtimeVoiceSession(
                    self,
                    ws,
                    base_url=self.config.realtime_base_url,
                    api_key=self.config.realtime_api_key,
                    voice_model=self.config.voice_model,
                    transcription_model=self.config.transcription_model,
                    silence_ms=self.config.voice_silence_ms,
                )
                await session.run()
            finally:
                self._voice_ws = None
                self._voice_task = None
                await ws.close()
            return ws

        self._check_host_and_origin(request, require_origin=True)
        if self._resetting and path != "/state":
            raise web.HTTPConflict(text="Scene reset in progress. Try again shortly.")

        if path == "/instruction":
            try:
                body = await request.json()
                text = body.get("text", "")
                source = str(body.get("source", "text"))
                if not isinstance(text, str):
                    raise ValueError
            except Exception as exc:
                raise web.HTTPBadRequest(text="Invalid JSON instruction payload") from exc
            rev = await self.instruct(text, source=source)
            return web.json_response({"ok": True, "rev": rev}, headers=headers)

        if path == "/ask":
            try:
                body = await request.json()
                text = body.get("text", "")
                source = str(body.get("source", "text"))
                if not isinstance(text, str):
                    raise ValueError
            except Exception as exc:
                raise web.HTTPBadRequest(text="Invalid JSON ask payload") from exc
            result = await self.ask_readonly(text, source=source)
            return web.json_response(result, headers=headers)

        if path == "/speech":
            try:
                body = await request.json()
                hold = bool(body.get("hold", True))
            except Exception as exc:
                raise web.HTTPBadRequest(text="Invalid JSON speech payload") from exc
            rev = await (self.on_speech_started() if hold else self.on_speech_aborted())
            return web.json_response({"ok": True, "rev": rev, "paused": self.paused}, headers=headers)

        if path == "/stop":
            rev = await self.stop_motion(close_voice=True)
            return web.json_response({"ok": True, "rev": rev}, headers=headers)

        if path == "/clear":
            cleared = await self.clear_context()
            return web.json_response({"ok": True, "cleared_at": cleared}, headers=headers)

        if path == "/reset":
            ep_idx: int | None = None
            if request.can_read_body:
                try:
                    raw = await request.read()
                    if raw.strip():
                        ep_idx = int(json.loads(raw).get("episode_index"))
                except Exception:
                    ep_idx = None
            rev = await self.request_reset(episode_index=ep_idx)
            return web.json_response({"ok": True, "rev": rev}, headers=headers)

        raise web.HTTPNotFound()

    async def start(self) -> None:
        self._stop_event.clear()
        app = web.Application()
        for route in ("/", "/i18n.js", "/voice.js", "/pcm.js", "/state", "/eye", "/frames", "/voice"):
            app.router.add_get(route, self.handle_http)
        for route in ("/instruction", "/ask", "/speech", "/stop", "/clear", "/reset"):
            app.router.add_post(route, self.handle_http)

        self._runner = web.AppRunner(app, access_log=None, shutdown_timeout=3.0)
        await self._runner.setup()
        site = web.TCPSite(self._runner, self.config.host, self.config.port)
        await site.start()
        addrs = self._runner.addresses
        if addrs:
            self._bound_port = int(addrs[0][1])

        self._stream_task = asyncio.create_task(self._env_stream_loop())
        self._coord_task = asyncio.create_task(self._coordinator_loop())

    async def close(self) -> None:
        self._stop_event.set()
        self._plan_trigger.set()
        async with self._frame_cond:
            self._frame_cond.notify_all()

        self._prune_pipes()
        if self._voice_ws is not None and not self._voice_ws.closed:
            await self._voice_ws.close()
        for task in (self._stream_task, self._coord_task):
            if task is not None:
                task.cancel()
        for task in (self._stream_task, self._coord_task):
            if task is not None:
                await asyncio.gather(task, return_exceptions=True)

        if self._runner is not None:
            await self._runner.cleanup()
            self._runner = None

        shutdown = getattr(self.env, "shutdown", None)
        if callable(shutdown):
            await shutdown()
        else:
            await self.env.close()
