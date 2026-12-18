from __future__ import annotations

import asyncio
import json
import unittest
from io import BytesIO
from typing import Any, Callable

import aiohttp
from PIL import Image

from benchmarks.core.model import ModelProfile, ModelTransport, ModelTurnResult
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
from benchmarks.envs.libero.env import LIBERO_SPEC
from benchmarks.live.server import LiveConsoleConfig, LiveConsoleServer
from benchmarks.live.views import compose_live_grid_jpeg
from benchmarks.live.voice import build_realtime_session_update
from benchmarks.runners.cli import build_parser


class _FakeLiveStreamingEnv(StreamingBenchmarkEnv):
    def __init__(self) -> None:
        self._seq = 0
        self._x = 0.0
        self._target_dx = 0.0
        self._rem_ticks = 0
        self._instruction = ""
        self.preempt_calls = 0
        self.submitted_actions: list[dict[str, dict[str, float]]] = []
        self.opened_episodes: list[EpisodeSpec] = []

    @property
    def spec(self) -> EnvSpec:
        return LIBERO_SPEC

    def _make_pkt(self, phase: str) -> VideoFramePacket:
        self._seq += 1
        c1 = int((abs(self._x) * 13 + self._seq * 19) % 255)
        im_ws = Image.new("RGB", (64, 64), color=(c1, 40, 90))
        im_wr = Image.new("RGB", (64, 64), color=(30, c1, 140))
        return VideoFramePacket(
            seq=self._seq,
            t_sim=self._seq * 0.1,
            t_wall=self._seq * 0.1,
            frames=[
                CameraFrame(name="agentview", image=im_ws, width=64, height=64),
                CameraFrame(name="wrist", image=im_wr, width=64, height=64),
            ],
            state={
                "arm": {"x": round(self._x, 3), "y": 0.0, "z": 15.0, "roll": 0.0, "pitch": 0.0, "yaw": 0.0},
                "gripper": {"width": 4.0},
            },
            instruction=self._instruction,
            action_phase=phase,
            done=False,
            total_steps=self._seq,
        )

    async def start_stream(
        self,
        episode: EpisodeSpec,
        *,
        stream_hz: float = 5.0,
        clock_mode: ClockMode = ClockMode.WALLCLOCK,
    ) -> VideoFramePacket:
        _ = (stream_hz, clock_mode)
        self.opened_episodes.append(episode)
        self._x = 0.0
        self._target_dx = 0.0
        self._rem_ticks = 0
        self._instruction = f"task-{episode.env_args.get('task_id', 0)}"
        return self._make_pkt("idle")

    async def submit_action(
        self,
        action: dict[str, Any],
        *,
        action_id: str | None = None,
        preempt: bool = True,
    ) -> ActionStatus:
        _ = (action_id, preempt)
        self.submitted_actions.append(action)
        self._target_dx = float(action["arm"]["x"])
        self._rem_ticks = 4
        return ActionStatus(action_id="a1", status="started", t_sim=self._seq * 0.1)

    async def preempt_action(self) -> ActionStatus:
        self.preempt_calls += 1
        self._rem_ticks = 0
        return ActionStatus(action_id="a1", status="preempted", t_sim=self._seq * 0.1)

    async def tick_frame(self) -> VideoFramePacket:
        if self._rem_ticks > 0:
            self._x += self._target_dx / 4.0
            self._rem_ticks -= 1
            phase = "reached" if self._rem_ticks == 0 else "executing"
            return self._make_pkt(phase)
        return self._make_pkt("idle")

    async def open(self, episode: EpisodeSpec, *, clock_mode: ClockMode = ClockMode.PAUSED) -> Observation:
        pkt = await self.start_stream(episode, clock_mode=clock_mode)
        return Observation(t_sim=0.0, t_wall=0.0, state=pkt.state, frames=pkt.frames, instruction=pkt.instruction, done=False)

    async def step(self, action: dict[str, Any]) -> Observation:
        await self.submit_action(action)
        pkt = await self.tick_frame()
        return Observation(t_sim=pkt.t_sim, t_wall=pkt.t_wall, state=pkt.state, frames=pkt.frames, instruction=pkt.instruction, done=False)

    async def close(self) -> None:
        self._rem_ticks = 0


