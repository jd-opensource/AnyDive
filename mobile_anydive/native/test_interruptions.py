"""Reproduce delayed transcription, interrupted gestures and queued owner commands."""
import asyncio
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, patch

from . import live, speech, vision, watch
from .parallel import ParallelSession
from .phone import Phone
from .test_phone import frame
from .test_plans import plan


class Interruptions(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.send = AsyncMock(side_effect=self.ack)
        self.device = Phone(self.send, True)
        self.device.empty_draft_guard = True
        self.device.unified = self.device.visual_only = self.device.action_plan = True
        self.device.publish(frame(1))
        self.device.reader = vision.Reader()
        self.device.reader.read = AsyncMock(return_value=[])
        self.addAsyncCleanup(self.device.reader.close)
        self.model = SimpleNamespace(decide=AsyncMock(return_value="skip 测试"))
        self.events = AsyncMock()
        self.ctl = ParallelSession(self.device, self.model, self.events)
        self.voice = live.Live(self.ctl)
        self.voice.continuous = True
        self.addAsyncCleanup(self.ctl.stop)
        self.addAsyncCleanup(self.voice.close)

    async def ack(self, kind, **msg):
        self.device.acknowledge(dict(id=msg["id"], result="ok"))
        self.device.publish(frame(self.device.frame.seq + 1, "gray"))

    async def until(self, condition, timeout=1.5):
        async with asyncio.timeout(timeout):
            while not condition():
                await asyncio.sleep(.005)

    async def begin(self, item):
        await self.voice.handle(dict(type="input_audio_buffer.speech_started", item_id=item))

    async def finish(self, item):
        await self.voice.handle(dict(type="input_audio_buffer.speech_stopped", item_id=item))
        await self.voice.handle(dict(type="response.created", response={"id": item}))

    async def caption(self, item, text):
        await self.voice.handle(dict(type="conversation.item.input_audio_transcription.completed",
                                     item_id=item, transcript=text))

    async def result(self, item, text):
        await self.voice.handle(dict(type="response.done", response=dict(
            id=item, status="completed", output=[dict(content=[dict(type="output_text", text=text)])])))

    async def test_late_destination_and_short_tail_are_one_command(self):
        with patch.object(self.ctl, "start", new_callable=AsyncMock) as start:
            await self.begin("a")
            await self.finish("a")
            await self.begin("b")
            await self.caption("a", "在远足队的群里")
            await self.result("a", "TASK 打开旧目标")
            await self.finish("b")
            await self.caption("b", "请帮我问候一下")
            # Routing finished after a second of silence, with a late
            # third segment 380ms later. Simulate the elapsed first second.
            self.voice.parts[-1].stopped -= .99
            await self.result("b", "TASK 请帮我问候一下")
            await asyncio.sleep(.38)
            start.assert_not_awaited()
            await self.begin("c")
            await self.finish("c")
            await self.caption("c", "领队")
            await self.result("c", "TASK 领队")
            await self.until(lambda: start.await_count, timeout=2)
            start.assert_awaited_once()
            request = start.await_args.args[0]
            self.assertIn("远足队", request)
            self.assertIn("问候", request)
            self.assertIn("领队", request)
            self.assertNotIn("旧目标", request)

    async def test_new_goal_supersedes_blocked_voice_plan(self):
        entered = asyncio.Event()
        async def decide(scene, context, **kwargs):
            if context["current_request"] == "连续浏览相册":
                entered.set()
                await asyncio.Event().wait()
            return "skip 检查完毕"
        self.model.decide.side_effect = decide
        await self.ctl.start("连续浏览相册", voice=True)
        await asyncio.wait_for(entered.wait(), 1)
        await self.ctl.start("打开天气", voice=True)
        await self.until(lambda: self.ctl.worker is None)
        self.assertEqual(list(self.ctl.requests), ["打开天气"])
        self.send.assert_not_awaited()

    async def test_switch_drains_ack_never_issues_old_followup(self):
        gate = asyncio.Event()
        self.addCleanup(gate.set)
        async def slow(kind, **msg):
            await gate.wait()
            await self.ack(kind, **msg)
        self.send.side_effect = slow
        async def decide(scene, context, **kwargs):
            if context["current_request"] == "浏览文章":
                return plan(dict(action="tap", point=[120, 300]))
            return "skip 新任务"
        self.model.decide.side_effect = decide
        await self.ctl.start("浏览文章", voice=True)
        await self.until(lambda: self.device.pending is not None)
        await asyncio.wait_for(self.ctl.start("打开天气", voice=True), .5)
        await self.ctl.start("请帮我打开天气。", voice=True)
        self.assertEqual(len(self.ctl.queue), 1)
        self.assertIsNotNone(self.device.pending)
        gate.set()
        await self.until(lambda: self.ctl.worker is None)
        self.send.assert_awaited_once()
        self.assertEqual(list(self.ctl.requests), ["打开天气"])
        self.assertIsNone(self.device.pending)

    async def test_group_must_not_write_to_member_even_with_visible_header(self):
        self.device.reader.read.return_value = [vision.Word("领队", 160, 40, 220, 60)]
        self.model.decide.return_value = plan(
            dict(action="type", focus=[150, 620], scope="领队", text="早上好"),
            dict(action="tap", scope="领队", label="发送", relation="right_of_editor", submit=True))
        await self.ctl.start("在远足队的群里问候领队", voice=True)
        await self.until(lambda: self.ctl.worker is None)
        self.send.assert_not_awaited()

    async def test_legacy_client_cannot_replace_unverified_draft(self):
        self.device.empty_draft_guard = False
        self.device.reader.read.return_value = [vision.Word("小刘", 160, 40, 260, 62)]
        self.model.decide.return_value = plan(
            dict(action="replace", focus=[150, 620], scope="小刘", text="早上好"),
            dict(action="tap", label="发送", scope="小刘", submit=True))
        await self.ctl.start("跟小刘聊天，说，早上好，发送前让我确认", voice=True)
        await self.until(lambda: self.ctl.worker is None)
        self.send.assert_not_awaited()
        self.assertIsNone(self.ctl.pending_submission)
        self.assertTrue(any("更新 APK" in call.kwargs.get("text", "")
                            for call in self.events.await_args_list))

    async def test_voice_rechecks_existing_editor_even_for_a_replace_plan(self):
        self.device.empty_draft_guard = True
        self.device.reader.read.return_value = [vision.Word("小刘", 160, 40, 260, 62)]
        self.model.decide.return_value = plan(
            dict(action="replace", focus=[150, 620], scope="小刘", text="替换原草稿"),
            dict(action="tap", label="发送", scope="小刘", submit=True))
        async def draft(kind, **msg):
            self.device.acknowledge(dict(id=msg["id"], result="draft_present"))
        self.send.side_effect = draft
        await self.ctl.start("跟小刘聊天，说，替换原草稿，发送前让我确认", voice=True)
        await self.until(lambda: self.ctl.worker is None)
        self.send.assert_awaited_once()
        self.assertTrue(self.send.await_args.kwargs["require_empty"])
        self.assertIsNone(self.ctl.pending_submission)
        self.assertTrue(any("保留原草稿" in call.kwargs.get("text", "")
                            for call in self.events.await_args_list))

    async def test_verified_group_write_allowed(self):
        self.device.reader.read.return_value = [vision.Word("远足队(8)", 160, 40, 260, 62)]
        self.model.decide.side_effect = [plan(
            dict(action="type", focus=[150, 620], scope="远足队(8)", text="早上好")), "skip 结束"]
        await self.ctl.start("在远足队的群里问候领队", voice=True)
        await self.until(lambda: self.ctl.worker is None)
        self.send.assert_awaited_once()
        self.assertEqual(self.send.await_args.kwargs["cmd"], "type")

    async def test_transcript_alone_never_issues_or_broadens_a_command(self):
        for raw, task in (("在读书会群聊里问候同事", "给同事发消息"),
                          ("只写草稿不要发", "发给他"), (None, "打开相机"), ("打开相机", "")):
            self.assertFalse(speech.assemble([speech.Part("a", caption=raw, task=task)]))

    async def test_stop_typed_and_close_invalidate_pending_speech(self):
        with patch.object(self.ctl, "start", new_callable=AsyncMock) as start:
            for i in range(3):
                name = str(i)
                await self.begin(name)
                await self.finish(name)
                await self.caption(name, "打开相机")
                await self.result(name, "TASK 打开相机")
                if i == 0:
                    await self.voice.typed("查看天气")
                elif i == 1:
                    await self.begin("stop")
                    await self.finish("stop")
                    await self.result("stop", "STOP")
                else:
                    await self.voice.close()
                self.assertFalse(self.voice.parts)
                self.assertIsNone(self.voice.flush_task)
            await asyncio.sleep(0)
            start.assert_awaited_once_with("查看天气")

    async def test_explicit_sequence_does_not_interrupt_first_goal(self):
        entered, release = asyncio.Event(), asyncio.Event()
        async def decide(scene, ctx, **kwargs):
            if ctx["current_request"] == "查看日历":
                entered.set()
                await release.wait()
            return "skip 完成测试"
        self.model.decide.side_effect = decide
        await self.ctl.start("查看日历", voice=True)
        await self.until(entered.is_set)
        await self.ctl.start("然后查看天气", voice=True)
        await asyncio.sleep(.01)
        self.assertEqual(self.ctl.current.text, "查看日历")
        release.set()
        await self.until(lambda: self.ctl.worker is None)
        self.assertEqual(list(self.ctl.requests), ["查看日历", "然后查看天气"])

    async def test_clarification_does_not_kill_watch(self):
        async def decide(scene, ctx, **kwargs):
            return "watch" if ctx.get("watch") else "ask 你要看哪个城市的天气？"
        self.model.decide.side_effect = decide
        await self.ctl.start("持续监控新消息并提醒我")
        await self.ctl.start("天气呢", voice=True)
        await self.until(lambda: self.ctl.worker is None)
        self.assertTrue(self.ctl.watching)
        self.assertFalse(self.ctl.halted)
        self.assertTrue(any(c.kwargs.get("state") == "ask" for c in self.events.await_args_list))

    async def test_foreground_preempts_pending_observer_without_ending_subscription(self):
        entered = asyncio.Event()
        async def decide(scene, ctx, **kwargs):
            if ctx.get("watch"):
                return "trigger 甲|在吗|11:40"
            if ctx.get("watch_conversation"):
                entered.set()
                await asyncio.Event().wait()
            return "skip 未找到"
        self.model.decide.side_effect = decide
        await self.ctl.start("持续监控微信并自动回复")
        await self.until(entered.is_set)
        await self.ctl.start("查看日历", voice=True)
        await self.until(lambda: self.ctl.worker is None)
        self.assertTrue(self.ctl.watching)
        self.assertEqual(list(self.ctl.requests), ["查看日历"])
        self.send.assert_not_awaited()

    async def test_trigger_expires_without_new_frame(self):
        async def decide(scene, ctx, **kwargs):
            return "trigger 甲|在吗|11:40" if ctx.get("watch") else "wait"
        self.model.decide.side_effect = decide
        goal = "持续监控微信并自动回复"
        await self.ctl.start(goal)
        monitor = self.ctl.observers[goal]
        await self.until(lambda: monitor.outcomes, timeout=2.4)
        self.assertEqual(monitor.outcomes[-1]["outcome"], "skip")
        self.assertTrue(self.ctl.watching)
        self.send.assert_not_awaited()

    async def test_group_count_and_surface_are_not_new_message_ids(self):
        first = "小组|甲:在吗|11:40"
        self.assertTrue(watch.same_in_flight(first, "小组(3)|甲：在吗|最下方消息"))
        for other in ("小组(3)|乙：在吗|11:40", "小组(3)|甲：在吗|11:41", "另一个组|甲：在吗|11:40"):
            self.assertFalse(watch.same_in_flight(first, other))

    def test_script_variants_can_deduplicate_context_but_not_recipient_names(self):
        parts = [speech.Part("a", caption="在無障礙設置頁面"),
                 speech.Part("b", caption="切換到聽覺", task="在无障碍设置页面，切换到听觉")]
        self.assertEqual(speech.assemble(parts), parts[-1].task)
        self.assertIsNone(speech.destination("切换到听觉分类"))
        self.assertEqual(speech.destination("给康乐队，发条消息"), ("康乐队", False))
        parts = [speech.Part("a", caption="在遠足隊的群裡"),
                 speech.Part("b", caption="問候大家", task="在远足队的群里问候大家")]
        self.assertFalse(speech.assemble(parts))

    def test_no_union_of_separate_actions_or_omitted_draft_constraint(self):
        self.assertFalse(speech.assemble([speech.Part("a", caption="打开相机", task="打开相机"),
                                          speech.Part("b", caption="播放音乐", task="播放音乐")]))
        self.assertFalse(speech.assemble([speech.Part("a", caption="只寫草稿不要發", task="现在发送")]))

    async def phrase(self, item, caption, task):
        await self.begin(item)
        await self.finish(item)
        await self.caption(item, caption)
        self.voice.parts[-1].stopped -= 2
        await self.result(item, "TASK " + task)
        await self.until(lambda: not self.voice.parts)

    async def conflict(self):
        await self.phrase("one", "帮我给小杨发一条消息，说小阳到了", "给小阳发一条消息，说小阳到了")
        self.assertIsNotNone(self.voice.recipient)
        self.send.assert_not_awaited()

    async def test_split_before_name_rejoins_only_an_authorized_request(self):
        request = "给小李发一条消息，问几点集合"
        with patch.object(self.ctl, "start", new_callable=AsyncMock) as start:
            await self.begin("first")
            await self.finish("first")
            await self.begin("second")
            await self.caption("first", "你帮我给")
            await self.finish("second")
            await self.caption("second", "小李发一条消息，问几点集合。")
            self.voice.parts[-1].stopped -= 2
            await self.result("second", "TASK " + request)
            await self.until(lambda: start.await_count)
            start.assert_awaited_once_with(request, voice=True)
        self.send.assert_not_awaited()

    async def test_expired_lead_cannot_run_or_prefetch_on_its_own(self):
        with (patch.object(self.ctl, "start", new_callable=AsyncMock) as start,
              patch.object(self.ctl, "preview_voice") as preview):
            await self.begin("a")
            await self.finish("a")
            await self.caption("a", "麻烦你帮我给，")
            self.voice.parts[-1].stopped -= 2
            await self.voice.handle(dict(type="response.output_text.done", response_id="a",
                                         text="TASK 帮我给"))
            preview.assert_not_called()
            await self.result("a", "TASK 帮我给")
            await self.until(lambda: not self.voice.parts)
            start.assert_not_awaited()
            goal = "给小何发一条消息，说今天下雨，发送前让我确认"
            await self.phrase("b", goal[1:], goal)
            await self.until(lambda: start.await_count)
            start.assert_awaited_once_with(goal, voice=True)

    def test_detached_name_cannot_be_replaced_or_authorize_an_action(self):
        caption = "小何发一条消息，说先等等，先不要发送"
        for task in ("给小河发一条消息，说先等等，先不要发送", "给小何发一条消息，说先等等", ""):
            self.assertFalse(speech.resolve([speech.Part("a", caption=caption, task=task)]))
        self.assertFalse(speech.resolve([speech.Part("a", caption="请帮我给", task="给小猫发消息")]))

    async def empty_tail(self, request, *, pending="", trailing="", late=False):
        await self.begin("speech")
        await self.finish("speech")
        if pending:
            await self.result("speech", "TASK " + pending)
        await self.begin("tail")
        await self.caption("speech", request)
        await self.finish("tail")
        if not late:
            await self.caption("tail", trailing)
        await self.result("tail", "IGNORE")
        if late:
            await self.caption("tail", trailing)

    async def test_empty_followup_after_interrupted_chat_requires_review_and_name(self):
        request = "跟林新聊天，告诉他明天集合"
        self.model.review_utterance = AsyncMock(return_value=True)
        with patch.object(self.ctl, "start", new_callable=AsyncMock) as start:
            await self.empty_tail(request, late=True)
            await self.until(lambda: self.voice.recipient)
            self.model.review_utterance.assert_awaited_once_with(request)
            start.assert_not_awaited()
            await self.voice.typed("收件人是林鑫")
            start.assert_awaited_once_with("跟林鑫聊天，告诉他明天集合，发送前让我确认", voice=True)
        self.send.assert_not_awaited()

    async def test_noise_tail_never_replays_a_completed_command_twice(self):
        self.model.review_utterance = AsyncMock()
        with patch.object(self.ctl, "start", new_callable=AsyncMock) as start:
            await self.empty_tail("打开地图", pending="打开地图")
            await self.until(lambda: start.await_count)
            await self.begin("again")
            await self.finish("again")
            await self.caption("again", "")
            await self.result("again", "IGNORE")
            start.assert_awaited_once_with("打开地图", voice=True)
        self.model.review_utterance.assert_not_awaited()

    async def test_nonempty_suffix_ignored_or_unapproved_never_runs(self):
        self.model.review_utterance = AsyncMock(return_value=False)
        with patch.object(self.ctl, "start", new_callable=AsyncMock) as start:
            await self.empty_tail("打开地图", trailing="算了")
            self.model.review_utterance.assert_not_awaited()
            for request in ("确认发送", "取消", "先不要删除", "我的密码是示例", "打开地图"):
                await self.empty_tail(request)
                await self.until(lambda: not self.voice.parts)
            self.model.review_utterance.assert_awaited_once_with("打开地图")
            start.assert_not_awaited()
        self.send.assert_not_awaited()

    async def test_review_cancelled_by_typed_replacement(self):
        entered = asyncio.Event()
        async def busy(text):
            entered.set()
            await asyncio.Event().wait()
        self.model.review_utterance = busy
        with patch.object(self.ctl, "start", new_callable=AsyncMock) as start:
            await self.empty_tail("打开日历")
            await self.until(entered.is_set)
            await self.voice.typed("打开相机")
            start.assert_awaited_once_with("打开相机")

    async def test_replay_interrupted_chat_to_review_and_single_confirmed_press(self):
        # Real sequence, anonymized. The original speech lost its routing
        # response when a second empty VAD event started immediately after it.
        self.device.fast_demo = self.device.contact_review = self.device.empty_draft_guard = True
        self.model.review_utterance = AsyncMock(return_value=True)
        self.device.reader.read.return_value = [
            vision.Word("微信", 166, 58, 219, 72), vision.Word("微信", 41, 912, 72, 935),
            vision.Word("发现", 230, 910, 280, 931), vision.Word("林英华", 78, 320, 147, 344)]
        await self.empty_tail("跟林妍华聊天，祝贺她完成项目")
        await self.until(lambda: self.voice.suggestion is not None, timeout=2.5)
        self.assertEqual(self.voice.suggestion[1], "林英华")
        self.send.assert_not_awaited()
        self.device.reader.read.return_value = [vision.Word("林英华", 167, 51, 240, 74)]
        body = "恭喜你完成项目！"
        self.model.decide.return_value = plan(
            dict(action="replace", focus=[150, 620], scope="林英华", text=body),
            dict(action="tap", label="发送", scope="林英华", submit=True))
        await self.voice.typed("替换原草稿，选这个联系人")
        await self.until(lambda: self.ctl.worker is None)
        self.assertIsNotNone(self.ctl.pending_submission)
        self.send.assert_awaited_once()
        self.assertNotIn("require_empty", self.send.await_args.kwargs)
        self.device.reader.read.return_value += [
            vision.Word("恭喜你", 100, 600, 200, 620),
            vision.Word("完成项目！", 100, 625, 240, 647),
            vision.Word("发送", 350, 620, 405, 648)]
        for _ in range(2):
            await self.voice.typed("确认发送")
            await self.until(lambda: self.ctl.worker is None)
        self.assertEqual([a.kwargs["cmd"] for a in self.send.await_args_list],
                         ["replace", "tap"])
        self.assertEqual(self.send.await_args.kwargs["expected"], body)
        self.assertIsNone(self.ctl.pending_submission)

    async def test_explicit_editor_authorization_keeps_send_confirmation(self):
        with patch.object(self.ctl, "start", new_callable=AsyncMock) as start:
            await self.conflict()
            await self.voice.typed("替换原草稿，收件人是小洋")
            start.assert_awaited_once_with("替换原草稿，给小洋发一条消息，说小阳到了，发送前让我确认", voice=True)

    async def test_conflict_allows_explicit_third_spelling_but_keeps_original_body(self):
        with patch.object(self.ctl, "start", new_callable=AsyncMock) as start:
            await self.conflict()
            await self.voice.typed("收件人是小洋")
            start.assert_awaited_once_with("给小洋发一条消息，说小阳到了，发送前让我确认", voice=True)
        self.send.assert_not_awaited()

    async def test_chat_recipient_review_does_not_open_an_app(self):
        self.device.fast_demo = self.device.contact_review = True
        text = "跟小刘聊天，说早上好"
        with patch.object(self.ctl, "start", new_callable=AsyncMock) as start:
            await self.phrase("one", text, text)
            self.assertIsNotNone(self.voice.recipient)
            start.assert_not_awaited()
            await self.voice.typed("收件人是小刘")
            start.assert_awaited_once_with(text + "，发送前让我确认", voice=True)
        self.send.assert_not_awaited()

    async def test_visible_choices_are_not_authority_to_write(self):
        self.device.fast_demo = self.device.contact_review = True
        self.device.reader.read.return_value = [
            vision.Word("微信", 176, 40, 238, 76), vision.Word("微信", 32, 912, 79, 937),
            vision.Word("发现", 230, 912, 280, 937), vision.Word("林鑫", 80, 195, 150, 222)]
        await self.phrase("one", "跟林新聊天，说开会", "跟林欣聊天，说开会")
        await self.voice.scan
        self.send.assert_not_awaited()
        self.assertIn("林鑫", self.events.await_args.kwargs["text"])
        self.assertIsNotNone(self.voice.recipient)
        with patch.object(self.ctl, "start", new_callable=AsyncMock) as start:
            await self.voice.typed("收件人是林鑫")
            start.assert_awaited_once_with("跟林鑫聊天，说开会，发送前让我确认", voice=True)

    async def test_spoken_selection_only_restores_visible_suggestion_for_preview(self):
        self.device.fast_demo = self.device.contact_review = True
        self.device.reader.read.return_value = [
            vision.Word("微信", 175, 50, 235, 70), vision.Word("微信", 30, 910, 77, 931),
            vision.Word("发现", 230, 910, 280, 931), vision.Word("杨英华", 75, 200, 166, 222)]
        with patch.object(self.ctl, "start", new_callable=AsyncMock) as start:
            await self.phrase("a", "跟杨宜华聊天，说下周见", "跟杨怡华聊天，说下周见")
            await self.voice.scan
            await self.phrase("b", "选这个联系人。", "选这个联系人")
            await self.until(lambda: start.await_count)
            start.assert_awaited_once_with("跟杨英华聊天，说下周见，发送前让我确认", voice=True)
            await self.voice.typed("选这个联系人")
            self.assertEqual(start.await_count, 1)

    def test_phonetic_suggestions_limit_geometry_and_keep_duplicates(self):
        choice = speech.RecipientChoice("给王新发消息", "王新", "王欣")
        row = vision.Word("王鑫", 84, 156, 160, 178)
        names = [vision.Word("微信", 176, 40, 238, 76), vision.Word("微信", 30, 901, 82, 922),
                 vision.Word("发现", 225, 903, 275, 922), row, row,
                 vision.Word("王星", 90, 270, 160, 295), vision.Word("李新", 90, 344, 160, 370)]
        self.assertEqual(speech.visible_contacts(choice, names, (432, 960)), ("王鑫", "王鑫", "王星"))
        self.assertFalse(speech.visible_contacts(choice, [row], (432, 960)))
        for value in ("群聊", "取消", "小明，确认发送", "确认发送", "其他人"):
            self.assertFalse(choice.restore(value))
        for command in ("通过钉钉跟小何聊天", "在读书群里发消息", "帮我跟小何聊天，说登录密码"):
            self.assertFalse(speech.chat_request(command))

    async def test_choose_recipient_once_and_keep_body_and_preview(self):
        with patch.object(self.ctl, "start", new_callable=AsyncMock) as start:
            await self.conflict()
            start.assert_not_awaited()
            await self.voice.typed("收件人是小杨")
            await self.voice.typed("收件人是小杨")
            start.assert_awaited_once_with("给小杨发一条消息，说小阳到了，发送前让我确认", voice=True)

    async def test_spoken_clarification_requires_exact_caption_and_task(self):
        with patch.object(self.ctl, "start", new_callable=AsyncMock) as start:
            await self.conflict()
            await self.phrase("two", "收件人是小杨", "收件人是小阳")
            start.assert_not_awaited()
            await self.conflict()
            await self.phrase("three", "收件人是小杨。", "收件人是小杨")
            await self.until(lambda: start.await_count)
            self.assertTrue(start.await_args.args[0].endswith("发送前让我确认"))

    async def test_old_choice_expires_on_switch_action_timeout_close_or_wrong_name(self):
        for cause in ("switch", "action", "timeout", "close", "typo"):
            with patch.object(self.ctl, "start", new_callable=AsyncMock) as start:
                await self.conflict()
                if cause == "switch":
                    await self.voice.typed("打开地图")
                    start.reset_mock()
                elif cause == "action":
                    self.device.serial += 1
                elif cause == "timeout":
                    p = self.voice.recipient
                    self.voice.recipient = p[0], p[1]-61, *p[2:]
                elif cause == "close":
                    await self.voice.close()
                elif cause == "typo":
                    await self.voice.typed("收件人是其他人")
                await self.voice.typed("收件人是小杨")
                start.assert_not_awaited()

    def test_recipient_choice_cannot_upgrade_a_draft_or_convert_a_group(self):
        parts = [speech.Part("a", caption="给小杨发消息，只写草稿", task="给小阳发消息，只写草稿")]
        self.assertEqual(speech.resolve(parts).restore("小杨"), "给小杨发消息，只写草稿")
        parts[0].task = "给小阳发消息"
        self.assertFalse(speech.resolve(parts))
        parts[0].caption = "在小杨群里发消息"
        self.assertFalse(speech.resolve(parts))
