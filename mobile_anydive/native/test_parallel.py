"""Deterministic concurrency tests. The only device is an in-memory phone."""
import asyncio
from contextlib import redirect_stdout
import io
import json
import os
import struct
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, patch

from PIL import Image, ImageDraw

from . import diagnostics as log, watch, safety
from .live import Live, task_text
from .parallel import ParallelSession
from .phone import Phone
from .test_phone import existing, frame, submission, video_frame


def chat_frame(seq, *, width=432, text=True, button=True, moved=False, different_chat=False,
               scroll=None, changed_message=False):
    # Synthetic handset screenshot, no real messages or contact names.
    image = Image.new("RGB", (width, 960), "white")
    draw = ImageDraw.Draw(image)
    left = width - 432
    if different_chat:
        draw.rectangle((left+120, 50, left+240, 66), fill="black")
    if scroll is not None:
        # Fractional line heights in a rescaled Fold 4 capture. The bubbles
        # move as a group, the floating toolbar and chat header stay fixed.
        chat = Image.new("RGB", (864, 870), "#ededed")
        ticks = ImageDraw.Draw(chat)
        for i, y in enumerate((106, 243, 352, 525, 695, 796)):
            y -= round(2 * scroll)
            x = 30 if i % 2 else 320
            ticks.rounded_rectangle((x, y, x+365, y+74), radius=8, fill="white")
            if changed_message and i == 3:
                ticks.rectangle((x+70, y+13, x+260, y+55), fill="black")
            for j in range(12 + i):
                ticks.rectangle((x+14+18*j, y+20, x+22+18*j, y+44+i), fill="black")
        image.paste(chat.resize((432, 435), Image.Resampling.LANCZOS), (left, 96))
        draw.ellipse((width-65, 370, width-8, 427), fill="blue")
        draw.rectangle((left, 535-scroll, width, 600), fill="#f6f6f6")
        if scroll:
            draw.rectangle((left+68, 540, left+260, 550), fill="black")
    if text:
        draw.rectangle((left+120, 561, left+195, 572), fill="black")
    if button:
        x = 826 if width == 864 else 385
        y = 450 if moved else 570
        draw.rounded_rectangle((x-25, y-16, x+25, y+16), radius=4, fill=(7,193,96))
        draw.rectangle((x-10, y-4, x+10, y+4), fill="white")
    buf = io.BytesIO()
    image.save(buf, "JPEG", quality=86)
    return b"F" + struct.pack(">Q", seq) + buf.getvalue()


