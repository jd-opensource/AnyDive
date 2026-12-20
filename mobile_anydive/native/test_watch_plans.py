"""Watch suggestions go through the normal executor, even without a second inference."""
import asyncio
import json
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, patch

from . import vision, watch
from .parallel import ParallelSession
from .phone import Phone
from .test_phone import frame, submission
from .test_vision import EDITOR, SEND, TITLE, with_editor

GOAL = "持续监控微信，有新消息就帮我回复"


def propose(event="测试|在吗|10:01", actions=None):
    if actions is None:
        actions = json.loads(with_editor().removeprefix("plan "))
    return "propose " + json.dumps(dict(event=event, actions=actions), ensure_ascii=False)


class WatchPlans(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.enterContext(patch.object(watch, "MIN_INTERVAL", 0))
        self.send = AsyncMock(side_effect=self.ack)
        self.phone = Phone(self.send, True)
        self.phone.unified = self.phone.visual_only = self.phone.action_plan = True
        self.phone.reader = vision.Reader()
        self.phone.reader.read = AsyncMock(return_value=[TITLE, EDITOR, SEND])
        self.addAsyncCleanup(self.phone.reader.close)
        self.phone.publish(frame(1, size=(864, 966)))
        self.model = SimpleNamespace(decide=AsyncMock())
        self.ctl = ParallelSession(self.phone, self.model, AsyncMock())
        self.addAsyncCleanup(self.ctl.stop)

    async def ack(self, kind, **msg):
        self.phone.acknowledge(dict(id=msg["id"], result="ok"))

    async def until(self, condition):
        async with asyncio.timeout(2):
            while not condition():
                await asyncio.sleep(.003)

    @property
    def sent(self):
        return [(call.kwargs["cmd"], call.kwargs["value"]) for call in self.send.await_args_list]

    async def test_one_inference_trigger_edit_submit_and_continue(self):
        self.model.decide.return_value = propose()
        await self.ctl.start(GOAL)
        await self.until(lambda: self.ctl.observers[GOAL].outcomes)
        self.model.decide.assert_awaited_once()
        ctx = self.model.decide.await_args.args[1]
        self.assertTrue(ctx["watch"] and ctx["follow_up"] and ctx["action_plan"])
        self.assertEqual(self.sent, [("type", "你好"), ("tap", [826, 527])])
        self.assertEqual(self.ctl.observers[GOAL].outcomes[-1]["outcome"], "pressed")
        self.assertTrue(self.ctl.watching)
        self.phone.publish(frame(2, "gray", size=(864, 966)))
        await self.until(lambda: self.ctl.observers[GOAL].previous.seq == 2)
        self.assertEqual(len(self.sent), 2)
        await self.ctl.start("停止")
        self.assertFalse(self.ctl.watching)

    async def test_follow_up_can_also_be_an_ordinary_action(self):
        goal = "持续监控页面，出现按钮就点击保存"
        self.phone.reader.read.return_value = [vision.Word("保存", 750, 500, 810, 540)]
        self.model.decide.return_value = propose("保存按钮出现", [
            dict(action="tap", label="保存", submit=True)])
        await self.ctl.start(goal)
        await self.until(lambda: self.ctl.observers[goal].outcomes)
        self.model.decide.assert_awaited_once()
        self.assertTrue(self.model.decide.await_args.args[1]["follow_up"])
        self.assertEqual(self.sent, [("tap", [780, 520])])

    async def test_preview_reminder_legacy_and_read_only_do_not_accept_proposals(self):
        for goal, control, unified in (
            ("持续监控微信，回复前先问我", True, True),
            ("持续监控微信，有新消息只提醒我", True, True),
            (GOAL, False, True), (GOAL, True, False),
        ):
            with self.subTest(goal=goal, control=control, unified=unified):
                self.phone.control, self.phone.unified = control, unified
                self.model.decide.return_value = propose()
                await self.ctl.start(goal)
                await self.until(lambda: self.ctl.observers[goal].previous)
                self.assertFalse(self.model.decide.await_args.args[1].get("action_plan"))
                self.assertFalse(self.ctl.worker)
                self.assertFalse(self.sent)
                await self.ctl.stop()

    async def test_protected_action_still_interrupts_watch(self):
        self.model.decide.return_value = propose(actions=[dict(action="tap", label="付款")])
        await self.ctl.start(GOAL)
        await self.until(lambda: self.ctl.halted and not self.ctl.watching)
        self.assertFalse(self.sent)

    async def test_stale_proposal_after_phone_operation_is_not_executed(self):
        async def decide(scene, ctx, **kw):
            if ctx.get("watch"):
                self.phone.serial += 1
                return propose()
            return "skip 当前页面已切换"
        self.model.decide.side_effect = decide
        await self.ctl.start(GOAL)
        await self.until(lambda: self.ctl.observers[GOAL].outcomes)
        self.assertEqual(self.model.decide.await_count, 2)
        self.assertEqual(self.model.decide.await_args.args[1]["watch_evidence"], "测试|在吗|10:01")
        self.assertFalse(self.sent)

    async def test_late_trigger_already_in_planner_frame_reuses_one_plan(self):
        release_first, release_plan = asyncio.Event(), asyncio.Event()
        planning, second = asyncio.Event(), asyncio.Event()
        plans = []

        async def decide(scene, ctx, **kw):
            if ctx.get("watch"):
                if scene.seq == 1:
                    await release_first.wait()
                    return "trigger 测试|第一句|10:01"
                second.set()
                await planning.wait()
                return "trigger 测试|第二句|10:02"
            plans.append(scene.seq)
            planning.set()
            await release_plan.wait()
            return submission()
        self.model.decide.side_effect = decide
        await self.ctl.start(GOAL)
        await self.until(lambda: self.model.decide.await_count)
        self.phone.publish(frame(2, "gray", size=(864, 966)))
        await self.until(second.is_set)
        release_first.set()
        await self.until(lambda: self.ctl.current and self.ctl.current.trigger == "测试|第二句|10:02")
        release_plan.set()
        await self.until(lambda: self.ctl.observers[GOAL].outcomes)
        self.assertEqual(plans, [2])
        self.assertEqual(self.sent, [("type", "你好"), ("tap", [826, 527])])
        self.assertEqual(len(self.ctl.observers[GOAL].handled), 2)

    async def test_newer_proposal_replaces_in_progress_plan_without_another_request(self):
        release, planning = asyncio.Event(), asyncio.Event()

        async def decide(scene, ctx, **kw):
            if ctx.get("watch"):
                return "trigger 测试|第一句|10:01" if scene.seq == 1 else propose()
            planning.set()
            await release.wait()
            return submission("过时的回答")
        self.model.decide.side_effect = decide
        await self.ctl.start(GOAL)
        await self.until(planning.is_set)
        self.phone.publish(frame(2, "gray", size=(864, 966)))
        await self.until(lambda: self.ctl.current and self.ctl.current.runner.proposal)
        release.set()
        await self.until(lambda: self.ctl.observers[GOAL].outcomes)
        self.assertEqual(self.sent, [("type", "你好"), ("tap", [826, 527])])
        self.assertEqual(self.model.decide.await_count, 3)

    def test_timestamp_and_surface_variants(self):
        self.assertTrue(watch.same_in_flight("测试|在吗|通知横幅", "测试|在吗|10:01"))
        self.assertFalse(watch.same_in_flight("测试|在吗|10:02", "测试|在吗|10:01"))
        self.assertFalse(watch.same_in_flight("测试|在吗|10:01", "测试|几点|10:01"))

    def test_width_variants_never_duplicate_a_reply(self):
        first = "工作群|甲：开会吗？|10:01"
        second = "工作群|甲: 开会吗?|10:01"
        self.assertTrue(watch.same_event(first, second))
        self.assertTrue(watch.same_in_flight(first, second))
        for different in ("私聊|甲: 开会吗?|10:01", "工作群|乙: 开会吗?|10:01",
                          "工作群|甲: 开会吗?|10:02", "工作群|甲: 开会吗!|10:01",
                          "工作群|甲: 开会吗|10:01"):
            self.assertFalse(watch.same_event(first, different))

    async def test_second_rendering_after_receipt_cannot_reopen_job(self):
        self.model.decide.side_effect = [propose("测试|在吗？|10:01"), propose("测试|在吗?|10:01")]
        await self.ctl.start(GOAL)
        monitor = self.ctl.observers[GOAL]
        await self.until(lambda: monitor.outcomes)
        self.phone.publish(frame(2, "gray", size=(864,966)))
        await self.until(lambda: self.model.decide.await_count == 2)
        await asyncio.sleep(.05)
        self.assertEqual(self.sent, [("type", "你好"), ("tap", [826,527])])
        self.assertEqual(len(monitor.outcomes), 1)

    def test_group_preview_and_private_message_are_distinct_destinations(self):
        member = "甲|明天见|下午3:07"
        for preview in ("测试群|甲：明天见|3:07", "测试群|甲: 明天见|下午3:07", "测试群|甲：明天见|通知横幅"):
            self.assertFalse(watch.same_in_flight(member, preview))
            self.assertFalse(watch.same_in_flight(preview, member))
        for distinct in ("测试群|甲：明天见|3:08", "乙|明天见|下午3:07", "甲|明天见|上午3:07",
                         "测试群|甲：明天见！|3:07", "测试群|乙：明天见|3:07"):
            self.assertFalse(watch.same_in_flight(member, distinct))
        self.assertFalse(watch.same_event("一群|甲：明天见|3:07", "二群|甲：明天见|3:07"))
        self.assertFalse(watch.same_event(member, "测试群|甲：明天见|通知横幅"))
        self.assertNotEqual(watch.sender("一群|甲：在吗|3:07"), watch.sender("一群|乙：你好|3:07"))
        self.assertEqual(watch.sender("一群|甲：在吗|3:07"), watch.sender("一群|甲: 你好|3:08"))

    async def test_delayed_observation_of_pending_reply_never_submits_twice(self):
        delayed, release, started = asyncio.Event(), asyncio.Event(), asyncio.Event()

        async def ack(kind, **msg):
            if msg["cmd"] == "type" and msg["id"] == 1:
                self.phone.publish(frame(2, "gray", size=(864, 966)))
                await delayed.wait()
            await self.ack(kind, **msg)

        async def decide(scene, ctx, **kw):
            if scene.seq == 1:
                return propose("测试|甲：在吗|下午3:07")
            if scene.seq == 2:
                delayed.set()
                await release.wait()
                return propose("测试|甲：在吗|通知横幅")
            if scene.seq == 3:
                return propose("测试|甲：在吗|3:07")
            started.set()
            return propose("测试|甲：在吗|3:08")

        self.model.decide.side_effect = decide
        self.send.side_effect = ack
        await self.ctl.start(GOAL)
        monitor = self.ctl.observers[GOAL]
        await self.until(lambda: monitor.outcomes)
        release.set()
        await self.until(lambda: monitor.previous.seq == 2)
        self.phone.publish(frame(3, "black", size=(864, 966)))
        await self.until(lambda: monitor.previous.seq == 3)
        self.assertEqual(self.sent, [("type", "你好"), ("tap", [826, 527])])
        self.assertIsNone(self.ctl.worker)
        self.phone.publish(frame(4, "white", size=(864, 966)))
        await self.until(lambda: started.is_set() and len(monitor.outcomes) == 2)
        self.assertEqual(len(self.sent), 4)
