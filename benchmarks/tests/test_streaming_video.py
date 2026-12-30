from __future__ import annotations

import asyncio
import json
import unittest
from typing import Any

from benchmarks.core.duplex_agent import (
    AdaptiveEffortController,
    StreamingAgentConfig,
    StreamingDuplexAgent,
    compensate_action_delta,
    is_fine_action,
    make_early_action_predicate,
)
from benchmarks.core.model import MockPolicyTransport, ModelTurnResult
from benchmarks.core.schema import ClockMode, EnvEvent, EpisodeSpec, TurnTrace
from benchmarks.core.streaming import (
    AdaptiveFrameGate,
    CameraFrame,
    FrameRingBuffer,
    VideoFramePacket,
    compute_frame_diff,
)
from benchmarks.envs.libero.streaming_env import StatefulStreamingLiberoEnv
from benchmarks.envs.robodojo.env import ROBODOJO_ZERO_ACTION, RoboDojoBenchmarkEnv
from benchmarks.envs.robodojo.streaming_env import (
    StreamingRoboDojoEnv,
    _split_robodojo_action,
)
from benchmarks.tests.test_envs_and_clock import _FakeRoboDojoBackend


class _FakeStreamingLiberoWorker:
    def __init__(self, *, succeed_after_actions: int = 2, ticks_per_action: int = 3) -> None:
        self.succeed_after_actions = succeed_after_actions
        self.ticks_per_action = ticks_per_action
        self.active_action: dict[str, Any] | None = None
        self.action_id: str | None = None
        self.action_ticks_left = 0
        self.completed_actions = 0
        self.total_steps = 0
        self.tick_n = 0
        self.preemptions = 0
        self.last_open_req: dict[str, Any] = {}

    async def call(self, req: dict[str, Any], *, timeout_s: float | None = None) -> dict[str, Any]:
        op = req["op"]
        if op == "open":
            self.last_open_req = dict(req)
            self.total_steps = 0
            self.tick_n = 0
            self.completed_actions = 0
            self.active_action = None
            return {
                "images": [bytes([10] * 64), bytes([20] * 64)],
                "state": {"arm": {"x": 45.0, "y": 0.0, "z": 25.0, "roll": 0.0, "pitch": 0.0, "yaw": 0.0}, "gripper": {"width": 8.0}},
                "instruction": "pick up the bowl",
                "action_id": None,
                "action_phase": "idle",
                "done": False,
                "reward": 0.0,
                "executed_delta": 0,
                "total_steps": 0,
                "env_end_reason": None,
            }
        if op == "set_action":
            was_active = self.active_action is not None
            if was_active:
                self.preemptions += 1
            self.active_action = req["action"]
            self.action_id = req.get("action_id")
            self.action_ticks_left = self.ticks_per_action
            return {"preempted": was_active, "action_id": self.action_id, "total_steps": self.total_steps}
        if op == "preempt":
            was_active = self.active_action is not None
            if was_active:
                self.preemptions += 1
            prev_id = self.action_id
            self.active_action = None
            self.action_id = None
            self.action_ticks_left = 0
            return {"preempted": was_active, "action_id": prev_id, "total_steps": self.total_steps}
        if op == "tick":
            self.tick_n += 1
            n_steps = int(req.get("n_steps", 4))
            self.total_steps += n_steps
            done = False
            reward = 0.0
            phase = "idle"
            if self.active_action is not None:
                self.action_ticks_left -= 1
                if self.action_ticks_left <= 0:
                    self.active_action = None
                    self.completed_actions += 1
                    if self.completed_actions >= self.succeed_after_actions:
                        done = True
                        reward = 1.0
                        phase = "done"
                    else:
                        phase = "reached"
                else:
                    phase = "executing"
            val = (10 + self.tick_n * 25) % 255
            return {
                "images": [bytes([val] * 64), bytes([(val + 40) % 255] * 64)],
                "state": {"arm": {"x": 45.0 + self.tick_n, "y": 0.0, "z": 25.0, "roll": 0.0, "pitch": 0.0, "yaw": 0.0}, "gripper": {"width": 8.0}},
                "instruction": "pick up the bowl",
                "action_id": self.action_id,
                "action_phase": phase,
                "done": done,
                "reward": reward,
                "executed_delta": n_steps,
                "total_steps": self.total_steps,
                "env_end_reason": "success" if done else None,
            }
        if op == "close":
            return {"ok": True}
        raise ValueError(f"Unknown op {op}")

    async def close(self) -> None:
        return None


