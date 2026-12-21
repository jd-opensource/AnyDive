"""Generic planning contract and FIFO execution against a synthetic phone."""
import asyncio
import json
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock

from . import safety, plans
from .controller import Controller
from .phone import Phone
from .test_phone import frame, submission


def plan(*steps):
    return "plan " + json.dumps(steps, ensure_ascii=False)


class PlanProtocol(unittest.TestCase):
    def test_prompt_examples_are_executable_and_application_independent(self):
        examples = [line for line in plans.INSTRUCTIONS.splitlines() if line.startswith("plan [")]
        self.assertGreaterEqual(len(examples), 3)
        for line in examples:
            steps = plans.parse(line)
            safety.authorize_plan(steps, "automatic")
            self.assertGreaterEqual(len(steps), 2)
        self.assertNotIn("WeChat", plans.INSTRUCTIONS)

    def test_reject_malformed_future_steps_as_a_unit(self):
        write = dict(action="type", text="keyword")
        tap = dict(action="tap", scope="首页", label="搜索")
        for line in ("plan []", 'plan [{"action":"tap","action":"type","text":"a"}]',
                     plan(write, dict(tap, x=35, y=23)), plan(write, dict(tap, submit=1)),
                     plan(write, dict(tap, relation="near")), plan(dict(tap, submit=True), tap),
                     plan(write, dict(action="tap", label="搜索")), plan(dict(write, text="\n")),
                     plan(write, dict(action="enter")), plan(*[tap] * 6),
                     plan(write, dict(tap, label=" ")), plan(write, dict(tap, role="any")),
                     plan(dict(write, scope="甲"), dict(tap, scope="乙", submit=True))):
            with self.subTest(line=line), self.assertRaises(ValueError):
                plans.parse(line)

    def test_only_single_scoped_submissions_may_name_existing_content(self):
        tap = dict(action="tap", label="提交", submit=True, scope="笔记", expected="123")
        for bad in (plan(dict(tap, scope="")), plan(dict(tap, submit=False)),
                    plan(dict(tap, expected=True)), plan(dict(tap, expected=" ")),
                    plan(dict(action="type", text="123"), tap), plan(dict(tap, point=[1, 2]))):
            with self.subTest(line=bad), self.assertRaises(ValueError):
                plans.decode(bad, (100, 100))

    def test_no_implicit_authority(self):
        with self.assertRaises(safety.Blocked):
            safety.authorize_plan(plans.parse(submission()), "observe")
        with self.assertRaises(safety.Blocked):
            safety.authorize_plan(plans.parse(plan(dict(action="tap", label="发送"))), "automatic")
        with self.assertRaises(safety.Takeover):
            safety.authorize_plan(plans.parse(submission("验证码 1234")), "automatic")


