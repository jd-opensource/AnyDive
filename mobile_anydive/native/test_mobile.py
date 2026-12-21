"""Network-free controller, transport and audio regression tests."""

import asyncio
import unittest
from unittest.mock import AsyncMock, MagicMock, patch
from types import SimpleNamespace
from PIL import Image
from aiohttp.test_utils import make_mocked_request

from ..android import Android, Frame, changed
from .controller import Controller, parse
from .model import QuotaExhausted, complete
from .live import Live, session_update
from ..__main__ import allowed


def screen(n):
    return Frame(
        n, Image.new("RGB", (432, 960), "black" if n == 1 else "white"), b"", 0
    )


class Device:
    recent = ()
    native = Android.native
    online = True

    def __init__(self):
        self.frame = screen(1)
        self.commands = []
        self.change = True

    async def stable(self, after=None):
        return self.frame

    async def act(self, cmd, value, scene, guard):
        guard()
        self.commands.append((cmd, value))
        if self.change:
            self.frame = screen(2)
        return True


class TestMobile(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.device = Device()
        self.reply = AsyncMock()
        self.emit = AsyncMock()
        self.model = SimpleNamespace(decide=self.reply)
        self.ctl = Controller(self.device, self.model, self.emit)

    async def run_task(self):
        await self.ctl.start("打开浏览器")
        await self.ctl.job

    async def test_late_screen_change_after_action_timeout(self):
        self.device.change = False

        async def stable(after=None):
            if after is not None:
                self.device.frame = screen(2)
                return after
            return self.device.frame

        self.device.stable = stable
        self.reply.side_effect = ["tap 20 30", "done 页面已打开"]
        await self.run_task()
        self.assertEqual(self.device.commands, [("tap", (20, 30))])
        self.assertEqual(self.emit.await_args.args[0], "result")
        self.assertIn("delayed", self.reply.await_args.args[1]["feedback"])

    async def test_no_repeat_press_with_coordinate_jitter(self):
        self.device.change = False
        self.reply.side_effect = ["tap 101 151", "tap 105 148"]
        await self.run_task()
        self.assertEqual(self.device.commands, [("tap", (101, 151))])
        self.assertIn("拦截重复点击", self.emit.await_args.kwargs["text"])

    async def test_repeated_press_waits_for_late_launch_without_dispatch(self):
        self.device.change = False
        after_calls = 0

        async def stable(after=None):
            nonlocal after_calls
            if after is not None:
                after_calls += 1
                if after_calls == 2:
                    self.device.frame = screen(2)
            return self.device.frame

        self.device.stable = stable
        self.reply.side_effect = ["tap 101 151", "tap 102 151", "done 已打开"]
        await self.run_task()
        self.assertEqual(self.device.commands, [("tap", (101, 151))])
        self.assertEqual(self.emit.await_args.args[0], "result")

    def test_action_grammar(self):
        self.assertEqual(parse("tap 40 160"), ("tap", (40, 160)))
        for bad in (
            "tap 434 60",
            "tap -1 60",
            "type abc;ls",
            "type 姓名$(command)",
            "type 中\n文",
            "type " + "名" * 161,
            "type ",
            "type a$(echo)",
            "type a\nb",
            "open other",
            "tap 10 960",
            "tap 50 10 20",
            "tap 50 70\nback",
            "tap 416 89wait",
            "swipe 10 10 440 100 300",
            "swipe 0 1 2 3 0",
            "shell cat",
        ):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                parse(bad)

    def test_ignore_status_bar(self):
        a, b = screen(1), screen(1)
        b.image.paste("white", (0, 0, 80, 23))
        self.assertFalse(changed(a, b))
        b.image.paste("white", (120, 150, 140, 170))
        self.assertTrue(changed(a, b))

    def test_origin(self):
        for host, origin, ok in [
            ("localhost:8765", "http://localhost:8765", True),
            ("localhost:8765", "https://unrelated.test", False),
            ("x.test", "http://x.test", False),
        ]:
            request = make_mocked_request(
                "GET", "/ws", headers={"Host": host, "Origin": origin}
            )
            self.assertEqual(allowed(request), ok)

    async def test_sse_never_commits_truncated_output(self):
        async def events(end):
            for text in ["ta", "p 21", " 82"]:
                yield {"type": "response.output_text.delta", "delta": text}
            if end:
                yield {"type": end, "response": {"status": "completed"}}

        self.assertEqual(await complete(events("response.completed")), "tap 21 82")
        for end in ("response.failed", "response.incomplete", None):
            with self.assertRaises(RuntimeError):
                await complete(events(end))

    async def test_quota_error_never_exposes_provider_message_or_uses_partial_action(self):
        async def events(failure):
            yield dict(type="response.output_text.delta", delta="tap 41 42")
            yield failure
        details = dict(code="credit_balance_exhausted", message="private provider detail")
        for failure in (dict(type="error", **details),
                        dict(type="response.failed", response={"error": details}),
                        dict(type="error", error={"type": "insufficient_quota"})):
            with self.assertRaises(QuotaExhausted) as result:
                await complete(events(failure))
            self.assertNotIn("private", str(result.exception))

    async def test_sse_separate_parts_cannot_form_an_action(self):
        async def events():
            for index, text in enumerate(("tap 41", "6 89")):
                yield dict(type="response.output_text.delta", delta=text, content_index=index)
            yield dict(type="response.completed", response=dict(status="completed"))
        with self.assertRaises(ValueError):
            parse(await complete(events()))

    async def test_resample_after_action(self):
        self.reply.side_effect = ["tap 50 60", "done 已完成"]
        await self.run_task()
        self.assertEqual(self.device.commands, [("tap", (50, 60))])
        self.assertEqual(self.reply.call_args.args[0].seq, 2)
        self.assertEqual(self.emit.call_args.kwargs["state"], "done")

    async def test_decision_limit_resets_per_task(self):
        self.reply.return_value = "done 已完成"
        with patch("mobile_anydive.native.controller.changed", return_value=True):
            await self.run_task()
        self.assertEqual(self.reply.await_count, 100)
        self.assertEqual(self.emit.call_args.kwargs["state"], "error")
        self.assertIn("100 次决策上限", self.emit.call_args.kwargs["text"])

        self.reply.reset_mock()
        with patch(
            "mobile_anydive.native.controller.changed", side_effect=[True] * 99 + [False]
        ):
            await self.run_task()
        self.assertEqual(self.reply.await_count, 100)
        self.assertEqual(self.emit.call_args.kwargs["state"], "done")
        self.assertFalse(self.device.commands)

    async def test_action_limit_allows_done_and_resets_per_task(self):
        # The fake device publishes a new frame on every successful swipe.
        with patch(
            "mobile_anydive.native.controller.changed", side_effect=lambda a, b: a is not b
        ):
            self.reply.side_effect = ["swipe up"] * 50 + ["done 已完成"]
            await self.run_task()
            self.assertEqual(len(self.device.commands), 50)
            self.assertEqual(self.emit.call_args.kwargs["state"], "done")

            self.device.commands.clear()
            self.reply.side_effect = ["swipe down"] * 51
            await self.run_task()
            self.assertEqual(self.device.commands, [("swipe", "down")] * 50)
            self.assertEqual(self.emit.call_args.kwargs["state"], "error")
            self.assertIn("50 个动作上限", self.emit.call_args.kwargs["text"])

    async def test_same_frame_no_repeat(self):
        self.device.change = False
        self.reply.return_value = "tap 55 65"
        await self.run_task()
        self.assertEqual(len(self.device.commands), 1)
        self.assertEqual(self.emit.call_args.kwargs["state"], "error")

    async def test_cancel_late_reply(self):
        started = asyncio.Event()

        async def slow(scene, context):
            if context["current_request"] == "new":
                return "done 已完成"
            started.set()
            try:
                await asyncio.sleep(5)
            except asyncio.CancelledError:
                return "tap 50 60"

        self.reply.side_effect = slow
        await self.ctl.start("old")
        await started.wait()
        await self.ctl.start("new")
        await self.ctl.job
        self.assertFalse(self.device.commands)
        self.assertEqual(self.emit.call_args.kwargs["state"], "done")

    async def test_stale_scene(self):
        async def update(frame, context):
            if frame.seq == 1:
                self.device.frame = screen(2)
                return "tap 55 80"
            return "ask 请确认"

        self.reply.side_effect = update
        await self.run_task()
        self.assertFalse(self.device.commands)
        self.assertEqual(self.emit.call_args.kwargs["state"], "ask")

    def test_general_commands(self):
        for line in (
            "swipe left",
            "home",
            "enter",
            "backspace",
            "recents",
            "select_all",
            "type 小明",
            "type 混合 OpenAI，测试123。",
            "type https://example.com/a?x=1&y=2",
            "hold 5 30",
            "tap 210 931",
            "swipe 20 780 20 20 300",
        ):
            self.assertEqual(parse(line)[0], line.split()[0])
        with self.assertRaises(ValueError):
            parse("type text", manual=True)

    async def test_manual_takeover(self):
        self.reply.return_value = "tap 10 20"
        await self.ctl.start("old")
        await self.ctl.manual("swipe 20 780 20 20 300")
        self.assertEqual(self.device.commands, [("swipe", (20, 780, 20, 20, 300))])
        self.assertIsNone(self.ctl.job)

    async def test_voice_interrupt_and_stale_response(self):
        live = Live(self.ctl)
        started = asyncio.Event()

        async def slow(scene, context):
            started.set()
            await asyncio.sleep(30)

        self.reply.side_effect = slow
        await self.ctl.start("old")
        await started.wait()
        await live.handle(dict(type="input_audio_buffer.speech_started", item_id="1"))
        self.assertIsNone(self.ctl.job)
        await live.handle(dict(type="input_audio_buffer.speech_stopped", item_id="1"))
        await live.handle(dict(type="response.created", response={"id": "a"}))
        await live.handle(dict(type="input_audio_buffer.speech_started", item_id="2"))

        def done(i, line):
            return dict(
                type="response.done",
                response=dict(
                    id=i,
                    status="completed",
                    output=[dict(content=[dict(type="output_text", text=line)])],
                ),
            )

        await live.handle(done("a", "TASK superseded"))
        self.assertIsNone(self.ctl.job)
        self.reply.side_effect = None
        self.reply.return_value = "done 好"
        await live.handle(dict(type="input_audio_buffer.speech_stopped", item_id="2"))
        await live.handle(dict(type="response.created", response={"id": "b"}))
        await live.handle(done("b", "TASK 最新请求"))
        await self.ctl.job
        self.assertEqual(self.reply.call_args.args[1]["current_request"], "最新请求")
        self.assertFalse(self.device.commands)
        await live.handle(done("b", "TASK duplicate"))
        self.assertEqual(self.reply.await_count, 2)

    async def test_voice_stop(self):
        live = Live(self.ctl)
        await live.handle(dict(type="input_audio_buffer.speech_started", item_id="i"))
        await live.handle(dict(type="input_audio_buffer.speech_stopped", item_id="i"))
        await live.handle(dict(type="response.created", response={"id": "r"}))
        await live.handle(
            dict(
                type="response.done",
                response=dict(
                    id="r",
                    status="completed",
                    output=[dict(content=[dict(type="output_text", text="STOP")])],
                ),
            )
        )
        self.reply.assert_not_called()
        self.assertEqual(self.emit.call_args.kwargs["state"], "stop")

    async def test_voice_session_timeout(self):
        # Advance the real asyncio timeout to its deadline without waiting ten minutes.
        timer = asyncio.timeout(None)

        async def connect():
            timer.reschedule(asyncio.get_running_loop().time())
            await asyncio.sleep(0)

        self.model.http = MagicMock()
        self.model.proxy = None
        self.model.http.ws_connect.return_value.__aenter__.side_effect = connect
        with patch(
            "mobile_anydive.native.live.asyncio.timeout", return_value=timer
        ) as timeout:
            await Live(self.ctl).run()
        timeout.assert_called_once_with(600)
        self.assertTrue(timer.expired())
        self.emit.assert_awaited_once_with(
            "disconnected", text="语音会话超时，请重新开启"
        )

    async def test_audio_stream(self):
        audio = session_update()["session"]["audio"]["input"]
        self.assertEqual(audio["format"]["rate"], 24000)
        self.assertTrue(audio["turn_detection"]["interrupt_response"])
        ws = SimpleNamespace(send_json=AsyncMock())
        live = Live(self.ctl)
        live.task = asyncio.create_task(live.microphone(ws))
        try:
            for bad in (b"", b"a", bytes(1922)):
                with self.assertRaises(ValueError):
                    live.push(bad)
            live.push(bytes(1920))
            await asyncio.sleep(0)
            self.assertEqual(
                ws.send_json.call_args.args[0]["type"], "input_audio_buffer.append"
            )
            self.assertEqual(len(ws.send_json.call_args.args[0]["audio"]), 2560)
        finally:
            await live.close()

    async def test_frame_gate_and_eviction(self):
        live = Live(self.ctl)
        ws = SimpleNamespace(send_json=AsyncMock())
        # Drive the sender loop deterministically. The second frame has a
        # new sequence number but identical pixels, so it must not be sent.
        changes = iter([(2, 1), (3, 2), (4, 1), (5, 2)])

        async def advance():
            try:
                seq, color = next(changes)
            except StopIteration:
                raise StopAsyncIteration
            self.device.frame = screen(color)
            self.device.frame.seq = seq

        live.activity = SimpleNamespace(wait=advance, clear=lambda: None)
        with self.assertRaises(StopAsyncIteration):
            await live.screens(ws)
        events = [call.args[0] for call in ws.send_json.await_args_list]
        self.assertEqual(len(events), 5)
        self.assertEqual(events[0]["item"]["content"][1]["type"], "input_image")
        self.assertEqual(
            [e["item"]["id"] for e in events[:-1]],
            ["screen_1", "screen_3", "screen_4", "screen_5"],
        )
        self.assertEqual(
            events[-1], dict(type="conversation.item.delete", item_id="screen_1")
        )

    async def test_voice_does_not_act_on_incomplete_response(self):
        live = Live(self.ctl)
        await live.handle(dict(type="input_audio_buffer.speech_started", item_id="1"))
        await live.handle(dict(type="input_audio_buffer.speech_stopped", item_id="1"))
        await live.handle(dict(type="response.created", response={"id": "r"}))
        await live.handle(
            dict(
                type="response.done",
                response=dict(
                    id="r",
                    status="incomplete",
                    output=[
                        dict(content=[dict(type="output_text", text="TASK do this")])
                    ],
                ),
            )
        )
        self.assertIsNone(self.ctl.job)
        self.reply.assert_not_called()

    async def test_stale_frames_are_not_actions(self):
        calls = 0

        async def decide(frame, context):
            nonlocal calls
            calls += 1
            if calls < 13:
                self.device.frame = screen(1 if frame.seq == 2 else 2)
                return "tap 180 180"
            if calls == 13:
                return "tap 180 200"
            return "done 好"

        self.reply.side_effect = decide
        await self.run_task()
        self.assertEqual(self.device.commands, [("tap", (180, 200))])
        self.assertEqual(self.emit.call_args.kwargs["state"], "done")

    async def test_scale_and_last_second_guard(self):
        d = self.device
        d.lock = asyncio.Lock()
        d.width, d.height = 1080, 2400
        d.shell = AsyncMock()
        await Android.act(d, "tap", (216, 480), d.frame, lambda: None)
        d.shell.assert_awaited_once_with("input", "tap", "540", "1200")
        self.assertFalse(
            await Android.act(d, "tap", (216, 480), screen(2), lambda: None)
        )
        self.assertEqual(d.shell.await_count, 1)
