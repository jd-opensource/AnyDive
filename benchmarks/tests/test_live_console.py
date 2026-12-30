from __future__ import annotations

import asyncio
import json
import unittest
from io import BytesIO
from typing import Any, Callable

import aiohttp
from PIL import Image

from benchmarks.core.model import MockPolicyTransport, ModelProfile, ModelTransport, ModelTurnResult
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

    def test_live_console_config_positional_compatibility_and_cli_flag(self) -> None:
        cfg = LiveConsoleConfig("libero", "127.0.0.1", 8772, 2.5, 2, 5)
        self.assertEqual((cfg.benchmark, cfg.port, cfg.image_turns), ("libero", 8772, 5))
        self.assertFalse(cfg.adaptive_effort)
        args = build_parser().parse_args(["live", "--benchmark", "libero", "--adaptive-effort", "--mock"])
        self.assertTrue(args.adaptive_effort)

    def test_live_console_adaptive_effort_across_fine_coarse_interrupt_and_clear(self) -> None:
        async def _scenario() -> None:
            env = _FakeLiveStreamingEnv()
            efforts: list[str | None] = []
            # Turn 0: fine gripper move (escalates next turn to medium).
            # Turn 1: coarse +8cm move (relaxes subsequent turn back to low).
            # Turn 2+: coarse +6cm move.
            scripted = [
                '{"arm": {"x": 0.5, "y": 0.0, "z": 0.0, "roll": 0.0, "pitch": 0.0, "yaw": 0.0}, "gripper": {"width": -2.0}}',
                '{"arm": {"x": 8.0, "y": 0.0, "z": 0.0, "roll": 0.0, "pitch": 0.0, "yaw": 0.0}, "gripper": {"width": 0.0}}',
                '{"arm": {"x": 6.0, "y": 0.0, "z": 0.0, "roll": 0.0, "pitch": 0.0, "yaw": 0.0}, "gripper": {"width": 0.0}}',
            ]

            class _EffortTransport(ModelTransport):
                @property
                def model_name(self) -> str:
                    return "effort-model"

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
                    _ = (messages, profile, sampling, early_stop_predicate)
                    if on_transport is not None:
                        on_transport("uploaded")
                    idx = len(efforts)
                    efforts.append(effort)
                    payload = scripted[idx] if idx < len(scripted) else scripted[-1]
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
                transport=_EffortTransport(),
                profile="qwen3_vl",
                config=LiveConsoleConfig(
                    benchmark="libero",
                    host="127.0.0.1",
                    port=0,
                    stream_hz=20.0,
                    replan_during_motion=False,
                    adaptive_effort=True,
                    initial_effort="low",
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

                    await client.post(base + "/instruction", headers=headers, data=json.dumps({"text": "Grasp bowl"}))
                    for _ in range(60):
                        if len(efforts) >= 3:
                            break
                        await asyncio.sleep(0.03)

                    await client.post(base + "/instruction", headers=headers, data=json.dumps({"text": "Switch to plate"}))
                    before_clear_count = len(efforts)
                    for _ in range(40):
                        if len(efforts) > before_clear_count:
                            break
                        await asyncio.sleep(0.03)

                    await client.post(base + "/clear", headers=headers, data=b"{}")
            finally:
                await server.close()

            # Turn 0 starts at initial low; Turn 1 runs at medium after fine grasp; Turn 2 relaxes back to low.
            self.assertGreaterEqual(len(efforts), 4)
            self.assertEqual(efforts[0], "low")
            self.assertEqual(efforts[1], "medium")
            self.assertEqual(efforts[2], "low")
            # Mid-task instruction update escalates back to medium, and /clear resets controller to low.
            self.assertEqual(efforts[before_clear_count], "medium")
            self.assertEqual(server._effort_ctrl.current, "low")

        asyncio.run(_scenario())

    def test_live_console_duplex_pause_resume_forked_qa_and_speech_hold(self) -> None:
        from benchmarks.live.server import _is_readonly_question
        from benchmarks.live.voice import RealtimeVoiceSession

        self.assertFalse(_is_readonly_question("桌面上的黑碗放到白盘子里"))
        self.assertFalse(_is_readonly_question("桌子左边的杯子拿起来"))
        self.assertFalse(_is_readonly_question("拉开抽屉看看里面有什么"))
        self.assertFalse(_is_readonly_question("桌面上有哪些东西？", has_active_goal=False))
        self.assertTrue(_is_readonly_question("/ask 桌面上有哪些东西？", has_active_goal=False))
        self.assertTrue(_is_readonly_question("桌面上有哪些东西？", has_active_goal=True))
        self.assertTrue(_is_readonly_question("夹爪现在张开了吗？", has_active_goal=True))

        async def _scenario() -> None:
            env = _FakeLiveStreamingEnv()
            qa_prefixes: list[str] = []
            payload = '{"arm": {"x": 6.0, "y": 0.0, "z": 0.0, "roll": 0, "pitch": 0, "yaw": 0}, "gripper": {"width": 0}}'

            def _respond(messages: list[dict[str, Any]], _idx: int) -> ModelTurnResult:
                last_txt = str(messages[-1]["content"][0]["text"])
                if "READ-ONLY SIDE-CHANNEL QUERY" in last_txt:
                    qa_prefixes.append(str(messages[0]["content"]))
                    return ModelTurnResult(
                        text="<think>observe</think>桌面上有一个黑碗和一个盘子，夹爪处于张开状态。",
                        prompt_tokens=900,
                        cached_tokens=820,
                        completion_tokens=20,
                        wall_time_s=0.01,
                        ttft_s=0.005,
                    )
                return ModelTurnResult(
                    text=f"```json\n{payload}\n```",
                    prompt_tokens=850,
                    cached_tokens=700,
                    completion_tokens=30,
                    wall_time_s=0.02,
                )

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
                transport=MockPolicyTransport(responder=_respond, simulated_delay_s=0.02),
                profile="qwen3_vl",
                config=LiveConsoleConfig(
                    benchmark="libero",
                    host="127.0.0.1",
                    port=0,
                    stream_hz=20.0,
                    replan_during_motion=False,
                    stable_system_prompt=True,
                    adaptive_effort=True,
                    initial_effort="low",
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

                    await client.post(
                        base + "/instruction",
                        headers=headers,
                        data=json.dumps({"text": "把黑碗放到盘子上"}),
                    )
                    for _ in range(40):
                        if server.actions_dispatched >= 1:
                            break
                        await asyncio.sleep(0.02)
                    msgs_len_before_qa = len(server._messages)
                    sys_prompt_before = str(server._messages[0]["content"])

                    # Pause holds motion while keeping the goal intact.
                    await client.post(base + "/instruction", headers=headers, data=json.dumps({"text": "暂停"}))
                    st_paused = await (await client.get(base + "/state")).json()
                    self.assertTrue(st_paused["paused"])
                    self.assertFalse(st_paused["goal_active"])
                    self.assertEqual(st_paused["goal"], "把黑碗放到盘子上")

                    # Status reports progress without overwriting goal.
                    await client.post(base + "/instruction", headers=headers, data=json.dumps({"text": "进度如何"}))
                    st_status = await (await client.get(base + "/state")).json()
                    self.assertEqual(st_status["goal"], "把黑碗放到盘子上")
                    self.assertIn("Actions completed", st_status["status"])

                    # Read-only visual questions (both via /instruction and /ask) reuse prefix without mutating _messages.
                    await client.post(
                        base + "/instruction",
                        headers=headers,
                        data=json.dumps({"text": "桌面上有哪些东西？"}),
                    )
                    async with client.post(
                        base + "/ask",
                        headers=headers,
                        data=json.dumps({"text": "夹爪现在张开了吗？"}),
                    ) as r_ask:
                        ask_body = await r_ask.json()
                    self.assertTrue(ask_body["ok"])
                    self.assertIn("黑碗", ask_body["answer"])
                    self.assertEqual(ask_body["cached_tokens"], 820)
                    self.assertEqual(len(server._messages), msgs_len_before_qa)
                    self.assertEqual(qa_prefixes, [sys_prompt_before, sys_prompt_before])

                    # Resume restores active execution on the original goal without false idle stall escalation.
                    await asyncio.sleep(0.15)
                    dispatched_before_resume = server.actions_dispatched
                    await client.post(base + "/instruction", headers=headers, data=json.dumps({"text": "继续"}))
                    self.assertEqual(server._effort_ctrl.current, "low")
                    for _ in range(40):
                        if server.actions_dispatched > dispatched_before_resume:
                            break
                        await asyncio.sleep(0.02)
                    self.assertGreater(server.actions_dispatched, dispatched_before_resume)

                    # Speech-onset hold pauses motion immediately and auto-resumes if transcription fails.
                    class _DummyBrowserWS:
                        closed = False
                        sent: list[dict[str, Any]] = []

                        async def send_json(self, payload: dict[str, Any]) -> None:
                            self.sent.append(payload)

                    voice = RealtimeVoiceSession(
                        server,
                        _DummyBrowserWS(),  # type: ignore[arg-type]
                        base_url="http://127.0.0.1:1/v1",
                        api_key="k",
                    )
                    await voice._handle_upstream_event(
                        {"type": "input_audio_buffer.speech_started", "item_id": "it_1"}
                    )
                    self.assertTrue(server.paused)
                    self.assertFalse(server.goal_active)
                    await voice._handle_upstream_event(
                        {"type": "conversation.item.input_audio_transcription.failed", "item_id": "it_1"}
                    )
                    self.assertFalse(server.paused)
                    self.assertTrue(server.goal_active)

                    # Multi-segment VAD keeps motion held until all pending speech segments resolve.
                    await voice._handle_upstream_event(
                        {"type": "input_audio_buffer.speech_started", "item_id": "seg_a"}
                    )
                    await voice._handle_upstream_event(
                        {"type": "input_audio_buffer.speech_started", "item_id": "seg_b"}
                    )
                    self.assertTrue(server.paused)
                    await voice._handle_upstream_event(
                        {"type": "conversation.item.input_audio_transcription.failed", "item_id": "seg_a"}
                    )
                    # seg_b is still pending, so motion must remain held.
                    self.assertTrue(server.paused)
                    self.assertFalse(server.goal_active)
                    await voice._handle_upstream_event(
                        {"type": "conversation.item.input_audio_transcription.failed", "item_id": "seg_b"}
                    )
                    self.assertFalse(server.paused)
                    self.assertTrue(server.goal_active)

                    # Stale side-channel reply dropped cleanly if a new instruction arrives mid-query.
                    orig_gen = server.transport.generate

                    async def _slow_or_fail_gen(messages: list[dict[str, Any]], **kw: Any) -> ModelTurnResult:
                        last_txt = str(messages[-1]["content"][0]["text"])
                        if "FAIL_ME" in last_txt:
                            raise RuntimeError("transient 429")
                        if "SLOW_QA" in last_txt:
                            await asyncio.sleep(0.12)
                        return await orig_gen(messages, **kw)

                    server.transport.generate = _slow_or_fail_gen  # type: ignore[method-assign]
                    ask_task = asyncio.create_task(
                        client.post(base + "/ask", headers=headers, data=json.dumps({"text": "SLOW_QA"}))
                    )
                    await asyncio.sleep(0.03)
                    await client.post(
                        base + "/instruction",
                        headers=headers,
                        data=json.dumps({"text": "桌面上的黑碗放到白盘子里"}),
                    )
                    r_stale = await ask_task
                    stale_body = await r_stale.json()
                    await r_stale.release()
                    self.assertFalse(stale_body["ok"])
                    self.assertTrue(stale_body.get("stale"))
                    st_after_stale = await (await client.get(base + "/state")).json()
                    self.assertEqual(st_after_stale["goal"], "桌面上的黑碗放到白盘子里")
                    self.assertTrue(st_after_stale["goal_active"])

                    async with client.post(
                        base + "/ask",
                        headers=headers,
                        data=json.dumps({"text": "FAIL_ME"}),
                    ) as r_err:
                        self.assertEqual(r_err.status, 200)
                        err_body = await r_err.json()
                    self.assertFalse(err_body["ok"])
                    self.assertIn("transient 429", err_body["error"])
                    server.transport.generate = orig_gen  # type: ignore[method-assign]

                    # Speech onset/abort while already paused must NOT accidentally unpause the robot.
                    await client.post(base + "/speech", headers=headers, data=json.dumps({"hold": True}))
                    async with client.post(
                        base + "/speech",
                        headers=headers,
                        data=json.dumps({"hold": False}),
                    ) as r_stay_paused:
                        self.assertTrue((await r_stay_paused.json())["paused"])

                    # Once running again, browser /speech hold pauses active motion and auto-resumes on abort.
                    await client.post(base + "/instruction", headers=headers, data=json.dumps({"text": "继续"}))
                    async with client.post(
                        base + "/speech",
                        headers=headers,
                        data=json.dumps({"hold": True}),
                    ) as r_sh1:
                        self.assertEqual(r_sh1.status, 200)
                        self.assertTrue((await r_sh1.json())["paused"])
                    async with client.post(
                        base + "/speech",
                        headers=headers,
                        data=json.dumps({"hold": False}),
                    ) as r_sh0:
                        self.assertEqual(r_sh0.status, 200)
                        self.assertFalse((await r_sh0.json())["paused"])
                    self.assertTrue(server.goal_active)

                    # After explicit /stop, asking a read-only question leaves status Ready rather than Paused.
                    await client.post(base + "/stop", headers=headers, data="{}")
                    await client.post(
                        base + "/ask",
                        headers=headers,
                        data=json.dumps({"text": "桌面上有哪些东西？"}),
                    )
                    st_after_stop_qa = await (await client.get(base + "/state")).json()
                    self.assertFalse(st_after_stop_qa["paused"])
                    self.assertEqual(st_after_stop_qa["status"], "Ready")

                    # Cancel clears the active goal completely.
                    await client.post(base + "/instruction", headers=headers, data=json.dumps({"text": "取消任务"}))
                    st_cancel = await (await client.get(base + "/state")).json()
                    self.assertEqual(st_cancel["goal"], "")
                    self.assertFalse(st_cancel["paused"])
                    self.assertFalse(st_cancel["goal_active"])
            finally:
                await server.close()

        asyncio.run(_scenario())


if __name__ == "__main__":
    unittest.main()
