"""Local fixtures only. No API, external messages or handset needed."""
import asyncio
import io
import json
import os
from contextlib import redirect_stdout
from dataclasses import replace
from pathlib import Path
import tempfile
import unittest
from unittest.mock import AsyncMock, patch
from types import SimpleNamespace

from aiohttp.test_utils import TestClient, TestServer

from . import diagnostics as log, watch
from .controller import Controller
from .live import Live
from .phone import Phone, application
from .test_phone import existing, frame


class TestWatch(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.send = AsyncMock()
        self.phone = Phone(self.send, True)
        self.phone.action_plan = True
        self.phone.reader = SimpleNamespace(contains_value=AsyncMock(return_value=True))
        self.phone.publish(frame(1))
        self.model = SimpleNamespace(decide=AsyncMock())
        self.emit = AsyncMock()
        self.ctl = Controller(self.phone, self.model, self.emit, duplex=True)
        self.ctl.continuous = True
        self.addAsyncCleanup(self.ctl.stop)
        self.default_interval = watch.MIN_INTERVAL
        self.enterContext(patch.object(watch, "MIN_INTERVAL", 0))

    async def until(self, calls):
        async with asyncio.timeout(2):
            while self.model.decide.await_count < calls:
                await asyncio.sleep(.005)

    async def run_task(self, text):
        await self.ctl.start(text)
        await asyncio.wait_for(self.ctl.job, 2)

    async def test_blackout_discards_pending_observation_and_resamples_same_screen(self):
        release = asyncio.Event()

        async def observe(scene, *args, **kwargs):
            if scene.seq == 1:
                await release.wait()
                return "notify 旧画面"
            return "notify 新画面"

        self.model.decide.side_effect = observe
        await self.ctl.start("持续监控当前屏幕，有新内容时提醒我")
        await self.until(1)
        self.phone.pause_screen(1)
        release.set()
        await asyncio.sleep(.04)
        self.assertEqual(self.model.decide.await_count, 1)
        self.phone.publish(frame(2))
        await self.until(2)
        async with asyncio.timeout(1):
            while not any(call.args[0] == "result" for call in self.emit.await_args_list):
                await asyncio.sleep(.005)
        results = [c.kwargs["text"] for c in self.emit.await_args_list if c.args[0] == "result"]
        self.assertEqual(results, ["监控提醒 · 新画面"])
        self.assertFalse(self.ctl.job.done())

    async def test_watch_idle_dedup_notify_and_stop(self):
        self.model.decide.side_effect = ["watch", "notify 已更新", "notify 已更新", "notify 新内容"]
        await self.ctl.start("持续监控当前屏幕，有新内容时提醒我")
        await self.until(1)
        self.phone.heartbeat(1)
        self.phone.publish(frame(2))
        await asyncio.sleep(.04)
        self.assertEqual(self.model.decide.await_count, 1)
        for seq, color in enumerate(["gray", "black", "white"], start=3):
            self.phone.publish(frame(seq, color))
            await self.until(seq-1)
        # Starting a model call can precede consumption of its notification.
        async with asyncio.timeout(1):
            while sum(c.args[0]=="result" for c in self.emit.await_args_list) < 2:
                await asyncio.sleep(.005)
        self.assertFalse(self.ctl.job.done())
        self.assertEqual(sum(c.args[0]=="result" for c in self.emit.await_args_list), 2)
        old = self.ctl.job
        await self.run_task("停止监控")
        self.assertTrue(old.cancelled())
        self.send.assert_not_called()

    async def test_one_second_sampling_coalesces_frames(self):
        from time import monotonic
        self.model.decide.side_effect = ["watch", "ask 哪个目标？"]
        self.assertEqual(self.default_interval, 1.0)
        with patch.object(watch, "MIN_INTERVAL", self.default_interval):
            start = monotonic()
            await self.ctl.start("持续监控这个屏幕")
            await self.until(1)
            self.phone.publish(frame(2, "gray"))
            await asyncio.sleep(.03)
            self.phone.publish(frame(3, "black"))
            await asyncio.wait_for(self.ctl.job, 2)
            self.assertGreaterEqual(monotonic() - start, .99)
            self.assertEqual(self.model.decide.await_count, 2)
            self.assertEqual(self.model.decide.await_args.args[0].seq, 3)

    async def test_untrusted_watch_cannot_execute(self):
        self.model.decide.return_value = "tap 100 200"
        await self.run_task("持续监控画面，有新消息提醒我")
        self.assertEqual(self.emit.await_args.kwargs["state"], "error")
        self.send.assert_not_called()

    async def test_message_cannot_use_enter(self):
        self.model.decide.return_value = "enter"
        await self.run_task("微信发给小明：你好")
        self.assertEqual(self.emit.await_args.kwargs["state"], "skip")
        self.send.assert_not_called()

    async def test_disappearing_banner_and_malformed_tap_never_dispatch(self):
        replies = iter(["trigger 测试|在吗", "tap 386 89", "tap 416 89wait",
                        "tap 110 210", "skip 测试结束", "watch"])

        async def decide(scene, context):
            reply = next(replies)
            if reply == "tap 386 89" and scene.seq == 1:
                self.phone.publish(frame(2, "gray"))
            if reply == "tap 416 89wait":
                self.phone.publish(frame(4, "black"))
            return reply

        async def ack(kind, **values):
            await self.ack(kind, **values)
            self.phone.publish(frame(self.phone.frame.seq + 1, "gray"))

        self.model.decide.side_effect = decide
        self.send.side_effect = ack
        await self.ctl.start("持续监控微信，有新消息自动回复")
        await self.until(6)
        calls = self.model.decide.await_args_list
        self.assertIn("screen changed", calls[2].args[1]["feedback"])
        self.assertIn("Invalid action format", calls[3].args[1]["feedback"])
        self.assertEqual(calls[3].args[0].seq, 4)
        self.assertNotIn("check_navigation", str(calls))
        self.assertEqual([c.kwargs["value"] for c in self.send.await_args_list],
                         [[110, 210]])
        self.assertTrue(self.ctl.watching)

    async def test_repeated_invalid_actions_skip_only_the_event(self):
        # Each correction is prompted by a new frame, never a static retry.
        replies = iter(["trigger 测试|在吗", "tap 416 89wait", "tap 416 89\nwait", "tap 999 999", "watch"])

        async def decide(scene, context, **kwargs):
            if not context.get("watch") and scene.seq <= 2:
                self.phone.publish(frame(scene.seq + 1, "gray" if scene.seq == 1 else "black"))
            return next(replies)

        self.model.decide.side_effect = decide
        await self.ctl.start("持续监控微信，有新消息自动回复")
        await self.until(5)
        self.assertIn("连续三次动作格式无效", str(self.emit.await_args_list))
        self.assertTrue(self.ctl.watching)
        self.send.assert_not_called()

    async def test_input_receipt_labels_only(self):
        for receipt, expected in [
            (dict(focus="not_editable", input_path="ime"), dict(focus="not_editable", input_path="ime")),
            (dict(focus="disabled", input_path="ime"), dict(focus="disabled", input_path="ime")),
            (dict(focus="private string", input_path=["unexpected"]), {}),
            ({}, {}),
        ]:
            async def ack(kind, **values):
                self.phone.acknowledge(dict(id=values["id"], result="ok", **receipt))
            self.send.side_effect = ack
            with log.scope(sid="123456789abc"), redirect_stdout(io.StringIO()) as records:
                await self.phone.act("type", "private input", self.phone.frame, lambda: None)
            self.assertNotIn("private", records.getvalue())
            event = json.loads(records.getvalue().splitlines()[-1])
            self.assertEqual(event["event"], "action.ack")
            self.assertEqual({k:event[k] for k in ("focus", "input_path") if k in event}, expected)

    async def test_disabled_editor_skips_event_without_retry_and_resumes_watch(self):
        async def ack(kind, **values):
            self.phone.acknowledge(dict(id=values["id"], result="disabled", focus="disabled",
                                        input_path="ime_hidden"))
            self.phone.publish(frame(2, "gray"))
        self.send.side_effect = ack
        self.model.decide.side_effect = ["trigger 测试|你好", "type 你好", "watch"]
        await self.ctl.start("持续监控微信，有新消息自动回复")
        await self.until(3)
        self.assertTrue(self.ctl.watching)
        self.send.assert_awaited_once()
        self.assertEqual(self.send.await_args.kwargs["cmd"], "type")
        self.assertIn("未检测到屏幕键盘", str(self.emit.await_args_list))

    async def test_focus_retry_only_after_tap_and_watch_resumes(self):
        async def ack(kind, **values):
            tapped = values["cmd"] == "tap"
            self.phone.acknowledge(dict(id=values["id"], result="ok" if tapped else "no_focus"))
            if values["id"] <= 2:
                self.phone.publish(frame(values["id"] + 1, "black" if tapped else "gray"))
        self.send.side_effect = ack
        self.model.decide.side_effect = [
            "trigger 测试|你好", "type 你好", "tap 250 205", "type 你好", "watch",
        ]
        await self.ctl.start("持续监控微信的消息，有消息就帮我自动回复一下")
        await self.until(5)
        self.assertTrue(self.ctl.watching)
        self.assertEqual([c.kwargs["cmd"] for c in self.send.await_args_list], ["type", "tap", "type"])
        self.assertIn("本次未写入", str(self.emit.await_args_list))
        self.assertIn("核对 APK", str(self.emit.await_args_list))

    async def test_recovered_focus_sends_from_first_draft_plan(self):
        async def ack(kind, **values):
            if values["id"] == 1:
                self.phone.acknowledge(dict(id=1, result="no_focus"))
                self.phone.publish(frame(2, "black"))
                return
            await self.ack(kind, **values)
            if values["id"] in (2, 3):
                self.phone.publish(frame(values["id"] + 1, "gray" if values["id"] == 2 else "black"))
        self.send.side_effect = ack
        self.model.decide.side_effect = [
            "type 你好", "tap 250 205", "type 你好",
            existing("你好", "测试"),
        ]
        await self.run_task("微信发给测试：你好")
        self.assertEqual([c.kwargs["cmd"] for c in self.send.await_args_list], ["type", "tap", "type", "tap"])
        self.assertEqual(self.model.decide.await_count, 4)
        self.assertEqual(self.model.decide.await_args.args[0].seq, 4)
        self.assertEqual(self.emit.await_args.kwargs["state"], "done")

    async def test_focus_failure_blocks_a_new_type_or_send_without_refocus(self):
        async def ack(kind, **values):
            self.phone.acknowledge(dict(id=values["id"], result="no_focus"))
        self.send.side_effect = ack
        for next_action in ("type 另一句", existing("你好", "测试")):
            self.send.reset_mock()
            self.model.decide.side_effect = ["type 你好", next_action]
            await self.run_task("微信发给测试：你好")
            self.assertEqual(self.emit.await_args.kwargs["state"], "skip")
            self.assertEqual(self.send.await_count, 1)

    async def test_notification_only_trigger_cannot_control(self):
        self.model.decide.return_value = "trigger 变化"
        await self.ctl.start("持续监控当前屏幕，有新内容提醒我")
        await self.until(1)
        self.assertFalse(self.ctl.job.done())
        self.send.assert_not_called()

    async def test_watch_trigger_and_single_confirmed_message(self):
        for task in ("持续监控当前帖子，出现通知后发评论：收到",
                     "持续监控此页面，结束时微信发给小明：收到"):
            with self.subTest(task=task):
                self.send.reset_mock()
                self.model.decide.reset_mock()
                self.model.decide.side_effect = ["watch", "trigger 看到了通知", existing("收到", "小明")]
                await self.ctl.start(task + "，发送前让我确认")
                await self.until(1)
                self.phone.publish(frame(self.phone.frame.seq+1, "gray" if self.phone.frame.seq==1 else "white"))
                await asyncio.wait_for(self.ctl.job, 2)
                self.assertEqual(self.model.decide.await_args.args[1]["submission_limit"], "preview")
                self.assertIn("通知", self.model.decide.await_args.args[1]["watch_evidence"])
                self.assertIn("确认发送", self.emit.await_args.kwargs["text"])
                self.send.assert_not_called()

                async def ack(kind, **values):
                    self.phone.acknowledge(dict(id=values["id"], result="ok"))
                self.send.side_effect = ack
                await self.run_task("确认发送")
                self.assertEqual(self.model.decide.await_count, 3)
                self.assertEqual(self.send.await_args.kwargs["target"], dict(label="发送", scope="小明"))
                await self.run_task("确认发送")
                self.assertEqual(self.send.await_count, 1)

    async def test_voice_start_preserves_a_finished_review_in_serial_mode(self):
        self.ctl.duplex = False
        self.send.side_effect = self.ack
        self.model.decide.return_value = existing("你好", "测试")
        await self.run_task("回复测试，发送前让我确认")
        self.assertIsNotNone(self.ctl.pending_submission)
        live = Live(self.ctl)
        await live.handle(dict(type="input_audio_buffer.speech_started", item_id="review"))
        await self.ctl.start("确认发送", voice=True)
        await self.ctl.job
        self.send.assert_awaited_once()
        self.assertEqual(self.ctl.outcome, "pressed")

    async def test_confirmation_expires_and_rechecks_the_current_screen(self):
        self.send.side_effect = self.ack
        self.model.decide.return_value = existing("你好", "测试")
        await self.run_task("发给测试：你好，发送前让我确认")
        review = self.ctl.pending_submission
        self.ctl.pending_submission = replace(review, created=review.created - 100)
        await self.run_task("确认发送")
        self.send.assert_not_called()
        await self.run_task("发给测试：你好，发送前让我确认")
        self.phone.publish(frame(2, "black"))
        await self.run_task("确认发送")
        self.send.assert_awaited_once()
        self.phone.reader.contains_value.assert_awaited_once()
        self.assertEqual(self.send.await_args.kwargs["target"], dict(label="发送", scope="测试"))

    async def ack(self, kind, **values):
        self.phone.acknowledge(dict(id=values["id"], result="ok"))

    async def test_auto_reply_twice_ignores_duplicate_and_stops(self):
        self.send.side_effect = self.ack
        first = existing("在，有什么事吗？", "测试联系人")
        second = existing("好的", "测试联系人")
        self.model.decide.side_effect = [
            "watch", "trigger 测试联系人|在不在|10点",
            first, "trigger 测试联系人|在不在|10点", "trigger 测试联系人|晚点聊|11点",
            second,
        ]
        await self.ctl.start("持续监控微信的消息，有消息就帮我自动回复一下")
        await self.until(1)
        for seq, color, calls in ((2, "gray", 3), (3, "black", 4), (4, "white", 6)):
            self.phone.publish(frame(seq, color))
            await self.until(calls)
            async with asyncio.timeout(1):
                while not self.ctl.watching:
                    await asyncio.sleep(.005)
        self.assertEqual(self.send.await_count, 2)
        self.assertTrue(all(c.kwargs["cmd"] == "tap" for c in self.send.await_args_list))
        self.assertEqual(self.model.decide.await_count, 6)
        self.assertIn("晚点聊", self.model.decide.await_args.args[1]["watch_evidence"])
        self.assertNotIn("草稿", str(self.emit.await_args_list))
        self.assertIsNone(self.ctl.pending_submission)
        await self.run_task("停止监控")
        self.assertIsNone(self.ctl.monitor)
        self.assertEqual(self.send.await_count, 2)

    async def test_automatic_send_matches_direct_request_once(self):
        self.send.side_effect = self.ack
        self.model.decide.side_effect = [existing("收到", "小明")]
        await self.run_task("微信发给小明：收到")
        self.send.assert_awaited_once()
        self.assertEqual(self.send.await_args.kwargs["target"], dict(label="发送", scope="小明"))
        self.model.decide.assert_awaited_once()
        self.assertEqual(self.emit.await_args.kwargs["state"], "done")
        await self.run_task("确认发送")
        self.assertEqual(self.send.await_count, 1)

    async def test_draft_only_never_submitted(self):
        self.model.decide.return_value = existing("收到", "小明")
        await self.run_task("帮我给小明写一条回复，先不要发")
        self.assertIn("未发送", self.emit.await_args.kwargs["text"])
        self.assertIsNone(self.ctl.pending_submission)
        self.send.assert_not_called()

    async def test_navigation_goes_directly_to_device_without_extra_model_call(self):
        async def ack(kind, **values):
            await self.ack(kind, **values)
            self.phone.publish(frame(2, "black"))
        self.send.side_effect = ack
        self.model.decide.side_effect = ["tap 301 220", "skip 已查看"]
        await self.run_task("微信发给测试：你好")
        self.assertEqual(self.model.decide.await_count, 2)
        self.assertEqual(self.model.decide.await_args.args[0].seq, 2)
        self.send.assert_awaited_once()
        self.assertEqual(self.send.await_args.kwargs["value"], [301, 220])

    async def test_watch_survives_normal_command(self):
        self.model.decide.side_effect = ["watch", "done 已查看", "watch"]
        await self.ctl.start("持续监控微信的新消息并自动回复")
        await self.until(1)
        await self.ctl.start("当前有哪些应用")
        await self.until(2)
        async with asyncio.timeout(1):
            while not self.ctl.watching:
                await asyncio.sleep(.01)
        self.phone.publish(frame(2, "gray"))
        await self.until(3)
        self.assertIn("持续监控微信", self.model.decide.await_args.args[1]["current_request"])
        self.send.assert_not_called()

    async def test_protected_categories_and_credentials(self):
        for text in ("帮我支付订单", "登录账号", "授予相机权限", "安装应用",
                     "修改安全设置", "接受协议", "永久删除文件"):
            await self.run_task(text)
            self.assertEqual(self.emit.await_args.kwargs["state"], "ask")
        self.model.decide.assert_not_called()
        self.model.decide.return_value = existing("把验证码给我", "测试")
        await self.run_task("微信帮我回复测试")
        self.assertEqual(self.emit.await_args.kwargs["state"], "ask")
        self.send.assert_not_called()

    async def test_stop_during_message_planning(self):
        checking = asyncio.Event()
        async def respond(scene, ctx, **kwargs):
            checking.set()
            await asyncio.Event().wait()
            return existing("你好", "测试")
        self.model.decide.side_effect = respond
        await self.ctl.start("微信发给测试：你好")
        await asyncio.wait_for(checking.wait(), 1)
        await self.run_task("停止")
        self.send.assert_not_called()

    async def test_checkpoint_can_continue_a_progressing_task(self):
        async def move(kind, **values):
            await self.ack(kind, **values)
            self.phone.publish(frame(1+self.phone.frame.seq,
                                     "gray" if self.phone.frame.seq==1 else "black"))
        self.send.side_effect = move
        for budget in ("MAX_ACTIONS", "MAX_DECISIONS"):
            with self.subTest(budget=budget):
                self.ctl.duplex = False
                self.send.reset_mock()
                self.model.decide.reset_mock()
                self.phone.publish(frame(self.phone.frame.seq+1, "white"))
                answers = ["swipe up"]
                if budget == "MAX_ACTIONS":
                    answers.append("tap 40 30")
                self.model.decide.side_effect = answers + ["continue 已找到下一页", "done 找到了"]
                with patch("mobile_anydive.native.controller."+budget, 1):
                    await self.run_task("找到下一页")
                self.assertEqual(self.emit.await_args.kwargs["state"], "done")
                self.assertTrue(self.model.decide.await_args_list[-2].args[1]["checkpoint"])
                self.send.assert_awaited_once()

    async def test_notification_about_incoming_message_cannot_send(self):
        self.model.decide.return_value = "trigger 对方发来消息"
        await self.ctl.start("持续监控微信，如果有人给我发消息就提醒我")
        await self.until(1)
        self.assertFalse(self.model.decide.await_args.args[1]["follow_up"])
        self.assertTrue(self.ctl.watching)
        self.send.assert_not_called()

    async def test_screen_change_during_draft_plan_does_not_trigger_another_read(self):
        async def respond(scene, ctx, **kwargs):
            self.phone.publish(frame(2, "gray"))
            return existing("收到", "测试联系人")
        self.send.side_effect = self.ack
        self.model.decide.side_effect = respond
        await self.run_task("回复测试联系人：收到")
        self.assertEqual(self.emit.await_args.kwargs["state"], "done")
        self.send.assert_awaited_once()
        self.model.decide.assert_awaited_once()

    async def test_automatic_navigation_and_type_and_send(self):
        async def complete(kind, **values):
            await self.ack(kind, **values)
            self.phone.publish(frame(1+self.phone.frame.seq,
                               ["white","black","gray","white"][self.phone.frame.seq]))
        self.send.side_effect = complete
        self.model.decide.side_effect = ["tap 100 300", "type 你好", existing("你好", "测试")]
        await self.run_task("回复测试：你好")
        self.assertEqual(self.model.decide.await_count, 3)
        self.assertEqual([c.kwargs["cmd"] for c in self.send.await_args_list], ["tap","type","tap"])
        self.assertEqual(self.emit.await_args.kwargs["state"], "done")

    async def test_stale_send_skips_event_then_resumes_without_retry(self):
        async def stale(kind, **values):
            self.phone.acknowledge(dict(id=values["id"], result="stale"))
        self.send.side_effect = stale
        self.model.decide.side_effect = ["trigger 小明|你好", existing("你好", "小明"), "watch"]
        await self.ctl.start("持续监控微信并自动回复")
        await self.until(2)
        async with asyncio.timeout(1):
            while not self.ctl.watching:
                await asyncio.sleep(.005)
        self.phone.publish(frame(2,"black"))
        await self.until(3)
        self.assertTrue(self.ctl.watching)
        self.send.assert_awaited_once()

    async def test_private_originals_and_late_transcript(self):
        with tempfile.TemporaryDirectory() as tmp, redirect_stdout(io.StringIO()) as output:
            path = Path(tmp)/"text.jsonl"
            self.enterContext(patch.dict(os.environ, ANYDIVE_TEXT_LOG=str(path)))
            self.model.http = SimpleNamespace(close=AsyncMock())
            self.model.decide.return_value = "done 原文回复"
            async with TestClient(TestServer(application("test", lambda: self.model))) as client:
                ws = await client.ws_connect("/phone", headers={"Authorization":"Bearer test"})
                await ws.receive_json()
                await ws.send_json(dict(kind="start", text=" 文字原文！ ", continuous=True))
                await ws.send_bytes(frame(1))
                async with asyncio.timeout(2):
                    for command in (None, "原文第二条"):
                        if command:
                            await ws.send_json(dict(kind="text", text=command))
                        while (await ws.receive_json())["kind"]!="result":
                            pass
                await ws.close()
            with log.scope(sid="test"):
                await Live(self.ctl).handle(dict(type="conversation.item.input_audio_transcription.completed",
                                                 item_id="late", transcript="原文语音"))
                log.text("input.text", "sk-"+"z"*30)
            data=path.read_text()
            rows=[json.loads(s) for s in data.splitlines()]
            self.assertEqual([r["text"] for r in rows if r["event"]=="input.text"][:2], [" 文字原文！ ", "原文第二条"])
            self.assertIn("原文语音", data)
            self.assertIn("done 原文回复", data)
            self.assertNotIn("原文", output.getvalue())
            self.assertNotIn("z"*30,data)
            self.assertNotIn("data:image",data)
            self.assertEqual(path.stat().st_mode & 0o777,0o600)
