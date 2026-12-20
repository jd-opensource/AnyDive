"""General navigation speculation. A request is never an Android operation."""
import asyncio
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, patch

from . import diagnostics, model, navigation, vision
from .controller import plan_context
from .duplex import Duplex
from .live import Live
from .parallel import ParallelSession
from .phone import Phone
from .test_phone import frame
from .test_plans import plan

GOAL = "打开地图"
WORD = vision.Word("地图", 148, 260, 217, 290)
NEXT = plan(dict(action="tap", label="地图", point=[178, 274]))
OLD = plan(dict(action="tap", point=[24, 300]))


class Navigation(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.send = AsyncMock(side_effect=self.ack)
        self.phone = Phone(self.send, True)
        self.phone.unified = self.phone.action_plan = self.phone.visual_only = True
        self.phone.publish(frame(1))
        self.reader = self.phone.reader = vision.PipelinedReader(self.phone)
        self.reader.quiet = .001
        self.reader.ahead.read = AsyncMock(return_value=[WORD])
        self.addAsyncCleanup(self.reader.close)
        self.model = SimpleNamespace(decide=AsyncMock(return_value=NEXT), parallel_navigation=True)
        self.ctl = ParallelSession(self.phone, self.model, AsyncMock())
        self.addAsyncCleanup(self.ctl.stop)
        self.voice = Live(self.ctl)
        self.voice.continuous = True
        self.addAsyncCleanup(self.voice.close)
        self.planner = Duplex(self.phone, self.model, lambda: None, handset=True)
        self.addAsyncCleanup(self.planner.close)
        self.ctx = plan_context(GOAL, [], [], "", targets=True)
        self.trace = []
        self.enterContext(diagnostics.scope(sid="offline"))
        self.enterContext(diagnostics.event_sink(self.trace.append))

    async def ack(self, kind, **m):
        self.phone.acknowledge(dict(id=m["id"], result="ok"))
        self.phone.publish(frame(self.phone.frame.seq + 1, "gray"))

    async def until(self, fn):
        async with asyncio.timeout(2):
            while not fn():
                await asyncio.sleep(.003)

    async def part(self, name, words):
        await self.voice.handle(dict(type="input_audio_buffer.speech_started", item_id=name))
        await self.voice.handle(dict(type="input_audio_buffer.speech_stopped", item_id=name))
        await self.voice.handle(dict(type="response.created", response={"id": name}))
        await self.voice.handle(dict(type="conversation.item.input_audio_transcription.completed",
                                     item_id=name, transcript=words))

    async def route(self, name, line):
        await self.voice.handle(dict(type="response.done", response=dict(
            id=name, status="completed", output=[dict(content=[dict(type="output_text", text=line)])])))

    def test_no_guessing_destinations_or_effects(self):
        self.assertTrue(navigation.verified(NEXT, self.ctx, self.phone.frame, [WORD]))
        for bad in ("打开地图然后删除", "进入聊天", "打开支付页面", "提交订单", "打开短信并回复",
                    "打开权限", "进入账号密码", "持续监控微信", "确认发送", "只写草稿", "打开地图？"):
            self.assertFalse(navigation.destination(bad), bad)
        for line in (OLD, "plan [", "done 已打开", "ask 哪个应用？",
                     plan(dict(action="type", text="地图")),
                     plan(dict(action="tap", label="地图", point=[36, 180])),
                     plan(dict(action="tap", label="相册", point=[178, 274])),
                     plan(dict(action="tap", label="地图", scope="工具", submit=True))):
            self.assertFalse(navigation.verified(line, self.ctx, self.phone.frame, [WORD]), line)
        self.assertFalse(navigation.verified(NEXT, self.ctx, self.phone.frame, [WORD, WORD]))
        similar = vision.Word("地 图", 148, 310, 217, 340)
        self.assertFalse(navigation.verified(NEXT, self.ctx, self.phone.frame, [WORD, similar]))
        self.assertFalse(navigation.verified(NEXT, self.ctx, self.phone.frame, []))

    async def test_voice_prediction_has_no_authority_before_final_route(self):
        await self.part("1", GOAL + "。")
        await self.until(lambda: self.model.decide.await_count)
        self.send.assert_not_awaited()
        self.assertIsNone(self.ctl.worker)
        self.assertEqual(self.ctl.pending[1].warm.origin, "transcript")
        self.voice.parts[0].stopped -= .84
        self.model.decide.return_value = "done 已打开"
        await self.route("1", "TASK " + GOAL)
        await self.until(lambda: self.send.await_count)
        await self.until(lambda: self.ctl.worker is None)
        self.send.assert_awaited_once()
        self.assertTrue(any(e["event"] == "decision.promote" and e["origin"] == "transcript"
                            for e in self.trace))

    async def test_transcript_script_change_does_not_rewrite_the_approved_destination(self):
        await self.part("1", "打開地圖。")
        self.assertEqual(self.ctl.pending[2], GOAL)
        await self.ctl.pending[1].warm.task
        self.model.decide.return_value = "skip 不同目标"
        self.voice.parts[0].stopped -= .84
        await self.route("1", "TASK 打開圖庫")
        await self.until(lambda: self.model.decide.await_count >= 2)
        await self.until(lambda: self.ctl.worker is None)
        self.assertEqual(self.model.decide.await_args.args[1]["current_request"], "打開圖庫")
        self.send.assert_not_awaited()

    async def test_no_transcript_for_sensitive_or_multi_clause_speech(self):
        for text in ("打開密碼", "打開相簿然後刪除", "進入銀行並轉帳", "打開地圖，先不要點"):
            self.ctl.preview_transcript(text)
            self.assertIsNone(self.ctl.pending)
        self.model.decide.assert_not_awaited()

    async def test_voice_stop_ignore_typed_and_qualification_retire_candidate(self):
        for i, cmd in enumerate(("IGNORE", "text", "more", "STOP")):
            self.model.decide.return_value = NEXT
            await self.part(str(i), GOAL)
            candidate = self.ctl.pending[1].warm.task
            await candidate
            if cmd == "text":
                self.model.decide.return_value = "skip 取消"
                await self.voice.typed("查看天气预报")
                await self.until(lambda: not self.ctl.worker)
            elif cmd == "more":
                await self.part("next", "但先别点")
                await self.route("next", "IGNORE")
            else:
                await self.route(str(i), cmd)
            self.assertIsNone(self.ctl.pending)
            self.send.assert_not_awaited()

    async def test_caption_prediction_cannot_cross_frame_or_edit_or_changed_task(self):
        for issue in ("frame", "epoch", "serial", "request"):
            ctx = dict(self.ctx, past_frames=[])
            self.model.decide.side_effect = [NEXT, "skip 失效"]
            self.planner.prefetch(self.phone.frame, ctx, "transcript")
            await self.planner.warm.task
            if issue == "frame":
                self.phone.publish(frame(2, "gray"))
            if issue == "epoch":
                self.phone.edit_epoch += 1
            if issue == "serial":
                self.phone.serial += 1
            if issue == "request":
                ctx = dict(ctx, current_request="打开相册")
            _, line, _ = await self.planner.decide(self.phone.frame, ctx)
            self.assertEqual(line, "skip 失效")

    async def test_only_one_dispatch_after_verified_backup(self):
        cancelled = asyncio.Event()
        async def decide(scene, context, **kw):
            if scene.seq > 1:
                return "done 已打开"
            if self.model.decide.await_count == 1:
                try:
                    await asyncio.Event().wait()
                finally:
                    cancelled.set()
            await self.until(lambda: self.reader.prepared(scene))
            return NEXT
        self.model.decide.side_effect = decide
        await self.ctl.start(GOAL)
        await self.until(lambda: self.ctl.worker is None)
        self.send.assert_awaited_once()
        self.assertTrue(cancelled.is_set())
        self.assertTrue(any(e["event"] == "race.result" and e["result"] == "verified"
                            for e in self.trace))

    async def test_fastest_malformed_or_unverified_never_wins(self):
        async def decide(scene, context, **kw):
            if self.model.decide.await_count == 1:
                await asyncio.sleep(.055)
                return "skip 主路"
            await asyncio.sleep(.02)
            return plan(dict(action="tap", label="相册", point=[178, 274]))
        self.model.decide.side_effect = decide
        _, line, _ = await self.planner.decide(self.phone.frame, self.ctx)
        self.assertEqual(line, "skip 主路")
        self.assertEqual(self.model.decide.await_count, 2)
        self.assertFalse(self.planner.live)

    async def test_switch_during_race_cancels_both_readers(self):
        workers = []
        async def decide(scene, context, **kw):
            if context["current_request"] != GOAL:
                return "skip 结束"
            workers.append(asyncio.current_task())
            await asyncio.Event().wait()
        self.model.decide.side_effect = decide
        await self.ctl.start(GOAL)
        await self.until(lambda: len(workers) == 2)
        await self.ctl.start("查看今日天气")
        await self.until(lambda: not self.ctl.worker)
        self.assertTrue(all(w.cancelled() for w in workers))
        self.send.assert_not_awaited()

    async def test_backup_failure_cannot_break_the_primary(self):
        release = asyncio.Event()
        async def decide(scene, context, **kw):
            if self.model.decide.await_count == 1:
                await release.wait()
                return NEXT
            release.set()
            raise RuntimeError("备用请求超时")
        self.model.decide.side_effect = decide
        _, line, _ = await self.planner.decide(self.phone.frame, self.ctx)
        self.assertEqual(line, NEXT)
        self.assertFalse(self.planner.live)

    async def test_user_input_or_hidden_frame_invalidates_a_scroll_prediction(self):
        self.planner.prefetch(self.phone.frame, self.ctx, "settle")
        candidate = self.planner.warm
        await candidate.task
        self.phone.serial += 1
        self.assertTrue(candidate.stale_scroll(self.phone))
        self.phone.serial -= 1
        self.phone.hidden_through = self.phone.frame.seq
        self.assertFalse(self.planner.current(candidate))
        self.send.assert_not_awaited()

    async def test_only_the_updated_scroll_plan_can_run_after_settling(self):
        before = self.phone.frame
        self.phone.publish(frame(2, "gray"))
        loop = asyncio.get_running_loop()
        loop.call_later(.11, self.phone.publish, frame(3, "blue"))
        async def decide(scene, context, **kw):
            return OLD if scene.seq == 2 else NEXT
        self.model.decide.side_effect = decide
        def predict(f):
            self.planner.prefetch(f, self.ctx, "settle")
        with patch.dict("os.environ", ANYDIVE_SWIPE_PREFETCH="1"):
            final, quiet = await self.phone.after_swipe(before, "up", predict=predict, eager=True)
        self.assertTrue(quiet)
        self.assertEqual([call.args[0].seq for call in self.model.decide.await_args_list], [2, 3])
        self.assertEqual((await self.planner.decide(final, self.ctx))[1], NEXT)
        self.assertEqual(self.planner.stats["discarded"], 1)
        self.send.assert_not_awaited()

    async def test_no_duplicate_for_effects_watch_or_feedback(self):
        for extra in (dict(current_request="给朋友发送一条消息"), dict(watch_evidence="消息"),
                      dict(submission_limit="preview"), dict(feedback="retry"),
                      dict(verify_result=True), dict(reference_data="之前的目标")):
            p = Duplex(self.phone, self.model, lambda: None, handset=True)
            await p.decide(self.phone.frame, dict(self.ctx, **extra))
            self.assertEqual(p.stats["requests"], 1)
            await p.close()

    async def test_opt_out_avoids_transcript_and_backup(self):
        self.model.parallel_navigation = False
        await self.part("1", GOAL)
        self.assertIsNone(self.ctl.pending)
        planner = Duplex(self.phone, self.model, lambda: None, handset=True)
        self.addAsyncCleanup(planner.close)
        await planner.decide(self.phone.frame, self.ctx)
        self.model.decide.assert_awaited_once()

    async def test_coalesced_voice_cannot_leave_its_read_for_another_command(self):
        release = asyncio.Event()
        async def decide(*args, **kwargs):
            await release.wait()
            return "skip 结束"
        self.model.decide.side_effect = decide
        await self.ctl.start(GOAL)
        await self.until(lambda: self.model.decide.await_count == 2)
        self.ctl.preview_transcript(GOAL)
        candidate = self.ctl.pending[1].warm.task
        await self.ctl.start(GOAL, voice=True)
        self.assertIsNone(self.ctl.pending)
        self.assertTrue(candidate.cancelled())
        release.set()
        await self.until(lambda: self.ctl.worker is None)
        self.send.assert_not_awaited()

    async def test_late_navigation_read_cannot_win_after_user_input(self):
        async def decide(scene, context, **kw):
            if self.model.decide.await_count == 1:
                await asyncio.sleep(.06)
                return "skip 主路"
            await self.until(lambda: self.reader.prepared(scene))
            self.phone.serial += 1
            return NEXT
        self.model.decide.side_effect = decide
        _, line, _ = await self.planner.decide(self.phone.frame, self.ctx)
        self.assertEqual(line, "skip 主路")
        self.assertTrue(any(e.get("result") == "unverified" for e in self.trace))

    async def test_shared_visual_request_limit(self):
        client = model.OpenAI("offline")
        self.addAsyncCleanup(client.http.close)
        release = asyncio.Event()
        async def blocked(*a, **kw):
            await release.wait()
        client._decide = AsyncMock(side_effect=blocked)
        tasks = [asyncio.create_task(client.decide(None, {})) for _ in range(6)]
        try:
            await self.until(lambda: client._decide.await_count >= 3)
            self.assertEqual(client._decide.await_count, 3)
            tasks[0].cancel()
            await self.until(lambda: client._decide.await_count >= 4)
            self.assertEqual(client._decide.await_count, 4)
        finally:
            release.set()
            await asyncio.gather(*tasks, return_exceptions=True)
        self.assertEqual(client._decide.await_count, 6)

    def test_chain_needs_matched_labels_in_order_and_no_effects(self):
        chain = dict(self.ctx, current_request="打开应用列表，然后进入地图")
        self.assertFalse(navigation.verified(NEXT, chain, self.phone.frame, [WORD]))
        step = dict(chain, navigation_step=1, recent_actions=["tap 应用列表"])
        self.assertTrue(navigation.verified(NEXT, step, self.phone.frame, [WORD]))
        for bad in ("tap 其他应用", "type 应用列表", "tap 65 320"):
            self.assertFalse(navigation.eligible(dict(step, recent_actions=[bad])))
        for task in ("打开图库，然后删除图片", "先打开应用再点击确认", "进入设置，再打开权限",
                     "打开账户，再进入支付", "打开地图，然后打开地图"):
            self.assertFalse(navigation.eligible(dict(chain, current_request=task)), task)

    def test_cosmetic_redraw_cannot_hide_a_changed_target_or_submission(self):
        from dataclasses import replace
        before = self.phone.frame
        after = replace(before, image=before.image.copy(), seq=before.seq+1)
        after.image.putpixel((18, 79), (113, 104, 204))
        self.assertTrue(navigation.stable_tap(NEXT, before, after))
        for line in (OLD, "done 已完成", plan(dict(action="type", text="abc")),
                     plan(dict(action="tap", label="提交", point=[178, 274])),
                     plan(dict(action="tap", label="发送", submit=True, scope="聊天", expected="abc"))):
            self.assertFalse(navigation.stable_tap(line, before, after))
        after.image.putpixel((178, 274), (113, 104, 204))
        self.assertFalse(navigation.stable_tap(NEXT, before, after))

    async def test_magnified_editor_requires_exact_name_body_button_and_unchanged_frame(self):
        from dataclasses import replace
        scene = self.phone.frame
        speaker = vision.Word("同事", 151, 34, 193, 58)
        coarse = vision.Word("错读文本", 40, 726, 228, 754)
        target = dict(scope="同事", chat_header=True, label="发送", relation="right_of_editor")
        self.reader.read = AsyncMock(return_value=[speaker, coarse])
        y = 38 + 2*max(32, round(scene.image.height*.04))
        ok = [vision.Word("原文", 170, y-10, 324, y+10),
              vision.Word("发送", 738, y-12, 822, y+12)]
        self.reader._recognize = AsyncMock(return_value=ok)
        self.assertEqual(await self.reader.locate(self.phone, target, "原文", lambda: None), (371, 740))
        self.assertIsNone(await self.reader.editor_button(scene, [coarse], target, "原文1"))
        self.reader._recognize.return_value = ok + [ok[1]]
        self.assertIsNone(await self.reader.editor_button(scene, [coarse], target, "原文"))
        self.reader._recognize.return_value = ok
        other = dict(target, scope="他人")
        with self.assertRaises(vision.UnsupportedAction) as error:
            vision._check_header([speaker], other, scene)
        self.assertEqual(error.exception.code, "scope_changed")
        async def redraw(*args):
            self.phone.frame = replace(scene, seq=2)
            return ok
        self.reader._recognize.side_effect = redraw
        with patch("mobile_anydive.native.vision.monotonic", side_effect=[0, 3]):
            with self.assertRaises(vision.UnsupportedAction) as error:
                await self.reader.locate(self.phone, target, "原文", lambda: None)
            self.assertEqual(error.exception.code, "target_missing")

    def test_preparation_only_for_device_lookup_or_explicit_app_request(self):
        from . import intent
        for query in ("如何打开蓝牙", "只告诉我步骤", "下载文件", "帮我下载一个视频",
                      "帮我下载一个游戏然后付款", "安装应用", "删除所有文件"):
            self.assertIsNone(intent.lookup(query), query)
        self.assertEqual(intent.lookup("帮我看一下我的手机里面如何打开字幕吧")["query"], "字幕")
        goal = intent.lookup("帮我下载一个计时器")
        self.assertEqual(goal, dict(kind="store", query="计时器"))
        label = vision.Word("应用商店", 130, 130, 230, 160)
        words = [label, vision.Word("搜索应用", 40, 200, 110, 232)]
        from . import plans
        for action, ok in ((dict(action="tap", label="应用商店", point=[161,145]), True),
                           (dict(action="tap", label="应用商店", point=[300,300]), False),
                           (dict(action="type", text="计时器", focus=[65,212]), True),
                           (dict(action="type", text="支付", focus=[65,212]), False),
                           (dict(action="tap", label="安装"), False),
                           (dict(action="tap", point=[65,212]), False)):
            cmd, steps = plans.decode(plan(action), self.phone.frame.image.size)
            self.assertEqual(intent.check_lookup(goal, cmd, steps, words, []), ok, action)
