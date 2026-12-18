from __future__ import annotations

import copy
import math
import time
from typing import Any

from benchmarks.core.env import EnvSessionError
from benchmarks.core.schema import (
    ActionStatus,
    CameraFrame,
    ClockMode,
    EnvEvent,
    EnvSpec,
    EpisodeSpec,
    Observation,
)
from benchmarks.core.streaming import StreamingBenchmarkEnv, VideoFramePacket
from benchmarks.envs.robodojo.env import (
    ROBODOJO_ZERO_ACTION,
    RoboDojoBenchmarkEnv,
)


def _split_robodojo_action(
    action: dict[str, dict[str, float]],
    *,
    max_cm_per_chunk: float = 4.0,
    max_rad_per_chunk: float = 0.35,
) -> list[dict[str, dict[str, float]]]:
    max_ratio = 1.0
    for arm in ("left_arm", "right_arm"):
        vals = action.get(arm, {})
        trans = math.sqrt(vals.get("x", 0.0) ** 2 + vals.get("y", 0.0) ** 2 + vals.get("z", 0.0) ** 2)
        rot = max(abs(vals.get("roll", 0.0)), abs(vals.get("pitch", 0.0)), abs(vals.get("yaw", 0.0)))
        max_ratio = max(max_ratio, trans / max_cm_per_chunk, rot / max_rad_per_chunk)

    n_chunks = max(1, min(8, int(math.ceil(max_ratio))))
    if n_chunks == 1:
        return [copy.deepcopy(action)]

    chunks: list[dict[str, dict[str, float]]] = []
    for i in range(n_chunks):
        sub: dict[str, dict[str, float]] = {}
        for arm in ("left_arm", "right_arm"):
            sub[arm] = {q: round(float(action[arm][q]) / n_chunks, 3) for q in action[arm]}
        for grip in ("left_gripper", "right_gripper"):
            sub[grip] = {
                "width": float(action[grip]["width"]) if i == n_chunks - 1 else 0.0
            }
        chunks.append(sub)
    return chunks


