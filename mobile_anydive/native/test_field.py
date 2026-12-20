"""Fault injections for the folded-screen field sessions, without personal data."""
import asyncio
import json
import unittest
from dataclasses import replace
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from .. import android
from . import diagnostics, live, plans, vision, watch
from .duplex import Duplex
from .parallel import ParallelSession
from .phone import Phone
from .test_phone import frame, submission
from .test_plans import plan
from .test_watch_plans import propose, GOAL

SIZE = (864, 966)
A = vision.Word("发", 806, 908, 824, 926)
B = vision.Word("送", 824, 908, 841, 926)
BODY = vision.Word("测试草稿", 75, 907, 167, 927)
TITLE = vision.Word("模拟会话", 354, 47, 449, 75)
SEND = dict(scope=TITLE.text, label="发送", relation="right_of_editor", same_window=True)


class Field(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.send = AsyncMock(side_effect=self.ack)
        self.phone = Phone(self.send, True)
        self.phone.unified = self.phone.visual_only = self.phone.action_plan = True
        self.phone.reader = vision.Reader()
        self.phone.reader.read = AsyncMock(return_value=[TITLE, BODY, B, A])
        self.addAsyncCleanup(self.phone.reader.close)
        self.phone.publish(frame(1, size=SIZE))
        self.model = SimpleNamespace(decide=AsyncMock())
        self.emit = AsyncMock()
        self.ctl = ParallelSession(self.phone, self.model, self.emit)
        self.addAsyncCleanup(self.ctl.stop)

    async def ack(self, kind, **msg):
        self.phone.acknowledge(dict(id=msg["id"], result="ok"))

    async def until(self, condition):
        async with asyncio.timeout(2):
            while not condition():
                await asyncio.sleep(.01)

    async def test_group_trigger_cannot_be_answered_in_member_chat(self):
        group = "练习小组|模拟会话：收到请回复|20:00"
        wrong = submission("测试草稿", "模拟会话")
        self.model.decide.side_effect = ["trigger "+group, wrong, wrong]
        await self.ctl.start(GOAL)
        monitor = self.ctl.observers[GOAL]
        await self.until(lambda: monitor.outcomes)
        self.send.assert_not_awaited()
        self.assertFalse(monitor.handled)
        self.assertEqual(monitor.outcomes[-1]["outcome"], "skip")
        self.assertEqual(self.model.decide.await_count, 3)

    async def test_expired_banner_is_evidence_only_not_a_tap_target(self):
        first = self.phone.frame
        async def decide(scene, ctx, **kw):
            if ctx.get("watch"):
                if scene.seq != first.seq:
                    return "watch"
                for n in range(2, 8):
                    self.phone.publish(frame(n, "gray", size=SIZE))
                return propose("练习小组|模拟会话：你好|10:01", [dict(action="tap",point=[80,120])])
            return "skip 未定位到对应群"
        self.model.decide.side_effect = decide
        await self.ctl.start(GOAL)
        await self.until(lambda: self.ctl.observers[GOAL].outcomes)
        args = next(call.args for call in self.model.decide.await_args_list if not call.args[1].get("watch"))
        self.assertEqual(args[0].seq, 7)
        self.assertEqual(args[1]["watch_conversation"], "练习小组")
        self.assertEqual(args[1]["watch_trigger_frame"], first.seq)
        self.assertEqual(args[1]["past_frames"], [first])
        self.send.assert_not_awaited()

    async def test_unknown_chat_identity_never_allows_a_reply(self):
        reply = submission(BODY.text, "模拟会话")
        self.model.decide.side_effect = ["trigger 有人发了一条新消息", reply, reply]
        await self.ctl.start(GOAL)
        await self.until(lambda: self.ctl.observers[GOAL].outcomes)
        self.assertFalse(self.ctl.observers[GOAL].handled)
        self.send.assert_not_awaited()

    async def test_banner_disappears_while_navigation_is_being_planned(self):
        async def decide(scene, ctx, **kw):
            if ctx.get("watch"):
                return "trigger 练习小组|模拟会话：你好|10:01" if scene.seq == 1 else "watch"
            if scene.seq == 1:
                self.phone.publish(frame(2, "gray", size=SIZE))
                return plan(dict(action="tap",point=[90,90]))
            return "skip 只剩私聊"
        self.model.decide.side_effect = decide
        await self.ctl.start(GOAL)
        await self.until(lambda: self.ctl.observers[GOAL].outcomes)
        self.send.assert_not_awaited()

    async def test_group_plan_recovers_on_same_screen_before_any_effect(self):
        event = "练习小组|模拟会话：收到请回复|20:00"
        wrong = submission("错误草稿", "模拟会话")
        good = submission(BODY.text, "练习小组 (3)")
        self.phone.reader.read.return_value = [replace(TITLE, text="练习小组 (3)"), BODY, A, B]
        self.model.decide.side_effect = [propose(event, json.loads(wrong[5:])), good]
        await self.ctl.start(GOAL)
        await self.until(lambda: self.ctl.observers[GOAL].outcomes)
        self.assertEqual([x.kwargs["value"] for x in self.send.await_args_list],
                         [BODY.text, [823,917]])
        self.assertEqual(self.model.decide.await_args.args[1]["watch_evidence"], event)

    async def test_voice_does_not_replace_watch_with_a_compound_goal(self):
        goal = "持续监控微信自动回复消息"
        router = live.Live(self.ctl)
        self.model.decide.side_effect = lambda f,c,**kw: "watch" if c.get("watch") else "done 已处理"
        await self.ctl.start(goal)
        original = self.ctl.observers[goal]
        for i, (spoken, mixed) in enumerate([
            ("我们把时区换成纽约时间。", "改成"+goal+"，时区改为纽约时间"),
            ("请打开日历", goal+"，并打开日历"),
        ]):
            router.current, router.responding, router.caption = str(i), "r", spoken
            await router.handle(dict(type="response.done", response=dict(id="r", status="completed",
                output=[dict(content=[dict(type="output_text", text="TASK "+mixed)])])))
            self.assertIs(self.ctl.observers.get(goal), original)
            self.assertEqual(len(self.ctl.monitors), 1)
            self.assertIsNotNone(self.ctl.worker)
            await self.ctl.worker
            self.assertEqual(self.ctl.requests[-1].rstrip("。"), spoken.rstrip("。"))

    async def test_late_transcript_cannot_override_new_command(self):
        router = live.Live(self.ctl)
        self.model.decide.return_value = "watch"
        await self.ctl.start(GOAL)
        original = self.ctl.observers[GOAL]
        with patch.object(self.ctl, "start", new_callable=AsyncMock) as start:
            for i in ("first", "next"):
                await router.handle(dict(type="input_audio_buffer.speech_started", item_id=i))
                await router.handle(dict(type="input_audio_buffer.speech_stopped", item_id=i))
                await router.handle(dict(type="response.created", response={"id":i}))
                await router.handle(dict(type="response.done", response=dict(id=i, status="completed",
                    output=[dict(content=[dict(type="output_text", text="TASK 改成"+GOAL+"，打开照片")])])))
                start.assert_not_awaited()
            for item in ("first", "next", "next"):
                await router.handle(dict(type="conversation.item.input_audio_transcription.completed",
                                         item_id=item, transcript="打开照片" if item=="next" else "打开旧照片"))
            start.assert_awaited_once_with("打开照片", voice=True)
        self.assertIs(self.ctl.observers[GOAL], original)

    def test_mixed_request_needs_the_same_complete_new_goal(self):
        task = "改成"+GOAL+"，打开日历"
        for spoken in ("打开相册", "打开日历再发消息", "嗯", "确认提交", ""):
            self.assertFalse(live.independent_request(task, spoken, [GOAL]))
        self.assertEqual(live.independent_request(GOAL, GOAL, [GOAL]), GOAL)
        self.assertFalse(live.independent_request("", "打开日历", [GOAL]))

    async def test_member_and_group_scope_must_be_unambiguous(self):
        for wrong in ("模拟会话", "练习小组二", "练习小", "", None):
            self.assertFalse(watch.matches_recipient("练习小组|模拟会话：你好|今天", wrong))
        self.assertTrue(watch.matches_recipient("练习小组|模拟会话：你好|今天", "练习小组（12）"))
        self.assertFalse(watch.matches_recipient("模拟会话|你好|今天", "模拟会话（12）"))
        for words in ([TITLE,replace(TITLE, text="练习小组", top=400, bottom=423)],
                      [replace(TITLE,text="练习小组")]*2):
            self.phone.reader.read.return_value = [*words, BODY, A, B]
            with self.assertRaises(plans.UnsupportedAction):
                await self.phone.reader.verify_hint(self.phone, self.phone.frame,
                    dict(SEND, scope="练习小组", chat_header=True), (820,916), BODY.text,
                    lambda: None, submit=True, ambiguous=False)

    async def test_split_pane_uses_editor_column_for_both_edit_and_send(self):
        self.phone.frame.image.paste("gray", (430, 30, 434, 900))
        row = vision.Word("测试", 74, 110, 134, 132)
        title = vision.Word("测试", 600, 58, 685, 79)
        other_send = vision.Word("发送", 300, 907, 360, 927)
        self.phone.reader.read.return_value = [row, title, other_send, A, B]
        self.model.decide.side_effect = [propose(), "watch"]
        await self.ctl.start(GOAL)
        await self.until(lambda: self.ctl.observers[GOAL].outcomes)
        self.assertEqual([m.kwargs["value"] for m in self.send.await_args_list],
                         ["你好", [823, 917]])

    def test_header_never_resolved_from_list_or_ambiguous_pane(self):
        scene = self.phone.frame
        row = vision.Word("测试", 74, 110, 134, 132)
        title = vision.Word("测试", 600, 58, 685, 79)
        target = dict(chat_header=True, scope="测试", editor_x=606)
        with self.assertRaises(plans.UnsupportedAction):
            vision._check_header([row, title], target, scene)
        scene.image.paste("gray", (430, 30, 434, 900))
        for words, fields in (([row], target), ([title, title], target),
                             ([replace(title, left=164, right=250), title], target),
                             ([row, title], dict(target, editor_x=100)),
                             ([row, title], dict(target, editor_x=431)),
                             ([row, title], dict(chat_header=True, scope="测试")),
                             ([replace(title, top=110, bottom=132)], target)):
            with self.subTest(fields=fields, words=words), self.assertRaises(plans.UnsupportedAction):
                vision._check_header(words, fields, scene)

    def test_pane_titles_below_app_toolbar(self):
        scene = self.phone.frame
        scene.image.paste("gray", (431, 108, 434, 870))
        title = vision.Word("小组", 599, 124, 693, 148)
        row = vision.Word("小组", 23, 183, 110, 204)
        target = dict(chat_header=True, scope="小组", editor_x=604)
        self.assertEqual(vision._check_header([title, row], target, scene), [title])
        with self.assertRaises(plans.UnsupportedAction):
            vision._check_header([row], target, scene)

    async def run_task(self, text, *answers):
        self.model.decide.side_effect = answers
        await self.ctl.start(text)
        await asyncio.wait_for(self.ctl.worker, 4)
        return self.emit.await_args.kwargs.get("state")

    async def test_split_exact_label_and_recovery(self):
        words = [TITLE, BODY, B, A]
        self.assertEqual(vision.match(words, SEND, BODY.text), (823, 917))
        scene = self.phone.frame
        point = await self.phone.reader.verify_hint(self.phone, scene, SEND, (826, 918),
                                                    BODY.text, lambda: None, submit=True, ambiguous=False)
        self.assertEqual(point, (823, 917))
        words = [replace(A, text="保"), replace(B, text="存")]
        self.assertEqual(vision.match(words, dict(label="保存")), (823, 917))

    async def test_no_partial_or_ambiguous_join(self):
        for fragments in ([A], [A, replace(B, left=836, right=854)], [A, replace(B, top=918, bottom=936)],
                          [A, B, replace(A, text="已", left=788, right=806)],
                          [A, B, replace(A, text="中", left=841, right=859)],
                          [A, B, vision.Word("发送", 330, 910, 380, 925)]):
            with self.subTest(fragments=fragments), self.assertRaises(plans.UnsupportedAction):
                vision.match([TITLE, BODY, *fragments], SEND, BODY.text)
        for words in ([A, B, BODY], [A, B, TITLE], [A, B, TITLE, replace(BODY, left=845, right=860)]):
            with self.assertRaises(plans.UnsupportedAction):
                vision.match(words, SEND, BODY.text)

    async def test_repair_static_missing_anchor_without_partial_edit(self):
        bad = plan(dict(action="type", focus=[321,66], text="古典音乐"), dict(action="tap", label="搜索"))
        result = await self.run_task("找一首古典音乐", bad, "skip 缺少搜索框")
        self.assertEqual(result, "skip")
        self.assertEqual(self.model.decide.await_count, 2)
        self.assertIn("relation", self.model.decide.await_args.args[1]["feedback"])
        self.send.assert_not_awaited()

    async def test_unsupported_chained_enter_replans_once(self):
        bad = plan(dict(action="type", text="查询"), dict(action="enter"))
        await self.run_task("搜索", bad, bad, bad)
        self.assertEqual(self.model.decide.await_count, 2)
        self.send.assert_not_awaited()

    async def test_unchanged_swipe_cannot_claim_old_score(self):
        move = plan({"action":"swipe","from":[410,680],"to":[410,430],"duration_ms":260})
        result = await self.run_task("滑动一次，让棋盘变化", move, "done 已经得分192")
        self.send.assert_awaited_once()
        self.assertEqual(result, "skip")

    async def test_scroll_reads_final_selection_not_transient_value(self):
        async def dispatch(kind, **msg):
            self.phone.publish(frame(2, "gray", size=SIZE))
            await asyncio.sleep(.13)  # intermediate value before the receipt
            await self.ack(kind, **msg)
            loop = asyncio.get_running_loop()
            for i, color in enumerate(("red", "blue", "black"), 3):
                loop.call_later(.085 * (i-2), self.phone.publish, frame(i, color, SIZE))

        self.send.side_effect = dispatch
        move = plan({"action":"swipe", "from":[511,510], "to":[511,290], "duration_ms":500})
        await self.run_task("滚动列表，检查选中项", move, "skip 还没到目标")
        self.assertEqual([c.args[0].seq for c in self.model.decide.await_args_list], [1, 5])
        self.send.assert_awaited_once()

    async def test_relative_changes_keep_initial_selection_across_swipes(self):
        async def dispatch(kind, **msg):
            n = self.phone.frame.seq
            self.phone.publish(frame(n+1, ("gray", "black")[n-1], SIZE))
            await self.ack(kind, **msg)

        self.send.side_effect = dispatch
        move = plan(dict(action="swipe", direction="up"))
        await self.run_task("把选中项往后调几格", move, move, "skip 未保存")
        ctx = self.model.decide.await_args.args[1]
        self.assertEqual(ctx["scroll_start_frame"], 1)
        self.assertEqual([f.seq for f in ctx["past_frames"]], [1])

    async def test_slide_prediction_overlaps_but_never_skips_stability_gate(self):
        async def dispatch(kind, **msg):
            self.phone.publish(frame(2, "gray", SIZE))
            await self.ack(kind, **msg)

        self.send.side_effect = dispatch
        events = []
        with diagnostics.scope(sid="test"), diagnostics.event_sink(events.append):
            await self.run_task("往上滑动后检查选中项", plan(dict(action="swipe", direction="up")),
                                "skip 未找到")
        names = [e["event"] for e in events]
        read = next(i for i, e in enumerate(events)
                    if e["event"] == "decision.start" and e["origin"] == "settle")
        gate = names.index("swipe.settle")
        self.assertLess(read, gate)
        self.assertGreaterEqual(events[gate]["ms"], 360)
        self.assertGreater(names.index("decision.promote"), gate)
        self.assertEqual(self.model.decide.await_count, 2)
        self.send.assert_awaited_once()

    async def test_slide_reversal_drops_early_tap_even_when_model_finished(self):
        async def dispatch(kind, **msg):
            self.phone.publish(frame(2, "gray", SIZE))
            await self.ack(kind, **msg)

        async def decide(scene, context, **kw):
            if scene.seq == 1:
                return plan(dict(action="swipe", direction="up"))
            if scene.seq == 2:
                asyncio.get_running_loop().call_soon(self.phone.publish, frame(3, "black", SIZE))
                return plan(dict(action="tap", point=[325, 384]))
            return "skip 未找到"

        self.send.side_effect = dispatch
        self.model.decide.side_effect = decide
        await self.ctl.start("上滑后选择项目")
        await asyncio.wait_for(self.ctl.worker, 3)
        self.assertEqual([c.args[0].seq for c in self.model.decide.await_args_list], [1, 2, 3])
        self.send.assert_awaited_once()

    async def test_settle_prediction_obeys_edit_epoch_and_full_context(self):
        current = self.phone.frame
        for cause in ("editing", "context", "redraw"):
            planner = Duplex(self.phone, self.model, lambda: None, handset=True)
            self.addAsyncCleanup(planner.close)
            self.model.decide.side_effect = ["tap 10 11", "skip 已更新"]
            planner.prefetch(current, {"past_frames": [current]}, "settle")
            await planner.warm.task
            if cause == "editing":
                self.phone.edit_epoch += 1
            if cause == "redraw":
                self.phone.publish(frame(current.seq + 1, size=SIZE))
            ctx = {"past_frames": [] if cause == "context" else [current]}
            _, line, _ = await planner.decide(self.phone.frame, ctx)
            self.assertEqual(line, "skip 已更新")
            self.assertEqual(planner.stats["discarded"], 1)
            self.assertEqual(planner.stats["promoted"], 0)

    async def test_small_digit_change_and_other_pane_animation(self):
        scene = self.phone.frame
        path = (520, 560, 520, 330, 360)
        other = replace(scene, image=scene.image.copy())
        other.image.paste("black", (35, 230, 110, 300))
        self.assertTrue(android.changed(scene, other))
        self.assertFalse(android.swipe_changed(scene, other, path))
        digit = replace(scene, image=scene.image.copy())
        digit.image.paste("black", (512, 420, 520, 431))
        self.assertFalse(android.changed(scene, digit))
        self.assertTrue(android.swipe_changed(scene, digit, path))

    async def test_dimmed_button_yields_to_delayed_destination(self):
        before = self.phone.last_press = self.phone.frame
        self.phone.publish(frame(2, size=SIZE))
        self.phone.frame.image.paste("#dddddd", (40, 200, 800, 300))
        self.assertTrue(android.press_highlight(before, self.phone.frame))
        asyncio.get_running_loop().call_later(.26, self.phone.publish, frame(3, "black", SIZE))
        self.assertEqual((await self.phone.after_plan(before)).seq, 3)
        self.assertFalse(android.press_highlight(before, self.phone.frame))

    async def test_layout_gaps_are_not_command_separators(self):
        item = dict(action="tap", label="09:35　周五 已开启", point=[125,350])
        await self.run_task("打开周五的记录", plan(item), "skip 已停止")
        self.send.assert_awaited_once()
        self.assertEqual(plans.parse(plan(dict(action="tap", label=item["label"])))[0].target["label"],
                         "09:35 周五 已开启")
        for unsafe in ("\n","\r","\t","\u2028","\u2029","\u200b","\u202e"):
            with self.subTest(unsafe=unsafe), self.assertRaises(ValueError):
                plans.decode(plan(dict(item, label="设置"+unsafe+"帮助")), SIZE)
        with self.assertRaises(ValueError):
            plans.decode(plan(dict(action="type", text="前　后")), SIZE)

    async def test_ongoing_watch_is_not_a_second_subscription(self):
        self.model.decide.side_effect = lambda f,c,**kw: "watch" if c.get("watch") else "skip 未操作"
        await self.ctl.start(GOAL)
        active = self.ctl.observers[GOAL]
        await self.ctl.start("帮我打开日历，之前的监控继续看着。")
        self.assertIsNotNone(self.ctl.worker)
        await self.ctl.worker
        self.assertEqual(self.ctl.requests[-1], "帮我打开日历")
        self.assertEqual(self.ctl.observers, {GOAL:active})
        for text in ("看看“帮我打开日历，继续看着”", "回复一句，继续监控", "不要发送，继续盯着",
                     "帮我打开日历，继续监控另一个群"):
            self.assertEqual(watch.foreground_clause(text), text)

    async def test_correction_cancels_inflight_before_it_can_act(self):
        started = asyncio.Event()
        async def decide(scene, ctx, **kw):
            if ctx["current_request"] == "帮我添加日程":
                started.set()
                await asyncio.sleep(.5)
                return plan(dict(action="tap", point=[320, 205]))
            return "skip 保持不变"
        self.model.decide.side_effect = decide
        await self.ctl.start("帮我添加日程")
        await asyncio.wait_for(started.wait(), 1)
        await self.ctl.start("等一下，先看看有没有冲突")
        await self.ctl.worker
        self.send.assert_not_awaited()

    async def test_scroll_changes_during_reasoning_invalidate_next_press(self):
        async def dispatch(kind, **msg):
            self.phone.publish(frame(self.phone.frame.seq+1, "gray", size=SIZE))
            await self.ack(kind, **msg)

        async def decide(scene, ctx, **kw):
            if scene.seq == 1:
                return plan(dict(action="swipe", direction="up"))
            if scene.seq == 2:
                self.phone.publish(frame(3, "black", size=SIZE))
                return plan(dict(action="tap", point=[330,420]))
            return "skip 选中项已经变化"

        self.send.side_effect = dispatch
        self.model.decide.side_effect = decide
        await self.ctl.start("往上滑，在列表里选择项目")
        await asyncio.wait_for(self.ctl.worker, 3)
        self.send.assert_awaited_once()
        self.assertEqual(self.model.decide.await_args.args[0].seq, 3)

    async def test_stale_observation_cannot_reuse_coordinate(self):
        s = watch.Sample(self.phone.frame, 0, 0, watch.monotonic(), True)
        self.assertTrue(s.valid(self.phone))
        self.assertFalse(replace(s, started=s.started-27).valid(self.phone))
        self.phone.publish(frame(2, "gray", size=SIZE))
        self.assertFalse(s.valid(self.phone))

    async def test_late_read_does_not_hold_new_action_for_transport_timeout(self):
        self.enterContext(patch.object(watch, "MIN_INTERVAL", 0))
        self.enterContext(patch.object(watch, "ORDER_GRACE", .025, create=True))
        slow = asyncio.Event()
        async def decide(scene, ctx, **kw):
            if not ctx.get("watch"):
                return "skip 未执行"
            if scene.seq == 1:
                slow.set()
                await asyncio.sleep(20)
            return propose(actions=[dict(action="tap", point=[120, 300])])
        self.model.decide.side_effect = decide
        await self.ctl.start(GOAL)
        await asyncio.wait_for(slow.wait(), 1)
        self.phone.publish(frame(2, "gray", size=SIZE))
        async with asyncio.timeout(1.2):
            while not self.send.await_count:
                await asyncio.sleep(.01)
        self.assertEqual(self.send.await_args.kwargs["value"], [120, 300])

    async def test_voice_continuous_action_not_passive_monitor(self):
        router = live.Live(self.ctl)
        for transcript, task, monitor in (
            ("请你一直玩2048。", "持续监控并一直玩2048", False),
            ("请一直向下滑动。", "持续监控并一直向下滑动", False),
            ("持续监控，有消息帮我回复", "持续监控，有消息帮我回复", True),
            ("一直观察画面", "持续监控并一直观察画面", True),
            ("", "持续监控并一直观察画面", True),
        ):
            with self.subTest(transcript=transcript):
                router.current, router.responding, router.caption = "i", "r", transcript
                with patch.object(self.ctl, "start", new_callable=AsyncMock) as start:
                    await router.handle(dict(type="response.done", response=dict(id="r", status="completed",
                        output=[dict(content=[dict(type="output_text", text="TASK "+task)])])))
                    self.assertEqual(watch.requested(start.await_args.args[0]), monitor)

    async def test_malformed_late_suggestion_cannot_suppress_valid_head(self):
        sample = watch.Sample(self.phone.frame, 0, 0, watch.monotonic(), True)
        for invalid in ("propose {}", "propose junk", "trigger ", "notify 正常通知", "trigger a\nb"):
            task = asyncio.get_running_loop().create_future()
            task.set_result(invalid)
            self.assertFalse(watch._can_supersede(task, sample, self.phone))

    async def test_partial_ocr_cannot_create_its_own_editor(self):
        self.phone.reader.read.return_value = [A, B, TITLE]
        for transcript in ("发", "发送", "已发送"):
            with self.assertRaises(plans.UnsupportedAction):
                vision.match([A, B, TITLE], SEND, transcript)
            hint = await self.phone.reader.verify_hint(self.phone, self.phone.frame, SEND, (826, 918),
                                                       transcript, lambda: None, submit=True, ambiguous=False)
            self.assertIsNone(hint)

    async def test_voice_noise_never_promoted_but_stop_remains_immediate(self):
        router = live.Live(self.ctl)
        for line in ("IGNORE", "STOP"):
            with patch.object(self.ctl, "stop", new_callable=AsyncMock) as stop, \
                    patch.object(self.ctl, "start", new_callable=AsyncMock) as start:
                await router.handle(dict(type="input_audio_buffer.speech_started", item_id="i"))
                await router.handle(dict(type="input_audio_buffer.speech_stopped", item_id="i"))
                await router.handle(dict(type="response.created", response={"id":"r"}))
                await router.handle(dict(type="response.done", response=dict(id="r", status="completed",
                    output=[dict(content=[dict(type="output_text", text=line)])])))
                start.assert_not_awaited()
                self.assertEqual(stop.await_count, int(line == "STOP"))

    async def test_repair_keeps_submission_atomic(self):
        edit = dict(action="type", focus=[320, 860], text=BODY.text)
        bad = plan(edit, dict(action="tap", label="发送", submit=True))
        self.assertEqual(await self.run_task("请回复测试", bad, bad), "skip")
        self.send.assert_not_awaited()
        self.assertEqual(self.model.decide.await_count, 2)

    async def test_old_watch_proposal_replans_from_current_scene(self):
        async def decide(scene, ctx, **kw):
            if ctx.get("watch"):
                if scene.seq == 1:
                    self.phone.publish(frame(2, "gray", size=SIZE))
                    return propose(actions=[dict(action="tap", point=[120, 360])])
                return "watch"
            self.assertEqual(scene.seq, 2)
            return "skip 画面不同"
        self.model.decide.side_effect = decide
        await self.ctl.start(GOAL)
        async with asyncio.timeout(2):
            while not self.ctl.observers[GOAL].outcomes:
                await asyncio.sleep(.01)
        self.send.assert_not_awaited()
        self.assertEqual(self.ctl.observers[GOAL].outcomes[-1]["outcome"], "skip")

    async def test_after_plan_ignores_intermediate_editor(self):
        before = self.phone.frame
        self.phone.publish(frame(2, "gray", size=SIZE))
        await self.phone.act("tap", (150, 110), self.phone.frame, lambda: None)
        async def destination():
            await asyncio.sleep(.02)
            self.phone.publish(frame(3, "white", size=SIZE))
        transition = asyncio.create_task(destination())
        after = await self.phone.after_plan(before)
        await transition
        self.assertEqual(after.seq, 3)
        self.assertIsNone(self.phone.last_press)

    async def test_play_the_answer_preserves_reference_for_voice_preview(self):
        self.model.decide.side_effect = ["done 主题曲是李笛的《你不要担心》。", "skip 当前没有播放器"]
        await self.ctl.start("请回答1988的主题曲")
        await self.ctl.worker
        self.assertEqual(self.model.decide.await_count, 1)
        self.send.assert_not_awaited()
        self.ctl.preview_voice("我想要听这首歌")
        await self.ctl.start("我想要听这首歌", voice=True)
        await self.ctl.worker
        ctx = self.model.decide.await_args.args[1]
        self.assertIn("你不要担心", ctx["reference_data"]["answer"])
        self.assertEqual(ctx["current_request"], "我想要听这首歌")
        self.assertEqual(ctx["submission_limit"], "automatic")

    async def test_switch_player_after_takeover_keeps_goal_only(self):
        self.model.decide.side_effect = ["ask 请本人处理协议", "skip 没有找到播放器"]
        await self.ctl.start("播放一首摇滚乐")
        await self.ctl.worker
        await self.ctl.start("改成你换网易云音乐播放吧")
        await self.ctl.worker
        ctx = self.model.decide.await_args.args[1]
        self.assertEqual(ctx["reference_data"], {"request": "播放一首摇滚乐"})
        self.assertEqual(ctx["previous_requests"], [])
        self.assertEqual(ctx["recent_actions"], [])
        self.send.assert_not_awaited()

    async def test_do_not_accept_advice_as_action(self):
        self.model.decide.side_effect = ["done 你可以进入设置切换时区", "done 已处理"]
        await self.ctl.start("帮我打开时区设置")
        await self.ctl.worker
        self.assertEqual(self.model.decide.await_count, 2)
        self.assertIn("No action", self.model.decide.await_args.args[1]["feedback"])
        states = [c.kwargs["state"] for c in self.emit.await_args_list if c.args == ("result",)]
        self.assertEqual(states, ["skip"])
        self.send.assert_not_awaited()

    async def test_recheck_can_act_once_on_same_frame(self):
        async def act(kind, **msg):
            await self.ack(kind, **msg)
            self.phone.publish(frame(2, "gray", size=SIZE))
        self.send.side_effect = act
        self.model.decide.side_effect = [
            "done 请先进入设置", plan(dict(action="tap", point=[85, 256])), "done 已打开设置",
        ]
        await self.ctl.start("可以帮我打开设置吗？")
        await self.ctl.worker
        self.send.assert_awaited_once()
        self.assertEqual(self.model.decide.await_count, 3)

    async def test_information_is_not_an_instruction(self):
        for goal, answer in (("怎么切换时区？", "请先进入设置"), ("不要播放，告诉我歌名", "主题曲是某首歌"),
                             ("现在正在播放的是谁？", "歌名是某首歌"), ("打开设置", "当前就在设置页")):
            with self.subTest(goal=goal):
                self.model.decide.reset_mock()
                self.model.decide.return_value = "done " + answer
                await self.ctl.start(goal)
                await self.ctl.worker
                self.assertEqual(self.model.decide.await_count, 1)
                self.send.assert_not_awaited()

    async def test_referent_lifetime_and_isolation(self):
        from .intent import Reference
        from .controller import plan_context
        ref = Reference.capture("电视剧的主题曲是什么", "done", "歌名是测试")
        self.assertIsNotNone(ref.resolve("帮我播放这首歌"))
        self.assertIsNone(ref.resolve("把这首歌发送给小王"))
        self.assertIsNone(ref.resolve("打开计算器"))
        self.assertIsNone(replace(ref, when=ref.when-121).resolve("帮我播放这首歌"))
        self.assertIsNone(Reference.capture("帮我回复群聊", "done", "已回复"))
        self.assertNotIn("reference_data", plan_context("打开这个", [], [], "", "event",
                                                       targets=True, reference=ref))
        self.ctl.reference = ref
        await self.ctl.stop()
        self.assertIsNone(self.ctl.reference)
