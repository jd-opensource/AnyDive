from __future__ import annotations

import unittest

from benchmarks.core.model import (
    BlockWindowedImagesPolicy,
    CompactionPolicy,
    FullHistoryPolicy,
    WindowedImagesPolicy,
    build_context_policy,
    encode_frame_base64,
    get_profile,
    serialize_openai_messages,
)
from benchmarks.core.protocol import JsonBlockProtocol
from benchmarks.core.schema import CameraFrame


def _make_dialog(num_turns: int) -> list[dict]:
    msgs: list[dict] = [{"role": "system", "content": "SYSTEM"}]
    for i in range(num_turns):
        msgs.append(
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": f'{{"arm": {{"x": {i}}}}}\n\nReminder'},
                    {"type": "text", "text": "[agentview]"},
                    {"type": "image", "frame": CameraFrame(name="agentview", png_base64="AAAA")},
                    {"type": "text", "text": "[wrist]"},
                    {"type": "image", "frame": CameraFrame(name="wrist", png_base64="BBBB")},
                ],
            }
        )
        msgs.append(
            {
                "role": "assistant",
                "content": f"<think>step {i} reasoning</think>\n```json\n{{\"arm\": {{\"x\": 1}}}}\n```",
                "reasoning_content": f"raw_reasoning_{i}",
            }
        )
    msgs.append(
        {
            "role": "user",
            "content": [
                {"type": "text", "text": '{"arm": {"x": 99}}\n\nReminder'},
                {"type": "text", "text": "[agentview]"},
                {"type": "image", "frame": CameraFrame(name="agentview", png_base64="CCCC")},
            ],
        }
    )
    return msgs