class StreamingRoboDojoEnv(StreamingBenchmarkEnv):
    def __init__(
        self,
        inner: RoboDojoBenchmarkEnv | None = None,
        *,
        max_cm_per_chunk: float = 4.0,
        max_rad_per_chunk: float = 0.35,
        step_physx_when_idle: bool = False,
        **inner_kwargs: Any,
    ) -> None:
        self._inner = inner or RoboDojoBenchmarkEnv(**inner_kwargs)
        self._max_cm_per_chunk = max_cm_per_chunk
        self._max_rad_per_chunk = max_rad_per_chunk
        self._step_physx_when_idle = step_physx_when_idle

        self._queue: list[dict[str, dict[str, float]]] = []
        self._action_id: str | None = None
        self._action_counter = 0
        self._seq = 0
        self._total_steps = 0
        self._idle_time_s = 0.0
        self._wall_open = 0.0
        self._last_obs: Observation | None = None
        self._last_frames: list[CameraFrame] = []
        self._clock_mode = ClockMode.WALLCLOCK
        self._stream_hz = 2.0

    @property
    def spec(self) -> EnvSpec:
        return self._inner.spec

    async def start_stream(
        self,
        episode: EpisodeSpec,
        *,
        stream_hz: float = 2.0,
        clock_mode: ClockMode = ClockMode.WALLCLOCK,
    ) -> VideoFramePacket:
        self._clock_mode = clock_mode
        self._stream_hz = max(0.5, float(stream_hz))
        self._queue = []
        self._action_id = None
        self._seq = 0
        self._total_steps = 0
        self._idle_time_s = 0.0
        self._last_frames = []
        self._wall_open = time.monotonic()

        obs = await self._inner.open(episode, clock_mode=clock_mode)
        self._last_obs = obs
        return self._obs_to_packet(obs, phase="idle", executed_delta=0)

    async def submit_action(
        self,
        action: dict[str, dict[str, float]],
        *,
        action_id: str | None = None,
        preempt: bool = True,
    ) -> ActionStatus:
        if self._last_obs is None:
            raise EnvSessionError("submit_action called before start_stream/open")
        had_pending = bool(self._queue)
        self._action_counter += 1
        self._action_id = action_id or f"rd-{self._action_counter}"
        sub_chunks = _split_robodojo_action(
            action,
            max_cm_per_chunk=self._max_cm_per_chunk,
            max_rad_per_chunk=self._max_rad_per_chunk,
        )
        if preempt:
            self._queue = sub_chunks
        else:
            self._queue.extend(sub_chunks)
        return ActionStatus(
            action_id=self._action_id,
            status="preempted" if (preempt and had_pending) else "started",
            t_sim=self._last_obs.t_sim + self._idle_time_s,
        )

    async def preempt_action(self) -> ActionStatus:
        had = bool(self._queue)
        aid = self._action_id or ""
        self._queue.clear()
        self._action_id = None
        return ActionStatus(
            action_id=aid,
            status="preempted" if had else "completed",
            t_sim=self._last_obs.t_sim + self._idle_time_s if self._last_obs else 0.0,
        )

    async def tick_frame(self) -> VideoFramePacket:
        if self._last_obs is None:
            raise EnvSessionError("tick_frame called before start_stream/open")

        if self._last_obs.done:
            return self._obs_to_packet(self._last_obs, phase="done", executed_delta=0)

        if self._queue:
            sub_act = self._queue.pop(0)
            obs = await self._inner.step(sub_act)
            self._last_obs = obs
            self._total_steps += obs.executed_steps
            if obs.done:
                self._queue.clear()
                phase = "done"
            elif not self._queue:
                phase = obs.outcome or "reached"
            else:
                phase = "executing"
            return self._obs_to_packet(obs, phase=phase, executed_delta=obs.executed_steps)

        if self._step_physx_when_idle and self._clock_mode != ClockMode.PAUSED:
            obs = await self._inner.step(ROBODOJO_ZERO_ACTION)
            self._last_obs = obs
            self._total_steps += obs.executed_steps
            return self._obs_to_packet(
                obs,
                phase="done" if obs.done else "idle",
                executed_delta=obs.executed_steps,
            )

        # The inner clock only advances on physics steps. Keep idle time
        # separate so the next observation cannot overwrite it.
        self._idle_time_s += 1.0 / self._stream_hz
        self._last_obs.t_wall = time.monotonic() - self._wall_open
        return self._obs_to_packet(self._last_obs, phase="idle", executed_delta=0)

    async def inject_event(self, event: EnvEvent) -> None:
        await self._inner.inject_event(event)
        if event.kind in ("pause", "stop", "instruction_update"):
            await self.preempt_action()

    async def open(self, episode: EpisodeSpec, *, clock_mode: ClockMode = ClockMode.PAUSED) -> Observation:
        return await self._inner.open(episode, clock_mode=clock_mode)

    async def step(self, action: dict[str, dict[str, float]]) -> Observation:
        return await self._inner.step(action)

    async def cancel(self) -> ActionStatus | None:
        return await self.preempt_action()

    async def close(self) -> None:
        self._queue.clear()
        self._last_obs = None
        self._last_frames = []
        await self._inner.close()

    def _obs_to_packet(
        self,
        obs: Observation,
        *,
        phase: str,
        executed_delta: int,
    ) -> VideoFramePacket:
        self._seq += 1
        if obs.frames:
            self._last_frames = list(obs.frames)
        frames = list(obs.frames) if obs.frames else list(self._last_frames)
        return VideoFramePacket(
            seq=self._seq,
            t_sim=obs.t_sim + self._idle_time_s,
            t_wall=time.monotonic() - self._wall_open,
            frames=frames,
            state=obs.state,
            instruction=obs.instruction,
            action_id=self._action_id,
            action_phase=phase,
            done=obs.done,
            reward=float(sum(obs.rewards)) if obs.rewards else 0.0,
            executed_steps_delta=executed_delta,
            total_steps=self._total_steps,
            env_end_reason=obs.env_end_reason,
        )