class TestParallel(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.send = AsyncMock(side_effect=self.ack)
        self.phone = Phone(self.send, True)
        self.phone.action_plan = True
        self.phone.reader = SimpleNamespace(contains_value=AsyncMock(return_value=True))
        self.phone.publish(frame(1))
        self.model = SimpleNamespace(decide=AsyncMock())
        self.emit = AsyncMock()
        self.ctl = ParallelSession(self.phone, self.model, self.emit)
        self.addAsyncCleanup(self.ctl.stop)
        self.enterContext(patch.object(watch, "MIN_INTERVAL", 0))

    def change(self):
        n = self.phone.frame.seq + 1
        self.phone.publish(frame(n, "gray" if n % 2 == 0 else "black"))

    async def ack(self, kind, **data):
        self.phone.acknowledge(dict(id=data["id"], result="ok"))
        self.change()

    async def until(self, condition):
        async with asyncio.timeout(2):
            while not condition():
                await asyncio.sleep(.003)

    async def drain(self):
        await self.until(lambda: self.ctl.worker is None)

    @property
    def sent(self):
        return [call.kwargs["cmd"] for call in self.send.await_args_list]

    async def test_prefetch_while_first_checks_result(self):
        checking, second, release = asyncio.Event(), asyncio.Event(), asyncio.Event()

        async def decide(scene, ctx, **kw):
            if ctx["current_request"] == "打开抽屉":
                if scene.seq == 1:
                    return "tap 50 100"
                checking.set()
                await release.wait()
                return "done 已打开"
            second.set()
            return "tap 120 240" if scene.seq == 2 else "done 好了"

        self.model.decide.side_effect = decide
        await self.ctl.start("打开抽屉")
        await self.until(checking.is_set)
        await Live(self.ctl).typed("选中第二项")
        await self.until(second.is_set)
        self.assertEqual(self.sent, ["tap"])
        release.set()
        await self.drain()
        self.assertEqual(self.sent, ["tap", "tap"])
        self.assertEqual(self.model.decide.await_count, 4)
        self.assertEqual(self.model.decide.await_args_list[2].args[1]["recent_actions"], [])
        self.assertEqual([c.kwargs["id"] for c in self.send.await_args_list], [1, 2])

    async def test_prefetched_coordinates_invalid_after_first_action(self):
        gate = asyncio.Event()

        async def decide(scene, ctx, **kw):
            if ctx["current_request"] == "第一条" and scene.seq == 1:
                await gate.wait()
                return "home"
            if ctx["current_request"] == "第二条" and scene.seq == 1:
                return "tap 210 320"
            return "done 已完成"

        self.model.decide.side_effect = decide
        await self.ctl.start("第一条")
        await self.ctl.start("第二条", voice=True)
        await self.until(lambda: self.model.decide.await_count >= 2)
        gate.set()
        await self.drain()
        self.assertEqual(self.sent, ["home"])
        self.assertTrue(any(c.args[0].seq == 2 and c.args[1]["current_request"] == "第二条"
                            for c in self.model.decide.await_args_list))

    async def test_bounded_ordered_monitor_and_parallel_ordinary(self):
        release, observed = asyncio.Event(), asyncio.Event()

        async def decide(scene, ctx, **kw):
            if ctx.get("watch"):
                if scene.seq == 1:
                    await release.wait()
                return f"notify 来自画面{scene.seq}"
            observed.set()
            return "done 已查看"

        self.model.decide.side_effect = decide
        await self.ctl.start("持续监控画面，提醒我")
        await self.until(lambda: self.model.decide.await_count == 1)
        self.change()
        await self.until(lambda: self.model.decide.await_count == 2)
        self.change()
        self.phone.publish(frame(4, "white"))
        await self.ctl.start("看下当前页面", voice=True)
        await self.until(observed.is_set)
        await self.drain()
        self.assertEqual(self.model.decide.await_count, 3)
        self.assertNotIn("来自画面", str(self.emit.await_args_list))
        release.set()
        await self.until(lambda: "来自画面4" in str(self.emit.await_args_list))
        notifications = [c.kwargs["text"][-1] for c in self.emit.await_args_list
                         if "来自画面" in c.kwargs.get("text", "")]
        self.assertEqual(notifications, ["1", "2", "4"])
        self.assertTrue(self.ctl.watching)
        self.send.assert_not_called()

    async def test_one_plan_types_and_sends_on_inner_and_outer_displays(self):
        for width in (432, 864):
            with self.subTest(width=width):
                self.phone = self.ctl.device = Phone(self.send, True)
                self.phone.action_plan = True
                self.phone.publish(chat_frame(1, width=width, text=False, button=False))
                self.send.reset_mock()
                self.model.decide.reset_mock()

                async def ack(kind, **kw):
                    self.phone.acknowledge(dict(id=kw["id"], result="ok"))
                    if kw["cmd"] == "type":
                        self.phone.publish(chat_frame(2, width=width, button=False))

                self.send.side_effect = ack
                self.model.decide.side_effect = [submission("在的，怎么了？")]
                await self.ctl.start("微信发给测试：在的，怎么了？")
                await self.until(lambda: self.phone.frame.seq == 2)

                await self.drain()
                self.assertEqual(self.sent, ["type", "tap"])
                self.assertEqual(self.send.await_args_list[0].kwargs["value"], "在的，怎么了？")
                self.assertEqual(self.send.await_args.kwargs["frame"], 2)
                self.assertIsNone(self.send.await_args.kwargs["value"])
                self.assertEqual(self.send.await_args.kwargs["target"]["relation"], "right_of_editor")
                self.model.decide.assert_awaited_once()

    async def test_plan_sends_semantic_target_independent_of_captured_pixels(self):
        for change in (dict(button=False), dict(moved=True), dict(different_chat=True), dict(text=False)):
            with self.subTest(change=change):
                self.phone = self.ctl.device = Phone(self.send, True)
                self.phone.action_plan = True
                self.phone.publish(chat_frame(1, text=False, button=False))
                self.send.reset_mock()
                self.model.decide.reset_mock()

                async def ack(kind, **kw):
                    self.phone.acknowledge(dict(id=kw["id"], result="ok"))
                    if kw["cmd"] == "type":
                        self.phone.publish(chat_frame(2, **change))

                self.send.side_effect = ack
                self.model.decide.side_effect = [submission("你好", "测试")]
                await self.ctl.start("微信发给测试：你好")
                await self.drain()
                self.assertEqual(self.sent, ["type", "tap"])
                self.assertIsNone(self.send.await_args.kwargs["value"])
                self.assertEqual(self.send.await_args.kwargs["target"]["label"], "发送")
                self.model.decide.assert_awaited_once()
                self.assertEqual(self.emit.await_args.kwargs["state"], "done")

    async def test_multiline_editor_does_not_trigger_second_plan(self):
        for shift, change in ((20.5, {}), (41, {}), (21, {"different_chat": True}),
                              (21, {"changed_message": True})):
            with self.subTest(shift=shift, change=change):
                self.phone = self.ctl.device = Phone(self.send, True)
                self.phone.action_plan = True
                self.phone.publish(chat_frame(1, width=864, text=False, button=False, scroll=0))
                self.send.reset_mock()
                self.model.decide.reset_mock()

                async def ack(kind, **kw):
                    self.phone.acknowledge(dict(id=kw["id"], result="ok"))
                    if kw["cmd"] == "type":
                        self.phone.publish(chat_frame(2, width=864, scroll=shift, **change))

                self.send.side_effect = ack
                self.model.decide.side_effect = [submission("这条较长的回复在手机上会自动换到第二行", "测试")]
                await self.ctl.start("请用微信回复测试")
                await self.drain()
                self.assertEqual(self.sent, ["type", "tap"])
                self.assertIsNone(self.send.await_args.kwargs["value"])
                self.assertEqual(self.send.await_args.kwargs["target"]["label"], "发送")
                self.model.decide.assert_awaited_once()

    async def test_conversation_intent_and_short_followup_use_the_same_plan(self):
        self.phone.unified = True
        for request in ("打开微信，和甲聊天", "直接聊", "和甲打个招呼", "帮我给甲发消息"):
            with self.subTest(request=request):
                self.send.reset_mock()
                self.model.decide.reset_mock()
                self.model.decide.return_value = submission("你好", "甲")
                await self.ctl.start(request)
                await self.drain()
                self.assertEqual(self.sent, ["type", "tap"])
                self.model.decide.assert_awaited_once()
                ctx = self.model.decide.await_args.args[1]
                self.assertTrue(ctx["action_plan"])
                self.assertEqual(ctx["submission_limit"], "automatic")
                if request == "直接聊":
                    self.assertEqual(ctx["previous_requests"][-1], "打开微信，和甲聊天")

    async def test_read_only_request_cannot_inherit_or_issue_a_submission(self):
        self.phone.unified = True
        self.ctl.requests.append("回复甲")
        for request in ("只看一下甲的回复", "帮我看看发送按钮在哪", "只提醒我", "回复甲，先不要发送"):
            with self.subTest(request=request):
                self.model.decide.return_value = submission("你好", "甲")
                await self.ctl.start(request)
                await self.drain()
                self.assertEqual(self.sent, [])
                self.assertIsNone(self.ctl.pending_submission)
                self.assertEqual(self.emit.await_args.kwargs["state"], "skip")

    async def test_spoken_send_existing_draft_skips_typing_and_old_history(self):
        for text in ("发出去", "发出去吧", "请帮我发送", "把这条消息发出去"):
            with self.subTest(text=text):
                self.send.reset_mock()
                self.model.decide.reset_mock()
                self.model.decide.side_effect = [existing("你好", "测试")]
                self.phone.publish(chat_frame(self.phone.frame.seq + 1))
                await self.ctl.start(text, voice=True)
                await self.drain()
                self.model.decide.assert_awaited_once()
                ctx = self.model.decide.await_args.args[1]
                self.assertEqual(ctx["submission_limit"], "existing")
                self.assertTrue(ctx["action_plan"])
                self.assertEqual(ctx["recent_actions"], [])
                self.assertEqual(self.sent, ["tap"])

    async def test_send_existing_draft_does_not_hold_queue_or_type_on_wait(self):
        async def decide(scene, ctx, **kw):
            return "wait" if ctx.get("submission_limit") == "existing" else "done 已查看"
        self.model.decide.side_effect = decide
        await self.ctl.start("发出去", voice=True)
        await self.ctl.start("读一下屏幕")
        await self.drain()
        self.assertIn("已查看", str(self.emit.await_args_list))
        self.assertEqual(self.model.decide.await_count, 2)
        self.assertEqual(self.sent, [])

    async def test_monitored_reply_survives_blackout_after_opening_notification(self):
        launched = asyncio.Event()

        async def decide(scene, ctx, **kw):
            if ctx.get("watch"):
                return "trigger 测试|你好|12点" if scene.seq == 1 else "watch"
            if scene.seq == 1:
                return "tap 208 88"
            return submission("你好", "测试")

        async def ack(kind, **kw):
            self.phone.acknowledge(dict(id=kw["id"], result="ok"))
            if kw["id"] == 1:
                self.phone.pause_screen(1)
                launched.set()
            elif kw["cmd"] == "type":
                self.phone.publish(chat_frame(3))

        self.model.decide.side_effect = decide
        self.send.side_effect = ack
        goal = "持续监控微信，新消息帮我自动回复"
        await self.ctl.start(goal)
        await self.until(launched.is_set)
        await asyncio.sleep(.05)
        self.assertEqual(self.sent, ["tap"])
        self.phone.publish(chat_frame(2, text=False))
        await self.until(lambda: self.ctl.observers.get(goal) and self.ctl.observers[goal].outcomes)
        await self.drain()
        self.assertEqual(self.sent, ["tap", "type", "tap"])
        self.assertEqual([c.kwargs["frame"] for c in self.send.await_args_list], [1, 2, 3])
        self.assertTrue(self.ctl.watching)
        self.assertEqual(self.ctl.observers[goal].outcomes[-1]["outcome"], "pressed")

    async def test_monitored_reply_uses_one_plan_and_keeps_watching(self):
        plans = []

        async def decide(scene, ctx, **kw):
            if ctx.get("watch"):
                return "trigger 测试|你好|12点" if scene.seq == 1 else "watch"
            plans.append(ctx)
            return submission("你好", "测试")

        async def ack(kind, **kw):
            self.phone.acknowledge(dict(id=kw["id"], result="ok"))
            if kw["cmd"] == "type":
                self.phone.publish(chat_frame(2))

        self.model.decide.side_effect = decide
        self.send.side_effect = ack
        goal = "持续监控微信，新消息帮我自动回复"
        await self.ctl.start(goal)
        await self.until(lambda: self.ctl.observers.get(goal) and self.ctl.observers[goal].outcomes)
        await self.drain()
        self.assertEqual(len(plans), 1)
        self.assertTrue(plans[0]["action_plan"])
        self.assertEqual(self.sent, ["type", "tap"])
        self.assertTrue(self.ctl.watching)
        self.assertEqual(self.ctl.observers[goal].outcomes[-1]["outcome"], "pressed")

    async def test_plan_failed_input_never_taps(self):
        async def ack(kind, **kw):
            self.phone.acknowledge(dict(id=kw["id"], result="edit_failed"))
        self.send.side_effect = ack
        self.model.decide.side_effect = [submission("你好", "测试")]
        await self.ctl.start("微信发给测试：你好")
        await self.drain()
        self.assertEqual(self.sent, ["type"])
        self.model.decide.assert_awaited_once()

    async def test_stop_while_resolving_target_cancels_before_click(self):
        async def ack(kind, **kw):
            if kind == "cancel_target":
                self.phone.acknowledge(dict(id=kw["id"], result="stale"))
            elif kw["cmd"] == "type":
                self.phone.acknowledge(dict(id=kw["id"], result="ok"))
        self.send.side_effect = ack
        self.model.decide.side_effect = [submission()]
        await self.ctl.start("微信发给测试：你好")
        await self.until(lambda: self.send.await_count == 2)
        await self.ctl.start("停止")
        await self.drain()
        self.assertEqual(self.send.await_args.args, ("cancel_target",))
        self.assertEqual(self.send.await_args.kwargs["id"], 2)
        self.assertIsNone(self.phone.pending)

    async def test_preview_and_draft_only_keep_plans_and_never_submit(self):
        for intent, effects in (("发送前让我确认", ["type"]), ("只写草稿，先不要发", [])):
            self.send.reset_mock()
            self.model.decide.side_effect = [submission("你好", "测试")]
            await self.ctl.start("微信发给测试：你好，" + intent)
            await self.drain()
            self.assertEqual(self.sent, effects)
            self.assertTrue(self.model.decide.await_args.args[1]["action_plan"])

    async def test_navigation_on_video_does_not_check_target_pixels(self):
        for fixed in (True, False):
            self.phone = self.ctl.device = Phone(self.send, True)
            for seq in range(1, 4):
                self.phone.publish(video_frame(seq))
            self.send.reset_mock()
            self.model.decide.reset_mock()

            async def decide(scene, ctx, **kw):
                if scene.seq == 3:
                    self.phone.publish(video_frame(4, button=fixed))
                    return "tap 736 864"
                return "skip 已检查"

            async def ack(kind, **data):
                self.phone.acknowledge(dict(id=data["id"], result="ok"))
                self.phone.publish(video_frame(5))

            self.send.side_effect = ack
            self.model.decide.side_effect = decide
            await self.ctl.start("帮我回复微信消息")
            await self.drain()
            self.assertEqual(self.sent, ["tap"])
            self.assertEqual(self.model.decide.await_count, 2)
            self.assertEqual(self.send.await_args.kwargs["frame"], 4)

    async def test_one_background_read_during_reply_then_restore_overlap(self):
        reply, reader = asyncio.Event(), asyncio.Event()
        reads = []

        async def decide(scene, ctx, **kw):
            if ctx.get("watch"):
                reads.append(scene.seq)
                if scene.seq == 1:
                    return "trigger 测试|你好|下午"
                if scene.seq == 2:
                    await reader.wait()
                return "watch"
            await reply.wait()
            return "skip 未核实"

        self.model.decide.side_effect = decide
        task = "持续监控微信并自动回复"
        await self.ctl.start(task)
        await self.until(lambda: self.ctl.current is not None)
        self.change()
        await self.until(lambda: reads == [1, 2])
        self.change()
        await asyncio.sleep(.05)
        self.assertEqual(reads, [1, 2])
        reply.set()
        await self.drain()
        self.assertFalse(self.ctl.observers[task].responding)
        reader.set()
        await self.until(lambda: reads == [1, 2, 3])

    async def test_type_uses_only_next_normal_plan(self):
        self.model.decide.side_effect = ["type 你好", existing("你好", "测试")]
        await self.ctl.start("微信发给测试：你好")
        await self.drain()
        self.assertEqual(self.sent, ["type", "tap"])
        self.assertEqual(self.model.decide.await_count, 2)
        self.assertEqual([c.args[0].seq for c in self.model.decide.await_args_list], [1, 2])
        self.assertNotIn("verify_send", str(self.model.decide.await_args.args[1]))

    async def test_two_monitors_and_second_incoming_while_first_is_busy(self):
        release = asyncio.Event()
        texts = ["持续监控微信并自动回复", "持续观察屏幕，提醒我"]

        async def decide(scene, ctx, **kw):
            if ctx.get("watch"):
                if ctx["current_request"] == texts[1]:
                    return "notify 其他观察" if scene.seq == 2 else "watch"
                return "trigger 测试|在吗|10点" if scene.seq < 3 else "trigger 另一位|再见|11点"
            if scene.seq == 1:
                await release.wait()
            target = ctx["watch_evidence"].split("|")[0]
            return existing("你好", target)

        self.model.decide.side_effect = decide
        await self.ctl.start(texts[0])
        await self.until(lambda: self.ctl.current is not None)
        await self.ctl.start(texts[1], voice=True)
        self.change()
        await self.until(lambda: "其他观察" in str(self.emit.await_args_list))
        self.change()
        await self.until(lambda: len(self.ctl.queue) == 1)
        self.assertEqual(self.sent, [])
        release.set()
        await self.until(lambda: len(self.ctl.observers[texts[0]].outcomes) == 2)
        await self.drain()
        self.assertEqual(self.sent, ["tap", "tap"])
        self.assertEqual(len(self.ctl.monitors), 2)
        self.change()
        await self.until(lambda: any(len(c.args[1].get("recent_outcomes", [])) == 2
                                     for c in self.model.decide.await_args_list))
        await self.ctl.start("停止")
        self.assertIsNone(self.ctl.job)
        self.assertFalse(self.ctl.watching)

    async def test_owner_commands_precede_pending_triggers_without_cancelling_them(self):
        goal = "持续监控微信并自动回复"
        release = asyncio.Event()
        order = []

        async def decide(scene, ctx, **kw):
            if ctx.get("watch"):
                if scene.seq <= 2:
                    return f"trigger 聊天{scene.seq}|你好|10:15"
                return "watch"
            if ctx.get("watch_conversation") == "聊天1":
                await release.wait()
            return "skip 本地任务"

        async def emit(kind, **msg):
            if kind == "result":
                current = self.ctl.current
                order.append(watch.conversation(current.trigger) or current.text)

        self.ctl.emit = emit
        self.model.decide.side_effect = decide
        await self.ctl.start(goal)
        await self.until(lambda: self.ctl.current is not None)
        self.change()
        await self.until(lambda: len(self.ctl.queue) == 1)
        await self.ctl.start("打开日历", voice=True)
        await self.ctl.start("查看明天的日程")
        release.set()
        await self.drain()
        self.assertEqual(order, ["聊天1", "打开日历", "查看明天的日程", "聊天2"])
        self.assertTrue(self.ctl.watching)

    async def test_stop_waits_for_receipt_and_drops_queue(self):
        release = asyncio.Event()
        async def delayed(kind, **values):
            await release.wait()
            await self.ack(kind, **values)
        self.send.side_effect = delayed
        self.model.decide.return_value = "tap 100 120"
        await self.ctl.start("任务A")
        await self.until(lambda: self.send.await_count == 1)
        await self.ctl.start("任务B")
        stopping = asyncio.create_task(self.ctl.start("停止"))
        await asyncio.sleep(.02)
        self.assertFalse(stopping.done())
        release.set()
        await asyncio.wait_for(stopping, 1)
        self.assertEqual(self.sent, ["tap"])
        self.assertFalse(self.ctl.queue)
        self.assertIsNone(self.phone.pending)

    async def test_preview_approval_and_human_gate(self):
        self.model.decide.return_value = existing("你好", "测试")
        await self.ctl.start("微信发给测试：你好，发送前让我确认")
        await self.drain()
        self.assertEqual(self.sent, [])
        await self.ctl.start("确认发送")
        await self.drain()
        self.assertEqual(self.sent, ["tap"])
        await self.ctl.start("帮我支付订单")
        await self.drain()
        self.assertEqual(self.sent, ["tap"])
        self.assertTrue(self.ctl.halted)

    async def test_correction_during_write_interrupts_remaining_steps(self):
        # Control the ACK instead of relying on a fixed render delay.
        self.send.side_effect = None
        self.model.decide.side_effect = [submission(), "done 只读"]
        await self.ctl.start("微信发给测试：你好")
        await self.until(lambda: self.send.await_count == 1)
        correction = asyncio.create_task(self.ctl.start("改成只看当前画面"))
        await self.until(lambda: self.send.await_count == 2)
        self.phone.acknowledge(dict(id=1, result="ok"))
        await correction
        await self.drain()
        self.assertEqual([c.args[0] for c in self.send.await_args_list], ["execute", "cancel_target"])
        self.assertIn("只读", str(self.emit.await_args_list))

    async def test_manual_interruption_cancels_send(self):
        async def ack(kind, **values):
            self.phone.acknowledge(dict(id=values["id"], result="ok"))
            self.phone.edit_epoch += 2
            self.phone.publish(chat_frame(2))
        self.send.side_effect = ack
        self.model.decide.side_effect = [submission("你好", "测试")]
        await self.ctl.start("微信发给测试：你好")
        await self.drain()
        self.assertEqual(self.sent, ["type"])
        self.model.decide.assert_awaited_once()

    async def test_two_watches_cannot_claim_same_message_twice(self):
        async def decide(scene, ctx, **kw):
            if ctx.get("watch"):
                return "trigger 测试|你好|13点"
            return existing("你好", "测试")
        self.model.decide.side_effect = decide
        await self.ctl.start("持续监控微信自动回复")
        await self.ctl.start("持续监控微信，帮我回复测试")
        await self.until(lambda: self.send.await_count > 0)
        await self.drain()
        self.assertEqual(self.sent, ["tap"])
        self.assertTrue(self.ctl.watching)

    async def test_bad_observer_output_is_ignored_without_stopping(self):
        self.model.decide.side_effect = ["tap 120 100", "notify 更新"]
        await self.ctl.start("持续监控画面并提醒我")
        await self.until(lambda: self.model.decide.await_count == 1)
        self.change()
        await self.until(lambda: "监控提醒" in str(self.emit.await_args_list))
        self.assertTrue(self.ctl.watching)
        self.send.assert_not_called()

    async def test_static_watch_reissued_and_static_command_are_independent(self):
        goal = "帮我盯一下微信，来信就回复"
        self.model.decide.side_effect = ["watch", "watch", "done 已看", "done 再看"]
        await self.ctl.start(goal)
        await self.until(lambda: self.model.decide.await_count == 1)
        self.phone.heartbeat(1)
        self.phone.publish(frame(2))
        await asyncio.sleep(.04)
        self.assertEqual(self.model.decide.await_count, 1)
        await self.ctl.start(goal, voice=True)
        await self.until(lambda: self.model.decide.await_count == 2)
        self.assertEqual(len(self.ctl.monitors), 1)
        self.assertTrue(self.model.decide.await_args.args[1]["user_refresh"])
        self.assertTrue(self.model.decide.await_args.args[1]["follow_up"])
        for _ in range(2):
            await self.ctl.start("描述这个页面")
            await self.drain()
        self.assertEqual(self.model.decide.await_count, 4)
        self.assertEqual(self.ctl.observers[goal].number, 2)

    async def test_wait_on_static_image_yields_to_new_request(self):
        self.model.decide.side_effect = ["wait", "done 第二条"]
        await self.ctl.start("看看屏幕")
        await self.until(lambda: "等待画面变化或新指令" in str(self.emit.await_args_list))
        self.phone.publish(frame(2))
        await asyncio.sleep(.62)
        self.model.decide.assert_awaited_once()
        await self.ctl.start("再检查一次")
        await self.drain()
        self.assertEqual(self.model.decide.await_count, 2)
        self.assertIn("第二条", str(self.emit.await_args_list))

    async def test_wait_resumes_on_real_change_only(self):
        self.model.decide.side_effect = ["wait", "done 已更新"]
        await self.ctl.start("等页面加载")
        await self.until(lambda: "等待画面变化或新指令" in str(self.emit.await_args_list))
        self.change()
        await self.drain()
        self.assertEqual(self.model.decide.await_count, 2)
        self.assertEqual(self.model.decide.await_args.args[0].seq, 2)

    async def test_no_replanning_after_static_invalid_or_rejected(self):
        for line in ("tap 7 9wait", "type 你好"):
            self.model.decide.reset_mock()
            self.model.decide.return_value = line
            async def reject(kind, **kw):
                self.phone.acknowledge(dict(id=kw["id"], result="no_focus"))
            self.send.side_effect = reject
            await self.ctl.start("回复测试")
            await self.drain()
            self.model.decide.assert_awaited_once()
            self.assertEqual(self.emit.await_args.kwargs["state"], "skip")

    async def test_new_message_same_sender_supersedes_old_plan_before_typing(self):
        self.enterContext(patch.dict(os.environ, ANYDIVE_TEXT_LOG=""))
        self.enterContext(log.scope(sid="123456789abc"))
        output = self.enterContext(redirect_stdout(io.StringIO()))
        started, release = asyncio.Event(), asyncio.Event()
        async def decide(scene, ctx, **kw):
            if ctx.get("watch"):
                if scene.seq == 1:
                    return "trigger 甲|你好！|1"
                if scene.seq == 2:
                    return "trigger 甲|你好？|2"
                return "watch"
            if ctx["watch_evidence"] == "甲|你好！|1":
                started.set()
                await release.wait()
                return submission("第一句", "甲")
            return submission("最新一句", "甲")
        self.model.decide.side_effect = decide
        goal = "持续监控微信，有消息就通知我并且回复"
        await self.ctl.start(goal)
        await self.until(started.is_set)
        self.change()
        await self.until(lambda: self.ctl.current.trigger == "甲|你好？|2")
        release.set()
        await self.drain()
        self.assertEqual(self.sent, ["type", "tap"])
        self.assertEqual(self.send.await_args_list[0].kwargs["value"], "最新一句")
        self.assertEqual(len(self.ctl.recent), 2)
        self.assertEqual(len(self.ctl.observers[goal].outcomes), 1)
        events = [json.loads(line) for line in output.getvalue().splitlines()]
        merged = [e for e in events if e["event"] == "watch.merged"]
        self.assertEqual([(e["task"], e["reply_task"]) for e in merged], [(1, 2)])
        self.assertNotIn("task.error", [e["event"] for e in events])
        self.assertTrue(self.ctl.watching)

    async def test_same_banner_without_clock_then_disabled_editor(self):
        self.enterContext(patch.dict(os.environ, ANYDIVE_TEXT_LOG=""))
        self.enterContext(log.scope(sid="123456789abc"))
        output = self.enterContext(redirect_stdout(io.StringIO()))
        goal = "监控微信新消息并回复"
        planned, release = asyncio.Event(), asyncio.Event()

        async def decide(scene, ctx, **kw):
            if ctx.get("watch"):
                if scene.seq == 1:
                    return "trigger 甲|你好|12:43"
                if scene.seq == 2:
                    return "trigger 甲|你好|"
                return "watch"
            planned.set()
            await release.wait()
            return submission("新回复", "甲", "replace")

        async def disabled(kind, **kw):
            self.phone.acknowledge(dict(id=kw["id"], result="disabled", focus="disabled"))

        self.model.decide.side_effect = decide
        self.send.side_effect = disabled
        await self.ctl.start(goal)
        await self.until(planned.is_set)
        self.change()
        await self.until(lambda: "watch.duplicate" in output.getvalue())
        release.set()
        await self.drain()
        self.assertTrue(self.ctl.watching)
        self.assertFalse(self.ctl.recent)
        self.assertEqual(self.sent, ["replace"])
        self.assertEqual(self.ctl.observers[goal].outcomes[-1]["outcome"], "skip")
        self.assertNotIn("task.error", output.getvalue())
        self.assertNotIn("decision.discard", output.getvalue())
        self.assertFalse(watch.same_in_flight("甲|你好|12:43", "甲|你好|12:44"))
        self.assertFalse(watch.same_in_flight("甲|你好|12:43", "乙|你好"))
        self.assertFalse(watch.same_in_flight("甲|你好|12:43", "甲|你好？"))

    def test_trace_scope_can_be_refined_without_aborting(self):
        with log.scope(sid="123456789abc", task=1, frame=7), redirect_stdout(io.StringIO()) as output:
            log.event("decision.use", task=2, frame=8)
            log.event("watch.wait")
        lines = output.getvalue().splitlines()
        self.assertTrue(all(line.startswith('{"ts":') for line in lines))
        self.assertEqual([(e["task"], e["frame"]) for e in map(json.loads, lines)], [(2, 8), (1, 7)])

    async def test_skipped_trigger_is_not_consumed_until_pressed(self):
        goal = "持续监控微信，来消息就说收到"
        plans = iter(["skip 暂未找到", existing("收到", "测试")])
        async def decide(scene, ctx, **kw):
            if ctx.get("watch"):
                return "trigger 测试|你好|12点"
            return next(plans)
        self.model.decide.side_effect = decide
        await self.ctl.start(goal)
        await self.until(lambda: self.ctl.observers[goal].outcomes)
        self.assertFalse(self.ctl.recent)
        self.assertFalse(self.ctl.observers[goal].handled)
        await self.ctl.start(goal)
        await self.until(lambda: len(self.ctl.recent) == 1)
        self.change()
        await asyncio.sleep(.04)
        self.assertEqual(self.sent, ["tap"])
        self.assertTrue(self.ctl.watching)

    async def test_full_queue_never_consumes_trigger(self):
        self.model.decide.return_value = "trigger 测试|你好|周一"
        goal = "持续监控微信并回复"
        with patch("mobile_anydive.native.parallel.MAX_WAITING", 0):
            await self.ctl.start(goal)
            await self.until(lambda: "队列已满" in str(self.emit.await_args_list))
            self.assertFalse(self.ctl.recent)
            self.assertFalse(self.ctl.observers[goal].handled)
        self.model.decide.side_effect = ["trigger 测试|你好|周一", "skip 测试"]
        self.change()
        await self.until(lambda: self.ctl.observers[goal].outcomes)
        self.assertEqual(self.ctl.observers[goal].outcomes[-1]["outcome"], "skip")

    async def test_lost_connection_during_submission_consumes_watch_event(self):
        goal = "持续监控页面，更新后点击保存"

        async def disconnected(kind, **kw):
            raise ConnectionError()

        self.send.side_effect = disconnected
        save = 'plan [{"action":"tap","label":"保存","submit":true}]'
        self.model.decide.side_effect = ["trigger 更新", save, "trigger 更新"]
        await self.ctl.start(goal)
        await self.until(lambda: self.ctl.observers[goal].outcomes)
        self.assertEqual(self.ctl.observers[goal].outcomes[-1]["outcome"], "uncertain")
        self.change()
        await self.until(lambda: self.ctl.observers[goal].previous.seq == 2)
        self.assertEqual(self.sent, ["tap"])
        self.assertIsNone(self.ctl.worker)

    async def test_uncertain_click_is_not_replayed(self):
        goal = "持续监控微信并回复"
        async def ack(kind, **kw):
            self.phone.acknowledge(dict(id=kw["id"], result="interrupted"))
        self.send.side_effect = ack
        self.model.decide.side_effect = ["trigger 甲|你好|1", existing("你好", "甲"), "trigger 甲|你好|1"]
        await self.ctl.start(goal)
        await self.until(lambda: self.ctl.observers[goal].outcomes)
        self.assertEqual(self.ctl.observers[goal].outcomes[-1]["outcome"], "uncertain")
        self.change()
        await self.until(lambda: self.model.decide.await_count == 3)
        await asyncio.sleep(.04)
        self.assertEqual(self.sent, ["tap"])
        self.assertEqual(self.model.decide.await_count, 3)

    async def test_replace_never_appends_or_sends_after_failed_edit(self):
        for outcome in ("ok", "edit_failed"):
            self.send.reset_mock()
            async def ack(kind, **kw):
                self.phone.acknowledge(dict(id=kw["id"], result=outcome))
            self.send.side_effect = ack
            self.model.decide.return_value = submission("新的回复", "甲", "replace")
            await self.ctl.start("微信回复甲")
            await self.drain()
            self.assertEqual(self.sent, ["replace", "tap"] if outcome == "ok" else ["replace"])
            self.assertEqual(self.send.await_args_list[0].kwargs["value"], "新的回复")

    async def test_legacy_handset_uses_single_actions_for_replacement(self):
        self.phone.action_plan = False
        self.phone.reader.locate = AsyncMock(return_value=(310, 410))
        self.model.decide.side_effect = ["select_all", "type 新回复", existing("新回复", "甲")]
        await self.ctl.start("回复甲")
        await self.drain()
        self.assertEqual(self.sent, ["select_all", "type", "tap"])
        self.phone.reader.locate.assert_awaited_once()
        self.assertEqual(self.send.await_args.kwargs["value"], [310, 410])
        self.assertNotIn("target", self.send.await_args.kwargs)
        self.send.reset_mock()
        async def reject(kind, **kw):
            self.phone.acknowledge(dict(id=kw["id"], result="disabled"))
        self.send.side_effect = reject
        self.model.decide.side_effect = ["select_all"]
        await self.ctl.start("回复甲")
        await self.drain()
        self.assertEqual(self.sent, ["select_all"])

    async def test_voice_confirmation_survives_speech_start(self):
        self.model.decide.return_value = existing("你好", "甲")
        await self.ctl.start("回复甲，发送前让我确认")
        await self.drain()
        self.assertTrue(self.ctl.halted)
        live = Live(self.ctl)
        for kind in ("speech_started", "speech_stopped"):
            await live.handle(dict(type="input_audio_buffer." + kind, item_id="utterance"))
        await live.handle(dict(type="response.created", response=dict(id="turn")))
        await live.handle(dict(type="response.done", response=dict(
            id="turn", status="completed", output=[dict(content=[
                dict(type="output_text", text="TASK 确认发送")])])))
        await self.drain()
        self.assertEqual(self.sent, ["tap"])
        self.assertIsNone(self.ctl.pending_submission)

    def test_voice_and_message_routing(self):
        self.assertEqual(task_text("已理解。\nTASK：持续观察微信"), "持续观察微信")
        self.assertEqual(task_text("说明 TASK 读屏"), "读屏")
        for line in ("IGNORE TASK 发消息", "TASK 甲\nTASK 乙", "IGNORE", "TASK", "TASK 甲\n发消息"):
            self.assertFalse(task_text(line))
        self.assertTrue(watch.requested("微信这边你帮我盯一下，来信就回复"))
        self.assertFalse(watch.requested("发给甲：帮我盯一下微信"))
        self.assertTrue(watch.follow_up(self.phone, "持续监控微信，有消息就通知我并且回复"))
        self.assertTrue(watch.follow_up(self.phone, "持续监控微信，来消息就说收到"))
        goal = "持续监控所有会话，收到新消息时自动在对应会话回复“收到”，每条新消息只回复一次。"
        self.assertTrue(watch.follow_up(self.phone, goal))
        self.assertFalse(watch.one_shot(goal))
        self.assertTrue(watch.one_shot("监控消息，只回复一次"))
        self.assertTrue(watch.one_shot("每条消息只回复一次，一次就停"))
        for text in ("别人自动在该会话回复时通知我", "不要自动在对应会话回复",
                     "只提醒我，自动在对应群聊回复", "查看“收到新消息时自动在对应会话回复”的内容"):
            self.assertFalse(watch.follow_up(self.phone, "持续监控，" + text))
        for goal in ("持续监控微信，有人给我发消息就提醒我", "请只提醒我，别发", "回复甲，只写草稿",
                     "持续监控微信，别人发消息就告诉我", "持续监控微信，当别人回复我时通知我",
                     "监控甲发给乙的消息，提醒我"):
            self.assertFalse(watch.follow_up(self.phone, goal))
        self.assertFalse(watch.requested("打开监控摄像头"))
        self.assertIsNone(safety.protected_reason("删除输入框里的错字"))
        self.assertTrue(safety.protected_reason("永久删除聊天记录"))
        self.assertTrue(safety.protected_reason("清空回收站"))

    async def test_ask_stops_all_and_done_does_not_stop_watch(self):
        async def decide(scene, ctx, **kw):
            if ctx.get("watch"):
                return "watch"
            return "done 已查看" if ctx["current_request"] == "读屏" else "ask 请本人处理"
        self.model.decide.side_effect = decide
        await self.ctl.start("监控微信，有消息帮我回复")
        await self.ctl.start("读屏")
        await self.drain()
        self.assertTrue(self.ctl.watching)
        await self.ctl.start("去下一页")
        await self.until(lambda: self.ctl.halted and not self.ctl.watching)
        self.send.assert_not_called()