class ContextPolicyTests(unittest.TestCase):
    def test_full_history_and_profile_think_stripping(self) -> None:
        msgs = _make_dialog(3)
        q3_profile = get_profile("qwen3_vl")
        out_q3 = FullHistoryPolicy().prepare(msgs, profile=q3_profile)
        self.assertIn("<think>", out_q3[2]["content"])
        self.assertEqual(out_q3[2]["reasoning_content"], "raw_reasoning_0")

        q36_profile = get_profile("qwen36")
        out_q36 = FullHistoryPolicy().prepare(msgs, profile=q36_profile)
        self.assertNotIn("<think>", out_q36[2]["content"])
        self.assertNotIn("reasoning_content", out_q36[2])

        openai_profile = get_profile("openai_chat")
        out_oai = FullHistoryPolicy().prepare(msgs, profile=openai_profile)
        self.assertEqual(out_oai[2]["reasoning_content"], "raw_reasoning_0")

    def test_windowed_images_drops_old_frames_only(self) -> None:
        msgs = _make_dialog(5)
        policy = WindowedImagesPolicy(keep_image_turns=2)
        out = policy.prepare(msgs, profile=get_profile("qwen3_vl"))
        user_msgs = [m for m in out if m["role"] == "user"]
        self.assertEqual(len(user_msgs), 6)

        for old_u in user_msgs[:-2]:
            types = [b["type"] for b in old_u["content"]]
            self.assertNotIn("image", types)
            self.assertTrue(any("omitted" in b.get("text", "") for b in old_u["content"]))

        for recent_u in user_msgs[-2:]:
            types = [b["type"] for b in recent_u["content"]]
            self.assertIn("image", types)

    def test_compaction_policy(self) -> None:
        msgs = _make_dialog(6)
        policy = build_context_policy("compaction:2")
        self.assertIsInstance(policy, CompactionPolicy)
        out = policy.prepare(msgs, profile=get_profile("qwen3_vl"))
        self.assertEqual(len(out), 7)
        self.assertIn("[COMPACTED HISTORY]", out[1]["content"])

    def test_compaction_preserves_complete_instruction_updates(self) -> None:
        profile = get_profile("qwen3_vl")
        update = "INSTRUCTION UPDATED — " + "move slowly " * 15 + "\n\nPick the green mug."
        for spec in ("compaction:1", "compaction:1:2"):
            for notes in ([update], ["User says: wait", update]):
                with self.subTest(spec=spec, notes=notes):
                    msgs = _make_dialog(5)
                    msgs[0]["content"] = "Pick up the bowl."
                    msgs[1]["content"][0]["text"] = JsonBlockProtocol.turn_text(
                        {"arm": {"x": 42}}, event_notes=notes
                    )
                    prepared = build_context_policy(spec).prepare(msgs, profile=profile)
                    self.assertEqual(prepared[0], msgs[0])
                    summary = prepared[1]["content"]
                    self.assertIn("[COMPACTED HISTORY]", summary)
                    self.assertIn("[EVENT] " + update, summary)
                    self.assertNotIn('"x": 42', summary)

    def test_gpt6_terra_profile_and_jpeg_encoding(self) -> None:
        from PIL import Image

        prof = get_profile("gpt6_terra")
        self.assertEqual(prof.image_format, "jpeg")
        self.assertEqual(prof.default_sampling.get("max_completion_tokens"), 8192)
        self.assertEqual(prof.extra_body.get("reasoning_effort"), "low")

        frame = CameraFrame(name="agentview", image=Image.new("RGBA", (64, 64), (200, 100, 50, 255)))
        b64_first = encode_frame_base64(frame, image_format="jpeg")
        b64_second = encode_frame_base64(frame, image_format="jpeg")
        self.assertEqual(b64_first, b64_second)
        wire = serialize_openai_messages(
            [{"role": "user", "content": [{"type": "image", "frame": frame}]}],
            image_format=prof.image_format,
        )
        url = wire[0]["content"][0]["image_url"]["url"]
        self.assertTrue(url.startswith("data:image/jpeg;base64,"))

    def test_block_windowed_images_preserves_prefix_within_epoch(self) -> None:
        policy = build_context_policy("block_windowed_images:3:5")
        self.assertIsInstance(policy, BlockWindowedImagesPolicy)
        sliding = WindowedImagesPolicy(keep_image_turns=4)
        profile = get_profile("qwen3_vl")

        def image_turn_mask(out_msgs: list[dict]) -> list[bool]:
            return [
                any(b.get("type") == "image" for b in m["content"])
                for m in out_msgs
                if m["role"] == "user"
            ]

        msgs: list[dict] = [{"role": "system", "content": "SYSTEM"}]
        prev_block_wire: list[dict] | None = None
        prev_slide_wire: list[dict] | None = None
        block_prefix_hits = 0
        slide_steady_hits = 0
        total_transitions = 0
        steady_transitions = 0

        for turn in range(13):
            msgs.append(
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": f'{{"arm": {{"x": {turn}}}}}\n\nReminder'},
                        {"type": "text", "text": "[agentview]"},
                        {"type": "image", "frame": CameraFrame(name="agentview", png_base64="AAAA")},
                        {"type": "text", "text": "[wrist]"},
                        {"type": "image", "frame": CameraFrame(name="wrist", png_base64="BBBB")},
                    ],
                }
            )
            prepared = policy.prepare(msgs, profile=profile)
            mask = image_turn_mask(prepared)
            kept = sum(mask)
            n_users = len(mask)
            if n_users <= 5:
                self.assertEqual(kept, n_users)
            else:
                self.assertGreaterEqual(kept, 3)
                self.assertLessEqual(kept, 5)
            # Idempotency check (important for concurrent / prewarm requests)
            wire = serialize_openai_messages(prepared, image_format=profile.image_format)
            self.assertEqual(
                wire,
                serialize_openai_messages(policy.prepare(msgs, profile=profile), image_format=profile.image_format),
            )
            slide_wire = serialize_openai_messages(sliding.prepare(msgs, profile=profile), image_format=profile.image_format)

            if prev_block_wire is not None and prev_slide_wire is not None:
                total_transitions += 1
                if wire[: len(prev_block_wire)] == prev_block_wire:
                    block_prefix_hits += 1
                if n_users > 4:
                    steady_transitions += 1
                    if slide_wire[: len(prev_slide_wire)] == prev_slide_wire:
                        slide_steady_hits += 1
            prev_block_wire = wire
            prev_slide_wire = slide_wire

            msgs.append(
                {
                    "role": "assistant",
                    "content": f"<think>step {turn}</think>\n```json\n{{\"arm\": {{\"x\": 1}}}}\n```",
                    "reasoning_content": f"raw_reasoning_{turn}",
                }
            )

        # Sliding window mutates prefix on every turn after k=4 (0% steady-state prefix preservation).
        self.assertEqual(slide_steady_hits, 0)
        self.assertGreater(steady_transitions, 0)
        # Block window preserves exact prefix on most transitions (>=70%).
        self.assertGreaterEqual(block_prefix_hits / total_transitions, 0.7)

        with self.assertRaises(ValueError):
            BlockWindowedImagesPolicy(keep_min=0, keep_max=4)
        with self.assertRaises(ValueError):
            BlockWindowedImagesPolicy(keep_min=6, keep_max=4)
        with self.assertRaises(ValueError):
            build_context_policy("block_windowed_images:6:4")

    def test_compaction_policy_stride_preserves_prefix_between_epochs(self) -> None:
        policy = build_context_policy("compaction:2:3")
        self.assertIsInstance(policy, CompactionPolicy)
        profile = get_profile("qwen3_vl")

        msgs: list[dict] = [{"role": "system", "content": "SYSTEM"}]
        snapshots: dict[int, list[dict]] = {}
        for turn in range(9):
            msgs.append(
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": f'{{"arm": {{"x": {turn}}}}}\n\nReminder'},
                        {"type": "image", "frame": CameraFrame(name="agentview", png_base64="AAAA")},
                    ],
                }
            )
            snapshots[turn + 1] = policy.prepare(msgs, profile=profile)
            msgs.append(
                {
                    "role": "assistant",
                    "content": f"```json\n{{\"arm\": {{\"x\": {turn}}}}}\n```",
                }
            )

        out_6, out_7, out_8, out_9 = snapshots[6], snapshots[7], snapshots[8], snapshots[9]
        # Within the same compaction epoch (stride=3), the compacted summary and retained prefix remain identical.
        self.assertEqual(out_6[1]["content"], out_7[1]["content"])
        self.assertEqual(out_7[: len(out_6)], out_6)
        self.assertEqual(out_7[1]["content"], out_8[1]["content"])
        self.assertEqual(out_8[: len(out_7)], out_7)
        # Once the stride boundary is crossed, the compacted summary advances in a single block.
        self.assertNotEqual(out_8[1]["content"], out_9[1]["content"])


if __name__ == "__main__":
    unittest.main()