class _ScriptedLiveTransport(ModelTransport):
    def __init__(self) -> None:
        self.calls = 0

    @property
    def model_name(self) -> str:
        return "scripted-live-model"

    async def generate(
        self,
        messages: list[dict[str, Any]],
        *,
        profile: ModelProfile,
        sampling: dict[str, Any] | None = None,
        effort: str | None = None,
        on_transport: Callable[[str], None] | None = None,
        early_stop_predicate: Callable[[str], bool] | None = None,
    ) -> ModelTurnResult:
        _ = (profile, sampling, effort)
        self.calls += 1
        idx = self.calls
        if on_transport is not None:
            on_transport("uploaded")
        sys_txt = str(messages[0].get("content", ""))
        if "hover over basket" in sys_txt.lower():
            if idx >= 3:
                payload = '{"arm": {"x": 0.0, "y": 0.0, "z": 0.0, "roll": 0, "pitch": 0, "yaw": 0}, "gripper": {"width": 0}}'
            else:
                payload = '{"arm": {"x": -6.0, "y": 4.0, "z": 0.0, "roll": 0, "pitch": 0, "yaw": 0}, "gripper": {"width": 0}}'
        else:
            await asyncio.sleep(0.06)
            payload = '{"arm": {"x": 10.0, "y": 0.0, "z": 0.0, "roll": 0, "pitch": 0, "yaw": 0}, "gripper": {"width": 0}}'
        text = f"```json\n{payload}\n```"
        if early_stop_predicate is not None:
            assert early_stop_predicate(text)
        if on_transport is not None:
            on_transport("released")
        return ModelTurnResult(text=text, finish_reason="stop", wall_time_s=0.02)