class PlanExecution(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.model = SimpleNamespace(decide=AsyncMock())
        self.events = AsyncMock()
        self.wire = AsyncMock(side_effect=self.ack)
        self.phone = Phone(self.wire, True)
        self.phone.action_plan = True
        self.phone.publish(frame(1))
        self.ctl = Controller(self.phone, self.model, self.events, duplex=True)
        self.ctl.continuous = True
        self.addAsyncCleanup(self.ctl.stop)

    async def ack(self, kind, **message):
        self.assertEqual(kind, "execute")
        self.phone.acknowledge(dict(id=message["id"], result="ok"))
        self.phone.publish(frame(self.phone.frame.seq + 1, "gray" if message["id"] % 2 else "black"))

    async def goal(self, text, *answers):
        self.model.decide.side_effect = answers
        await self.ctl.start(text)
        await asyncio.wait_for(self.ctl.job, 2)
        return [call.kwargs for call in self.wire.await_args_list]

    async def test_search_then_read_result(self):
        steps = plan(dict(action="type", text="蓝莓"),
                     dict(action="tap", label="搜索", relation="right_of_editor"))
        sent = await self.goal("搜索蓝莓并告诉我结果", steps, "done 已显示蓝莓")
        self.assertEqual([msg["cmd"] for msg in sent], ["type", "tap"])
        self.assertEqual(sent[-1]["target"], dict(label="搜索", relation="right_of_editor", same_window=True))
        self.assertIsNone(sent[-1]["value"])
        self.assertEqual(self.ctl.actions, 2)
        self.assertEqual(self.model.decide.await_count, 2)
        self.assertEqual(self.model.decide.await_args.args[1]["recent_actions"], ["type 蓝莓", "tap 搜索"])

    async def test_review_applies_to_non_chat_submissions(self):
        self.phone.reader = SimpleNamespace(contains_value=AsyncMock(return_value=True))
        edit = dict(action="type", text="测试")
        save = dict(action="tap", label="保存", scope="笔记", submit=True)
        sent = await self.goal("更新笔记，保存前先让我确认", plan(edit, save))
        self.assertEqual([msg["cmd"] for msg in sent], ["type"])
        self.assertEqual(self.ctl.outcome, "ask")
        await self.ctl.start("确认提交")
        await self.ctl.job
        self.assertEqual(self.wire.await_count, 2)
        self.assertEqual(self.wire.await_args.kwargs["target"]["label"], "保存")
        self.assertEqual(self.ctl.outcome, "pressed")

    async def test_draft_can_be_written_without_a_pending_submit(self):
        sent = await self.goal("只写草稿，不要提交", plan(dict(action="type", text="你好")),
                               "done 已写入草稿")
        self.assertEqual([msg["cmd"] for msg in sent], ["type"])
        self.assertIsNone(self.ctl.pending_submission)
        self.assertEqual(self.ctl.outcome, "done")

    async def test_navigation_across_pages_and_long_press(self):
        steps = plan(dict(action="tap", label="文件"),
                     dict(action="tap", label="下载", scope="文件"),
                     dict(action="hold", label="说明.pdf", scope="下载"))
        sent = await self.goal("进入下载目录长按说明文件", steps, "done 已选中")
        self.assertEqual([msg["id"] for msg in sent], [1, 2, 3])
        self.assertEqual([msg["target"]["label"] for msg in sent], ["文件", "下载", "说明.pdf"])
        self.assertEqual(sent[-1]["cmd"], "hold")
        self.assertEqual(self.ctl.outcome, "done")

    async def test_named_field_is_bound_to_focus_before_typing(self):
        steps = plan(dict(action="tap", label="标题", role="editor"),
                     dict(action="type", scope="笔记", text="早上好"),
                     dict(action="tap", label="保存", scope="笔记", submit=True))
        sent = await self.goal("填写标题后保存笔记", steps)
        self.assertEqual(sent[1]["target"], dict(scope="笔记", focus_label="标题", same_window=True))
        self.model.decide.assert_awaited_once()

    async def test_replace_then_save_in_one_request(self):
        steps = plan(dict(action="replace", text="我的笔记"),
                     dict(action="tap", scope="笔记", label="保存", submit=True))
        sent = await self.goal("更新笔记并保存", steps)
        self.assertEqual([msg["cmd"] for msg in sent], ["replace", "tap"])
        self.assertEqual(sent[0]["target"]["scope"], "笔记")
        self.assertTrue(sent[1]["target"]["same_window"])
        self.model.decide.assert_awaited_once()
        self.assertEqual(self.ctl.outcome, "pressed")

    async def test_explicit_failure_discards_tail_and_replans_on_changed_frame(self):
        async def missing(kind, **msg):
            if msg["id"] == 1:
                return await self.ack(kind, **msg)
            self.phone.acknowledge(dict(id=msg["id"], result="scope_changed"))
        self.wire.side_effect = missing
        steps = plan(dict(action="tap", label="文件"),
                     dict(action="tap", label="下载", scope="文件"),
                     dict(action="hold", label="说明.pdf", scope="下载"))
        sent = await self.goal("进入下载目录长按说明文件", steps, "skip 页面不同")
        self.assertEqual([msg["target"]["label"] for msg in sent], ["文件", "下载"])
        context = self.model.decide.await_args.args[1]
        self.assertNotIn("action_plan", context)
        self.assertIn("scope_changed", context["feedback"])
        self.assertEqual(context["recent_actions"], ["tap 文件"])
        self.assertEqual(self.ctl.actions, 1)

    async def test_static_miss_does_not_retry_or_guess_coordinates(self):
        async def missing(kind, **msg):
            self.phone.acknowledge(dict(id=msg["id"], result="target_ambiguous"))
        self.wire.side_effect = missing
        sent = await self.goal("点下载", plan(dict(action="tap", label="下载")))
        self.assertEqual(len(sent), 1)
        self.assertIsNone(sent[0]["value"])
        self.model.decide.assert_awaited_once()
        self.assertEqual(self.ctl.outcome, "skip")

    async def test_missing_after_write_does_not_repeat_write(self):
        async def missing(kind, **msg):
            if msg["id"] == 1:
                return await self.ack(kind, **msg)
            self.phone.acknowledge(dict(id=msg["id"], result="target_missing"))
        self.wire.side_effect = missing
        sent = await self.goal("回复测试", submission(), "skip 找不到按钮")
        self.assertEqual([msg["cmd"] for msg in sent], ["type", "tap"])
        self.assertEqual(self.ctl.outcome, "skip")
        self.model.decide.assert_awaited_once()
        self.assertIn("未定位到可用控件", str(self.events.await_args_list))

    async def test_protected_future_step_blocks_whole_sequence(self):
        sent = await self.goal("查看购物车", plan(dict(action="tap", label="购物车"),
                                 dict(action="tap", scope="购物车", label="付款", submit=True)))
        self.assertEqual(sent, [])
        self.assertEqual(self.ctl.outcome, "ask")

    async def test_old_client_does_not_get_predicted_coordinates(self):
        self.phone.action_plan = False
        sent = await self.goal("回复测试", submission())
        self.assertEqual(sent, [])
        self.assertEqual(self.ctl.outcome, "skip")
        self.assertNotIn("action_plan", self.model.decide.await_args.args[1])

    async def test_uncertain_submission_never_retried(self):
        async def uncertain(kind, **msg):
            self.phone.acknowledge(dict(id=msg["id"], result="ok" if msg["id"] == 1 else "unknown"))
        self.wire.side_effect = uncertain
        sent = await self.goal("回复测试", submission())
        self.assertEqual(self.ctl.outcome, "uncertain")
        self.assertEqual([msg["cmd"] for msg in sent], ["type", "tap"])
        self.model.decide.assert_awaited_once()