class StreamingVideoTests(unittest.IsolatedAsyncioTestCase):
    def test_positional_turn_fields_remain_compatible(self) -> None:
        result = ModelTurnResult("reply", "", 100, 20, 5, 0.3, "stop")
        self.assertEqual((result.completion_tokens, result.wall_time_s, result.finish_reason), (20, 0.3, "stop"))
        self.assertIsNone(result.cached_tokens)
        action = {"arm": {"x": 1.0}}
        trace = TurnTrace(1, 0, 0, 0, 0, 0, 0, 100, 20, 5, action)
        self.assertEqual((trace.completion_tokens, trace.reasoning_tokens, trace.action), (20, 5, action))
        self.assertIsNone(trace.ttft_s)

    def test_frame_gate_and_ring_buffer(self) -> None:
        ring = FrameRingBuffer(maxlen=2)
        gate = AdaptiveFrameGate(motion_threshold=0.05, interrupt_threshold=0.2, heartbeat_s=5.0)

        p1 = VideoFramePacket(seq=1, t_sim=0.0, t_wall=0.0, frames=[CameraFrame("c", image=bytes([10] * 64))], state=None, instruction="t")
        p2 = VideoFramePacket(seq=2, t_sim=0.2, t_wall=0.2, frames=[CameraFrame("c", image=bytes([10] * 64))], state=None, instruction="t", action_phase="executing")
        p3 = VideoFramePacket(seq=3, t_sim=0.4, t_wall=0.4, frames=[CameraFrame("c", image=bytes([200] * 64))], state=None, instruction="t", action_phase="executing")

        admit1, int1, _ = gate.evaluate(p1)
        admit2, int2, diff2 = gate.evaluate(p2)
        admit3, int3, diff3 = gate.evaluate(p3)

        self.assertTrue(admit1)
        self.assertFalse(int1)
        self.assertFalse(admit2)
        self.assertEqual(diff2, 0.0)
        self.assertTrue(admit3)
        self.assertTrue(int3)
        self.assertGreater(diff3, 0.5)

        ring.push(p1)
        ring.push(p2)
        ring.push(p3)
        self.assertEqual(len(ring), 2)
        self.assertEqual(ring.total_dropped, 1)
        self.assertEqual(ring.latest.seq, 3)

    def test_adaptive_effort_controller(self) -> None:
        ctrl = AdaptiveEffortController(initial="low", enabled=True)
        self.assertEqual(ctrl.current, "low")
        ctrl.on_outcome("stopped", 0.001)
        ctrl.on_outcome("stopped", 0.001)
        self.assertEqual(ctrl.current, "medium")
        ctrl.on_outcome("reached", 0.05)
        self.assertEqual(ctrl.current, "low")

    def test_robodojo_action_subdivision(self) -> None:
        big_action = {
            "left_arm": {"x": 0.0, "y": 0.0, "z": 0.0, "roll": 0.0, "pitch": 0.0, "yaw": 0.0},
            "right_arm": {"x": 12.0, "y": 0.0, "z": 0.0, "roll": 0.0, "pitch": 0.0, "yaw": 0.0},
            "left_gripper": {"width": 0.0},
            "right_gripper": {"width": -1.0},
        }
        chunks = _split_robodojo_action(big_action, max_cm_per_chunk=4.0)
        self.assertEqual(len(chunks), 3)
        self.assertAlmostEqual(sum(c["right_arm"]["x"] for c in chunks), 12.0, places=2)
        self.assertEqual(chunks[0]["right_gripper"]["width"], 0.0)
        self.assertEqual(chunks[-1]["right_gripper"]["width"], -1.0)

    async def test_strategy_a_streaming_duplex_kv_prewarm_and_cancel(self) -> None:
        worker = _FakeStreamingLiberoWorker(succeed_after_actions=2, ticks_per_action=3)
        env = StatefulStreamingLiberoEnv(backend=worker)
        ep = EpisodeSpec(
            benchmark="libero_streaming",
            data_source="libero_spatial",
            env_class=env.spec.env_class,
            env_args={"suite": "libero_spatial", "task_id": 0, "trial_id": 0},
        )
        agent = StreamingDuplexAgent(
            MockPolicyTransport(simulated_delay_s=0.02),
            config=StreamingAgentConfig(
                stream_hz=10.0,
                realtime_pacing=True,
                prewarm_kv=True,
                interrupt_on_scene_change=False,
                max_wall_s=10.0,
                max_actions=10,
            ),
        )
        rec = await agent.run_episode(env, ep)
        self.assertTrue(rec.success)
        self.assertGreaterEqual(rec.metrics["frames_streamed"], 6)
        self.assertGreaterEqual(rec.metrics["kv_prewarms"], 1)

    def test_motion_compensation_delta(self) -> None:
        state_obs = {
            "arm": {"x": 40.0, "y": 0.0, "z": 25.0, "roll": 3.10, "pitch": 0.0, "yaw": 0.0},
            "gripper": {"width": 8.0},
        }
        state_now = {
            "arm": {"x": 33.0, "y": 1.5, "z": 25.0, "roll": -3.08, "pitch": 0.0, "yaw": 0.0},
            "gripper": {"width": 7.9},
        }
        raw_action = {
            "arm": {"x": -10.0, "y": 0.0, "z": 0.0, "roll": 0.2, "pitch": 0.0, "yaw": 0.0},
            "gripper": {"width": -1.0},
        }
        comp, adjusted = compensate_action_delta(raw_action, state_obs, state_now)
        self.assertTrue(adjusted)
        self.assertAlmostEqual(comp["arm"]["x"], -3.0, places=3)
        self.assertEqual(comp["arm"]["y"], 0.0)
        self.assertEqual(comp["gripper"]["width"], -1.0)
        self.assertGreater(comp["arm"]["roll"], 0.0)
        self.assertLess(comp["arm"]["roll"], 0.2)

    async def test_mid_motion_replan_preemption_and_compensation(self) -> None:
        worker = _FakeStreamingLiberoWorker(succeed_after_actions=2, ticks_per_action=10)
        env = StatefulStreamingLiberoEnv(backend=worker)
        ep = EpisodeSpec(
            benchmark="libero_streaming",
            data_source="libero_spatial",
            env_class=env.spec.env_class,
            env_args={"suite": "libero_spatial", "task_id": 0, "trial_id": 0},
        )
        act_json = json.dumps(
            {"arm": {"x": 10.0, "y": 0.0, "z": 0.0, "roll": 0.0, "pitch": 0.0, "yaw": 0.0}, "gripper": {"width": 0.0}}
        )
        transport = MockPolicyTransport(
            responder=lambda msgs, idx: f"```json\n{act_json}\n```",
            simulated_delay_s=0.06,
        )
        agent = StreamingDuplexAgent(
            transport,
            config=StreamingAgentConfig(
                stream_hz=20.0,
                realtime_pacing=True,
                replan_during_motion=True,
                min_replan_interval_s=0.05,
                motion_compensation=True,
                prewarm_kv=False,
                interrupt_on_scene_change=False,
                max_wall_s=3.0,
                max_actions=6,
            ),
        )
        rec = await agent.run_episode(env, ep)
        self.assertGreaterEqual(rec.metrics["mid_motion_replans"], 1)
        self.assertGreaterEqual(rec.metrics["action_preemptions"], 1)
        self.assertGreaterEqual(rec.metrics["motion_compensations"], 1)

    def test_is_fine_action_and_early_json_predicate(self) -> None:
        self.assertTrue(
            is_fine_action(
                {"arm": {"x": 12.0, "y": 0.0, "z": 0.0, "roll": 0.0, "pitch": 0.0, "yaw": 0.0}, "gripper": {"width": -1.0}}
            )
        )
        self.assertTrue(
            is_fine_action(
                {"arm": {"x": 1.5, "y": -1.0, "z": 0.5, "roll": 0.0, "pitch": 0.0, "yaw": 0.1}, "gripper": {"width": 0.0}}
            )
        )
        self.assertFalse(
            is_fine_action(
                {"arm": {"x": 8.0, "y": 0.0, "z": 0.0, "roll": 0.0, "pitch": 0.0, "yaw": 0.0}, "gripper": {"width": 0.0}}
            )
        )
        schema = {"arm": ("x", "y", "z", "roll", "pitch", "yaw"), "gripper": ("width",)}
        pred = make_early_action_predicate(schema, think_end="</think>")
        valid_block = '```json\n{"arm":{"x":2,"y":0,"z":0,"roll":0,"pitch":0,"yaw":0},"gripper":{"width":0}}\n```'
        self.assertFalse(pred(f"<think>reasoning {valid_block}"))
        self.assertFalse(pred("<think>done</think>\n```json\n{\"arm\":"))
        self.assertTrue(pred(f"<think>done</think>\n{valid_block}\n"))

    async def test_overlapping_requests_rev_guard_and_early_dispatch(self) -> None:
        worker = _FakeStreamingLiberoWorker(succeed_after_actions=2, ticks_per_action=4)
        env = StatefulStreamingLiberoEnv(backend=worker)
        ep = EpisodeSpec(
            benchmark="libero_streaming",
            data_source="libero_spatial",
            env_class=env.spec.env_class,
            env_args={"suite": "libero_spatial", "task_id": 0, "trial_id": 0},
        )
        act_json = json.dumps(
            {"arm": {"x": 8.0, "y": 0.0, "z": 0.0, "roll": 0.0, "pitch": 0.0, "yaw": 0.0}, "gripper": {"width": 0.0}}
        )
        transport = MockPolicyTransport(
            responder=lambda msgs, idx: f"<think>plan</think>\n```json\n{act_json}\n```\nExtra trailing prose that can be skipped.",
            simulated_delay_s=0.18,
        )
        agent = StreamingDuplexAgent(
            transport,
            config=StreamingAgentConfig(
                stream_hz=20.0,
                realtime_pacing=True,
                max_concurrent_requests=2,
                early_dispatch_on_json=True,
                replan_during_motion=False,
                prewarm_kv=False,
                interrupt_on_scene_change=False,
                max_wall_s=3.0,
                max_actions=5,
            ),
        )
        events = [EnvEvent(t_sim=0.08, kind="instruction_update", payload={"instruction": "Pick the red mug instead"})]
        rec = await agent.run_episode(env, ep, scheduled_events=events)
        self.assertTrue(rec.success)
        self.assertGreaterEqual(rec.metrics["overlapping_requests"], 1)
        self.assertGreaterEqual(rec.metrics["sse_cancellations"], 1)
        self.assertGreaterEqual(rec.metrics["early_dispatches"], 1)
        self.assertEqual(len(rec.events), 1)

    async def test_event_notes_survive_discarded_requests(self) -> None:
        act_json = json.dumps(
            {"arm": {"x": 8.0, "y": 0.0, "z": 0.0, "roll": 0.0, "pitch": 0.0, "yaw": 0.0}, "gripper": {"width": 0.0}}
        )
        first = EnvEvent(t_sim=0.08, kind="user_utterance", payload={"text": "stop above the bowl"})
        # The second event arrives while the request that carries the first one is in flight.
        cases = {
            "second utterance": (
                [first, EnvEvent(t_sim=0.2, kind="user_utterance", payload={"text": "keep the gripper open"})],
                ["User says: stop above the bowl", "User says: keep the gripper open"],
            ),
            "pause and resume": (
                [first, EnvEvent(t_sim=0.2, kind="pause"), EnvEvent(t_sim=0.4, kind="resume")],
                ["User says: stop above the bowl"],
            ),
            "newer goal": (
                [
                    EnvEvent(t_sim=0.08, kind="instruction_update", payload={"instruction": "pick the red mug"}),
                    EnvEvent(t_sim=0.2, kind="instruction_update", payload={"instruction": "pick the blue cup"}),
                ],
                ["follow ONLY the new TASK: pick the blue cup"],
            ),
        }
        for name, (events, expected) in cases.items():
            with self.subTest(name):
                env = StatefulStreamingLiberoEnv(
                    backend=_FakeStreamingLiberoWorker(succeed_after_actions=2, ticks_per_action=4)
                )
                ep = EpisodeSpec(
                    benchmark="libero_streaming",
                    data_source="libero_spatial",
                    env_class=env.spec.env_class,
                    env_args={"suite": "libero_spatial", "task_id": 0, "trial_id": 0},
                )
                completed: list[str] = []

                def respond(msgs: list[dict[str, Any]], idx: int) -> str:
                    texts = [m["content"][0]["text"] for m in msgs if m["role"] == "user"]
                    completed.append("\n".join(texts))
                    return f"```json\n{act_json}\n```"

                agent = StreamingDuplexAgent(
                    MockPolicyTransport(responder=respond, simulated_delay_s=0.18),
                    config=StreamingAgentConfig(
                        stream_hz=20.0,
                        replan_during_motion=False,
                        interrupt_on_scene_change=False,
                        max_wall_s=3.0,
                        max_actions=5,
                    ),
                )
                rec = await agent.run_episode(env, ep, scheduled_events=events)
                self.assertEqual(len(rec.events), len(events))
                # The history keeps each note exactly once, and superseded goals are dropped.
                notes = [line for line in completed[-1].splitlines() if line.startswith("[EVENT]")]
                self.assertEqual(len(notes), len(expected))
                for note, text in zip(notes, expected):
                    self.assertTrue(note.endswith(text), note)

    async def test_fine_motion_guard_holds_gripper_and_small_moves(self) -> None:
        worker = _FakeStreamingLiberoWorker(succeed_after_actions=1, ticks_per_action=10)
        env = StatefulStreamingLiberoEnv(backend=worker)
        ep = EpisodeSpec(
            benchmark="libero_streaming",
            data_source="libero_spatial",
            env_class=env.spec.env_class,
            env_args={"suite": "libero_spatial", "task_id": 0, "trial_id": 0},
        )
        grip_json = json.dumps(
            {"arm": {"x": 1.0, "y": 0.0, "z": 0.0, "roll": 0.0, "pitch": 0.0, "yaw": 0.0}, "gripper": {"width": -1.0}}
        )
        transport = MockPolicyTransport(
            responder=lambda msgs, idx: f"```json\n{grip_json}\n```",
            simulated_delay_s=0.05,
        )
        agent = StreamingDuplexAgent(
            transport,
            config=StreamingAgentConfig(
                stream_hz=20.0,
                realtime_pacing=True,
                replan_during_motion=True,
                min_replan_interval_s=0.05,
                fine_motion_guard=True,
                fine_distance_cm=3.0,
                prewarm_kv=False,
                interrupt_on_scene_change=False,
                max_wall_s=3.0,
                max_actions=4,
            ),
        )
        rec = await agent.run_episode(env, ep)
        self.assertTrue(rec.success)
        self.assertGreaterEqual(rec.metrics["fine_motion_holds"], 1)
        self.assertEqual(rec.metrics["mid_motion_replans"], 0)
        self.assertEqual(rec.metrics["action_preemptions"], 0)

    async def test_robodojo_stream_keeps_idle_time_across_actions(self) -> None:
        backend = _FakeRoboDojoBackend()
        env = StreamingRoboDojoEnv(backend=backend)
        self.addAsyncCleanup(env.close)
        ep = EpisodeSpec(
            benchmark="robodojo",
            data_source="general_pickup",
            env_class=env.spec.env_class,
            env_args={"task_name": "general_pickup"},
        )
        await env.start_stream(ep, stream_hz=2.0)
        self.assertEqual((await env.tick_frame()).t_sim, 0.5)
        self.assertEqual((await env.tick_frame()).t_sim, 1.0)
        self.assertEqual(backend.step_actions, [])

        status = await env.submit_action(ROBODOJO_ZERO_ACTION)
        self.assertEqual(status.t_sim, 1.0)
        pkt = await env.tick_frame()
        self.assertAlmostEqual(pkt.t_sim, 1.0 + 1 / env.spec.control_hz)
        self.assertEqual(pkt.total_steps, 1)
        self.assertEqual((await env.tick_frame()).t_sim, pkt.t_sim)
        self.assertEqual((await env.preempt_action()).t_sim, pkt.t_sim)

        await env.close()
        self.assertEqual((await env.start_stream(ep)).t_sim, 0.0)

    async def test_streaming_robodojo_wrapper(self) -> None:
        inner = RoboDojoBenchmarkEnv(backend=_FakeRoboDojoBackend())
        senv = StreamingRoboDojoEnv(inner=inner, max_cm_per_chunk=4.0)
        ep = EpisodeSpec(
            benchmark="robodojo",
            data_source="general_pickup",
            env_class=senv.spec.env_class,
            env_args={"task_name": "general_pickup", "layout_set": 0, "layout_id": 0, "config_name": "arx_x5", "random_seed": 0},
        )
        init_pkt = await senv.start_stream(ep, stream_hz=2.0)
        self.assertEqual(len(init_pkt.frames), 3)
        st = await senv.submit_action(
            {
                "left_arm": {"x": 0.0, "y": 0.0, "z": 0.0, "roll": 0.0, "pitch": 0.0, "yaw": 0.0},
                "right_arm": {"x": 0.0, "y": 0.0, "z": -4.0, "roll": 0.0, "pitch": 0.0, "yaw": 0.0},
                "left_gripper": {"width": 0.0},
                "right_gripper": {"width": -1.0},
            }
        )
        self.assertEqual(st.status, "started")
        pkt = await senv.tick_frame()
        self.assertTrue(pkt.done)
        self.assertTrue(pkt.is_success)
        await senv.close()

    async def test_libero_autonomous_hz_clock_wiring(self) -> None:
        worker = _FakeStreamingLiberoWorker()
        env = StatefulStreamingLiberoEnv(backend=worker)
        ep = EpisodeSpec(
            benchmark="libero_streaming",
            data_source="libero_spatial",
            env_class=env.spec.env_class,
            env_args={"suite": "libero_spatial", "task_id": 0, "trial_id": 0},
        )
        await env.start_stream(ep, stream_hz=2.5, clock_mode=ClockMode.WALLCLOCK)
        self.assertEqual(worker.last_open_req.get("autonomous_hz"), 20.0)
        await env.start_stream(ep, stream_hz=2.5, clock_mode=ClockMode.PAUSED)
        self.assertEqual(worker.last_open_req.get("autonomous_hz"), 0.0)
        await env.close()

    async def test_stable_system_prompt_preserves_prefix_on_instruction_update(self) -> None:
        worker = _FakeStreamingLiberoWorker(succeed_after_actions=2, ticks_per_action=4)
        env = StatefulStreamingLiberoEnv(backend=worker)
        ep = EpisodeSpec(
            benchmark="libero_streaming",
            data_source="libero_spatial",
            env_class=env.spec.env_class,
            env_args={"suite": "libero_spatial", "task_id": 0, "trial_id": 0},
        )
        act_json = json.dumps(
            {"arm": {"x": 6.0, "y": 0.0, "z": 0.0, "roll": 0.0, "pitch": 0.0, "yaw": 0.0}, "gripper": {"width": 0.0}}
        )
        seen_system_prompts: list[str] = []
        seen_user_texts: list[str] = []

        def respond(msgs: list[dict[str, Any]], idx: int) -> ModelTurnResult:
            seen_system_prompts.append(str(msgs[0]["content"]))
            user_txts = [m["content"][0]["text"] for m in msgs if m["role"] == "user"]
            seen_user_texts.append("\n".join(user_txts))
            return ModelTurnResult(
                text=f"```json\n{act_json}\n```",
                prompt_tokens=1000,
                cached_tokens=800 if idx > 0 else 0,
                completion_tokens=40,
                wall_time_s=0.05,
                ttft_s=0.02,
            )

        agent = StreamingDuplexAgent(
            MockPolicyTransport(responder=respond, simulated_delay_s=0.08),
            config=StreamingAgentConfig(
                stream_hz=20.0,
                realtime_pacing=True,
                replan_during_motion=False,
                interrupt_on_scene_change=False,
                stable_system_prompt=True,
                max_wall_s=3.0,
                max_actions=5,
            ),
        )
        events = [EnvEvent(t_sim=0.08, kind="instruction_update", payload={"instruction": "Pick the green mug"})]
        rec = await agent.run_episode(env, ep, scheduled_events=events)
        self.assertTrue(rec.success)
        # System prompt must remain byte-for-byte identical across the mid-task instruction update.
        self.assertGreaterEqual(len(seen_system_prompts), 2)
        self.assertEqual(len(set(seen_system_prompts)), 1)
        self.assertIn("Pick the green mug", seen_user_texts[-1])
        self.assertGreater(rec.metrics["total_cached_tokens"], 0)
        non_cancelled = [t for t in rec.turns if not t.cancelled]
        self.assertTrue(all(t.ttft_s is not None for t in non_cancelled))

    def test_phase_aware_adaptive_effort_holds_escalation_until_coarse_action(self) -> None:
        ctrl = AdaptiveEffortController(initial="low", enabled=True)
        self.assertEqual(ctrl.current, "low")
        # Fine manipulation / gripper action escalates to medium and holds across its own reached frame.
        self.assertEqual(ctrl.on_action(is_fine=True), "medium")
        self.assertEqual(ctrl.on_outcome("reached", 0.05), "medium")
        # A subsequent coarse move unlocks relaxation so strong visual progress drops back to low.
        self.assertEqual(ctrl.on_action(is_fine=False), "medium")
        self.assertEqual(ctrl.on_outcome("reached", 0.05), "low")
        # Mid-task instruction update escalates and holds across intermediate preempted frames.
        self.assertEqual(ctrl.on_event("instruction_update"), "medium")
        self.assertEqual(ctrl.on_outcome("preempted", 0.06), "medium")
        # Repeated stalls escalate further to xhigh, and reset() restores the initial gear.
        ctrl.on_outcome("stopped", 0.001)
        self.assertEqual(ctrl.on_outcome("stopped", 0.001), "xhigh")
        self.assertEqual(ctrl.reset(), "low")

    async def test_forked_side_channel_and_pause_resume_preserve_main_prefix(self) -> None:
        worker = _FakeStreamingLiberoWorker(succeed_after_actions=2, ticks_per_action=6)
        env = StatefulStreamingLiberoEnv(backend=worker)
        ep = EpisodeSpec(
            benchmark="libero_streaming",
            data_source="libero_spatial",
            env_class=env.spec.env_class,
            env_args={"suite": "libero_spatial", "task_id": 0, "trial_id": 0},
        )
        act_json = json.dumps(
            {"arm": {"x": 5.0, "y": 0.0, "z": 0.0, "roll": 0.0, "pitch": 0.0, "yaw": 0.0}, "gripper": {"width": 0.0}}
        )
        action_call_histories: list[list[str]] = []
        side_call_prefixes: list[str] = []

        def respond(messages: list[dict[str, Any]], idx: int) -> ModelTurnResult:
            _ = idx
            last_txt = str(messages[-1]["content"][0]["text"])
            if "READ-ONLY SIDE-CHANNEL QUERY" in last_txt:
                if "TRIGGER_SIDE_ERROR" in last_txt:
                    raise RuntimeError("side gateway timeout")
                side_call_prefixes.append(str(messages[0]["content"]))
                return ModelTurnResult(
                    text="<think>quick check</think>The black bowl is to the left of the plate.",
                    prompt_tokens=1200,
                    cached_tokens=1050,
                    completion_tokens=16,
                    wall_time_s=0.02,
                    ttft_s=0.01,
                )
            asst_texts = [str(m["content"]) for m in messages if m["role"] == "assistant"]
            action_call_histories.append(asst_texts)
            return ModelTurnResult(
                text=f"```json\n{act_json}\n```",
                prompt_tokens=1100,
                cached_tokens=900 if asst_texts else 0,
                completion_tokens=36,
                reasoning_tokens=10,
                wall_time_s=0.03,
                ttft_s=0.01,
            )

        agent = StreamingDuplexAgent(
            MockPolicyTransport(responder=respond, simulated_delay_s=0.03),
            config=StreamingAgentConfig(
                stream_hz=20.0,
                realtime_pacing=True,
                replan_during_motion=False,
                interrupt_on_scene_change=False,
                stable_system_prompt=True,
                adaptive_effort=True,
                initial_effort="low",
                max_wall_s=3.5,
                max_actions=5,
            ),
        )
        events = [
            EnvEvent(t_sim=0.10, kind="pause", payload={}),
            EnvEvent(
                t_sim=0.15,
                kind="readonly_query",
                payload={"question": "Where is the black bowl?"},
            ),
            EnvEvent(
                t_sim=0.18,
                kind="readonly_query",
                payload={"question": "TRIGGER_SIDE_ERROR"},
            ),
            EnvEvent(t_sim=0.25, kind="resume", payload={}),
        ]
        rec = await agent.run_episode(env, ep, scheduled_events=events)
        self.assertTrue(rec.success)
        self.assertGreaterEqual(rec.metrics["action_preemptions"], 1)
        self.assertEqual(rec.metrics["side_channel_queries"], 1)
        traces = rec.metrics["side_channel_traces"]
        self.assertEqual(len(traces), 2)
        ok_traces = [t for t in traces if not t.get("error")]
        err_traces = [t for t in traces if t.get("error")]
        self.assertEqual(len(ok_traces), 1)
        self.assertEqual(len(err_traces), 1)
        self.assertIn("side gateway timeout", err_traces[0]["error"])
        self.assertEqual(ok_traces[0]["answer"], "The black bowl is to the left of the plate.")
        self.assertEqual(ok_traces[0]["cached_tokens"], 1050)
        # Side-channel Q&A must never leak into the main control trajectory's assistant history.
        for hist in action_call_histories:
            for msg in hist:
                self.assertNotIn("left of the plate", msg)
        non_cancelled = [t for t in rec.turns if not t.cancelled]
        self.assertTrue(all(t.effort in ("low", "medium", "high", "xhigh") for t in non_cancelled))


if __name__ == "__main__":
    unittest.main()