class LiveConsoleTests(unittest.TestCase):
    def test_compose_live_grid_jpeg_libero_and_robodojo(self) -> None:
        lib_frames = [
            CameraFrame(name="agentview", image=Image.new("RGB", (128, 128), (80, 90, 100)), width=128, height=128),
            CameraFrame(name="wrist", image=Image.new("RGB", (128, 128), (120, 60, 40)), width=128, height=128),
        ]
        lib_jpeg = compose_live_grid_jpeg("libero", lib_frames)
        with Image.open(BytesIO(lib_jpeg)) as im:
            self.assertEqual(im.size, (256, 128))

        rd_frames = [
            CameraFrame(name="head", image=Image.new("RGB", (160, 120), (40, 80, 120)), width=160, height=120),
            CameraFrame(name="left_wrist", image=Image.new("RGB", (160, 120), (90, 90, 30)), width=160, height=120),
            CameraFrame(name="right_wrist", image=Image.new("RGB", (160, 120), (30, 110, 90)), width=160, height=120),
        ]
        rd_jpeg = compose_live_grid_jpeg("robodojo", rd_frames)
        with Image.open(BytesIO(rd_jpeg)) as im:
            self.assertEqual(im.size, (320, 240))

    def test_cli_live_parser_and_realtime_session_payload(self) -> None:
        parser = build_parser()
        args = parser.parse_args(
            ["live", "--benchmark", "libero", "--port", "0", "--mock", "--reasoning-effort", "low"]
        )
        self.assertEqual(args.command, "live")
        self.assertEqual(args.benchmark, "libero")
        self.assertTrue(args.mock)

        upd = build_realtime_session_update(transcription_model="gpt-4o-mini-transcribe", silence_ms=400)
        self.assertEqual(upd["type"], "session.update")
        self.assertFalse(upd["session"]["audio"]["input"]["turn_detection"]["create_response"])

    def test_live_console_http_ws_interrupt_stop_clear_and_reset(self) -> None:
        async def _scenario() -> None:
            env = _FakeLiveStreamingEnv()
            transport = _ScriptedLiveTransport()
            episodes = [
                EpisodeSpec(
                    benchmark="libero",
                    data_source="libero_object",
                    env_class=LIBERO_SPEC.env_class,
                    env_args={"suite": "libero_object", "task_id": 0, "trial_id": 0},
                ),
                EpisodeSpec(
                    benchmark="libero",
                    data_source="libero_object",
                    env_class=LIBERO_SPEC.env_class,
                    env_args={"suite": "libero_object", "task_id": 1, "trial_id": 0},
                ),
            ]
            server = LiveConsoleServer(
                env=env,
                episodes=episodes,
                transport=transport,
                profile="gpt6_terra",
                config=LiveConsoleConfig(
                    benchmark="libero",
                    host="127.0.0.1",
                    port=0,
                    stream_hz=15.0,
                    min_replan_interval_s=0.1,
                    decision_model_label="gpt-6.1-terra",
                ),
            )
            await server.start()
            base = f"http://127.0.0.1:{server.port}"
            headers = {"Origin": base, "Content-Type": "application/json"}
            try:
                async with aiohttp.ClientSession() as client:
                    for asset in ("/", "/i18n.js", "/voice.js", "/pcm.js"):
                        async with client.get(base + asset) as r:
                            self.assertEqual(r.status, 200)

                    for _ in range(30):
                        async with client.get(base + "/state") as r:
                            st = await r.json()
                            if st["frame_seq"] >= 1:
                                break
                        await asyncio.sleep(0.03)
                    self.assertGreaterEqual(st["frame_seq"], 1)
                    self.assertEqual(st["scene_task"], "task-0")

                    async with client.post(
                        base + "/instruction",
                        headers={"Origin": "http://evil.example", "Content-Type": "application/json"},
                        data=json.dumps({"text": "hi"}),
                    ) as r_bad:
                        self.assertEqual(r_bad.status, 403)

                    async with client.ws_connect(base + "/frames", origin=base) as ws:
                        msg1 = await ws.receive(timeout=3.0)
                        self.assertEqual(msg1.type, aiohttp.WSMsgType.BINARY)
                        await ws.send_str("next")
                        msg2 = await ws.receive(timeout=3.0)
                        self.assertEqual(msg2.type, aiohttp.WSMsgType.BINARY)

                    async with client.post(
                        base + "/instruction",
                        headers=headers,
                        data=json.dumps({"text": "Pick up the orange juice"}),
                    ) as r1:
                        self.assertEqual(r1.status, 200)

                    await asyncio.sleep(0.12)
                    async with client.post(
                        base + "/instruction",
                        headers=headers,
                        data=json.dumps({"text": "Hover over basket instead", "source": "voice"}),
                    ) as r2:
                        self.assertEqual(r2.status, 200)

                    await asyncio.sleep(0.35)
                    async with client.get(base + "/state") as r_st:
                        st2 = await r_st.json()
                    self.assertEqual(st2["goal"], "Hover over basket instead")
                    self.assertTrue(any(ev.get("interruption") for ev in st2["history"]))
                    self.assertGreaterEqual(len(env.submitted_actions), 1)

                    async with client.post(base + "/stop", headers=headers, data="{}") as r_stop:
                        self.assertEqual(r_stop.status, 200)

                    async with client.post(
                        base + "/reset",
                        headers=headers,
                        data=json.dumps({"episode_index": 1}),
                    ) as r_rst:
                        self.assertEqual(r_rst.status, 200)

                    for _ in range(30):
                        async with client.get(base + "/state") as r_st3:
                            st3 = await r_st3.json()
                            if not st3["resetting"] and st3["episode_index"] == 1:
                                break
                        await asyncio.sleep(0.03)
                    self.assertEqual(st3["episode_index"], 1)
                    self.assertEqual(st3["scene_task"], "task-1")

                    async with client.post(base + "/clear", headers=headers, data="{}") as r_clr:
                        self.assertEqual(r_clr.status, 200)
                        clr_body = await r_clr.json()
                        self.assertGreater(clr_body["cleared_at"], 0)
            finally:
                await server.close()

        asyncio.run(_scenario())

    def test_live_console_stable_system_prompt_preserves_prefix(self) -> None:
        async def _scenario() -> None:
            env = _FakeLiveStreamingEnv()
            seen_sys: list[str] = []
            seen_users: list[str] = []

            class _RecordingTransport(ModelTransport):
                @property
                def model_name(self) -> str:
                    return "recording-model"

                async def generate(
                    self,
                    messages: list[dict[str, Any]],
                    *,
                    profile: ModelProfile,
                    sampling: dict[str, Any] | None = None,
                    effort: str | None = None,
                    on_transport: Callable[[str], None] | None = None,
                    early_stop_predicate: Callable[[str], bool] | None = None,
                ) -> ModelTurnResult:
                    _ = (profile, sampling, effort, early_stop_predicate)
                    if on_transport is not None:
                        on_transport("uploaded")
                    seen_sys.append(str(messages[0]["content"]))
                    seen_users.append(
                        "\n".join(m["content"][0]["text"] for m in messages if m["role"] == "user")
                    )
                    payload = '{"arm": {"x": 4.0, "y": 0.0, "z": 0.0, "roll": 0, "pitch": 0, "yaw": 0}, "gripper": {"width": 0}}'
                    if on_transport is not None:
                        on_transport("released")
                    return ModelTurnResult(text=f"```json\n{payload}\n```", finish_reason="stop", wall_time_s=0.01)

            episodes = [
                EpisodeSpec(
                    benchmark="libero",
                    data_source="libero_object",
                    env_class=LIBERO_SPEC.env_class,
                    env_args={"suite": "libero_object", "task_id": 0, "trial_id": 0},
                ),
            ]
            server = LiveConsoleServer(
                env=env,
                episodes=episodes,
                transport=_RecordingTransport(),
                profile="gpt6_terra",
                config=LiveConsoleConfig(
                    benchmark="libero",
                    host="127.0.0.1",
                    port=0,
                    stream_hz=15.0,
                    min_replan_interval_s=0.1,
                    stable_system_prompt=True,
                ),
            )
            await server.start()
            base = f"http://127.0.0.1:{server.port}"
            headers = {"Origin": base, "Content-Type": "application/json"}
            try:
                async with aiohttp.ClientSession() as client:
                    for _ in range(30):
                        async with client.get(base + "/state") as r:
                            if (await r.json())["frame_seq"] >= 1:
                                break
                        await asyncio.sleep(0.02)

                    await client.post(base + "/instruction", headers=headers, data=json.dumps({"text": "Pick up bowl"}))
                    await asyncio.sleep(0.15)
                    await client.post(
                        base + "/instruction",
                        headers=headers,
                        data=json.dumps({"text": "Move to basket instead", "source": "voice"}),
                    )
                    await asyncio.sleep(0.2)
            finally:
                await server.close()

            self.assertGreaterEqual(len(seen_sys), 2)
            self.assertEqual(len(set(seen_sys)), 1)
            self.assertIn("Move to basket instead", seen_users[-1])

        asyncio.run(_scenario())


if __name__ == "__main__":
    unittest.main()
