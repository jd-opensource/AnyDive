"""Exercise the private trace with generated frames and a local HTTP endpoint."""

import asyncio
from contextlib import redirect_stdout
from io import StringIO
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import AsyncMock, MagicMock, patch

from aiohttp import web
from aiohttp.test_utils import TestServer

from ..models import Models
from . import diagnostics as log, watch
from .controller import Controller
from .live import Live, session_update
from .model import OpenAI
from .phone import Phone
from .test_phone import frame


class TestRequestHistory(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        base = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.folder = base / "screenshots"
        self.trace = base / "text.jsonl"
        self.enterContext(patch.dict(os.environ, ANYDIVE_TEXT_LOG=str(self.trace),
                                     ANYDIVE_FRAME_DIR=str(self.folder)))
        self.output = self.enterContext(redirect_stdout(StringIO()))
        self.phone = Phone(AsyncMock(), True)
        self.phone.publish(frame(1))
        self.enterContext(log.scope(sid="aaaaaaaaaaaa", task=7))

    def records(self):
        return list(map(json.loads, self.trace.read_text().splitlines()))

    async def test_roll_over_sessions_and_reuse_context(self):
        self.folder.mkdir(mode=0o700)
        (self.folder / "unrelated.txt").write_text("preserve me")
        for index in range(1, 24):
            with log.scope(sid="aaaaaaaaaaaa" if index <= 14 else "bbbbbbbbbbbb"):
                if index != 1:
                    self.phone.publish(frame(index))
                if index == 5:
                    reused = self.phone.frame
                log.text("input.text", f"测试 {index}")
                log.submitted("model.sent", [self.phone.frame], model="test")
                self.assertLessEqual(len(list(self.folder.glob("*.jpg"))), 20)
        log.submitted("voice.frame", [reused], model="voice")
        for index in (24, 25):
            self.phone.publish(frame(index))
            log.submitted("model.sent", [self.phone.frame], model="test")
        files = list(self.folder.glob("*.jpg"))
        self.assertEqual(len(files), 20)
        self.assertEqual((self.folder / "aaaaaaaaaaaa-f5.jpg").read_bytes(), reused.jpeg)
        self.assertFalse((self.folder / "aaaaaaaaaaaa-f6.jpg").exists())
        self.assertTrue((self.folder / "unrelated.txt").exists())
        self.assertTrue(all(f.stat().st_mode & 0o777 == 0o600 for f in files))
        self.assertEqual([r["text"] for r in self.records() if r["event"] == "input.text"],
                         [f"测试 {i}" for i in range(1, 24)])
        self.assertNotIn("data:image", self.trace.read_text())
        self.assertNotIn("测试", self.output.getvalue())

    async def test_interrupted_utterance_uses_selected_model_and_no_history(self):
        model = OpenAI("local-placeholder", Models(vision="test-vision"))
        self.addAsyncCleanup(model.http.close)
        text = "跟小刘聊天，说早上好"
        with patch.object(model, "request_text", new_callable=AsyncMock) as send:
            send.return_value = "REQUEST"
            self.assertFalse(await model.review_utterance("确认发送"))
            send.assert_not_awaited()
            self.assertTrue(await model.review_utterance(text))
            data = send.await_args.args[0]
            self.assertEqual(data["model"], "test-vision")
            self.assertEqual(data["input"], text)
            self.assertFalse(data["store"])
            self.assertNotIn("reasoning", data)
            send.return_value = "REQUEST extra"
            self.assertFalse(await model.review_utterance(text))

    async def test_real_transport_and_realtime_share_images(self):
        async def respond(request):
            await request.json()
            return web.Response(content_type="text/event-stream", text=(
                'data: {"type":"response.output_text.delta","delta":"watch 暂无通知"}\n\n'
                'data: {"type":"response.completed","response":{"status":"completed"}}\n\n'))
        app = web.Application()
        app.router.add_post("/responses", respond)
        server = TestServer(app)
        await server.start_server()
        self.addAsyncCleanup(server.close)
        model = OpenAI("local-placeholder")
        model.proxy = None
        self.addAsyncCleanup(model.http.close)
        previous = self.phone.frame
        self.phone.publish(frame(2, "gray"))
        sent = MagicMock()
        with patch("mobile_anydive.native.model.BASE", str(server.make_url("/")).rstrip("/")):
            result = await log.decide(model, self.phone.frame,
                                      dict(current_request="等待通知", watch=True, past_frames=[previous]),
                                      number=2, origin="watch", on_sent=sent)
        self.assertEqual(result, "watch 暂无通知")
        sent.assert_called_once()
        ctl = Controller(self.phone, model, AsyncMock())
        ws = MagicMock()
        ws.send_json = AsyncMock()
        stream = asyncio.create_task(Live(ctl).screens(ws))
        async with asyncio.timeout(2):
            while not any(row["event"] == "voice.frame" for row in self.records()):
                await asyncio.sleep(.01)
        stream.cancel()
        await asyncio.gather(stream, return_exceptions=True)
        rows = {r["event"]: r for r in self.records()}
        self.assertIn("等待通知", rows["model.request"]["text"])
        self.assertEqual(rows["model.sent"]["request"], 2)
        self.assertEqual(rows["model.sent"]["images"][1]["file"], rows["voice.frame"]["images"][0]["file"])
        self.assertEqual(len(list(self.folder.glob("*.jpg"))), 2)
        self.assertNotIn("local-placeholder", self.trace.read_text())

    async def test_server_model_overrides_apply_to_phone_and_voice(self):
        models = Models(vision="visual-test", realtime="voice-test", transcription="text-test")
        model = OpenAI("local-placeholder", models)
        model.fast_demo = model.unified = True
        self.addAsyncCleanup(model.http.close)
        with patch("mobile_anydive.native.model.RequestBody") as body, \
                patch.object(model.http, "post", side_effect=ConnectionError()):
            with self.assertRaises(ConnectionError):
                await model.decide(self.phone.frame, dict(current_request="测试", action_plan=True))
        data = body.call_args.args[0]
        self.assertEqual(data["model"], models.vision)
        self.assertNotIn("reasoning", data)
        session = session_update(models)["session"]
        self.assertEqual(session["audio"]["input"]["transcription"]["model"], models.transcription)
        self.assertNotIn("reasoning", session)

    async def test_demo_sends_one_frame_only_for_ordinary_planning(self):
        model = OpenAI("local-placeholder")
        model.unified = model.fast_demo = True
        self.addAsyncCleanup(model.http.close)
        previous = self.phone.frame
        self.phone.publish(frame(2, "gray"))
        with patch.object(model.http, "post", side_effect=ConnectionError()):
            for extra in ({}, {"watch": True}, {"submission_limit": "preview"}):
                with self.assertRaises(ConnectionError):
                    await model.decide(self.phone.frame, dict(
                        current_request="测试", action_plan=True, past_frames=[previous], **extra))
        requests = [row for row in self.records() if row["event"] == "model.request"]
        self.assertEqual([row["frames"] for row in requests], [[2], [1, 2], [1, 2]])
        self.assertIn("keyboard action", requests[0]["instructions"])
        self.assertNotIn("keyboard action", requests[-1]["instructions"])

    async def test_only_exact_duplicates_dropped_from_android_plans(self):
        model = OpenAI("local-placeholder")
        self.addAsyncCleanup(model.http.close)
        first = self.phone.frame
        self.phone.publish(frame(2))
        self.assertEqual(first.jpeg, self.phone.frame.jpeg)
        context = dict(current_request="测试", action_plan=True, past_frames=[first])
        with patch.object(model, "request_text", new=AsyncMock(return_value="wait")) as send:
            for extra in ({}, {"watch": True}, {"checkpoint": True}):
                await model.decide(self.phone.frame, {**context, **extra})
            self.phone.publish(frame(3, "gray"))
            await model.decide(self.phone.frame, context)
        inputs = [c.args[0]["input"][0]["content"] for c in send.await_args_list]
        self.assertEqual([sum(p["type"] == "input_image" for p in parts) for parts in inputs],
                         [1, 2, 2, 2])
        self.assertEqual([row["frames"] for row in self.records() if row["event"] == "model.request"],
                         [[2], [1, 2], [1, 2], [1, 3]])
        self.assertEqual(context["past_frames"], [first])

    async def test_no_request_write_no_screenshot(self):
        model = OpenAI("local-placeholder")
        self.addAsyncCleanup(model.http.close)
        with patch.object(model.http, "post", side_effect=ConnectionError()):
            with self.assertRaises(ConnectionError):
                await log.decide(model, self.phone.frame, dict(current_request="无法连接"),
                                 number=1, origin="plan")
        self.assertFalse(self.folder.exists())
        self.assertIn("无法连接", self.trace.read_text())
        self.assertEqual(self.records()[-1]["event"], "model.error")

    async def test_opt_out_and_unsafe_destination(self):
        with patch.dict(os.environ, ANYDIVE_FRAME_DIR=""):
            log.submitted("voice.frame", [self.phone.frame], model="test")
        self.assertFalse(self.folder.exists())
        self.folder.symlink_to(self.trace.parent, target_is_directory=True)
        log.submitted("model.sent", [self.phone.frame], model="test")
        self.assertFalse(list(self.folder.glob("*.jpg")))
        self.assertIsNone(self.records()[-1]["images"][0]["file"])
        self.assertIn("trace.error", self.output.getvalue())

    async def test_wait_progress_and_voice_timeout_preserve_watch(self):
        model = MagicMock()
        model.decide = AsyncMock(return_value="watch 暂无通知")
        model.http.ws_connect.return_value.__aenter__.side_effect = asyncio.TimeoutError()
        emit = AsyncMock()
        ctl = Controller(self.phone, model, emit, duplex=True)
        self.addAsyncCleanup(ctl.stop)
        ctl.continuous = True
        with patch.object(watch, "IDLE_REPORT", .04):
            await ctl.start("监控微信，有新消息时提醒我")
            async with asyncio.timeout(1):
                while not any("未见画面变化" in c.kwargs.get("text", "") for c in emit.await_args_list):
                    await asyncio.sleep(.01)
            live = Live(ctl)
            live.continuous = True
            await live.run()
            self.assertTrue(ctl.watching)
            self.assertFalse(ctl.job.done())
            model.decide.assert_awaited_once()
            await ctl.stop()
            self.assertFalse(ctl.watching)
