"""No network, installed OCR engine, user screenshots or live phone required."""
import asyncio
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, Mock, patch

from . import plans, vision
from .controller import Controller, UnsupportedAction
from .phone import Phone
from .test_phone import frame, submission
from .test_plans import plan

TITLE = vision.Word("测试", 610, 55, 690, 86)
SEND = vision.Word("发送", 802, 512, 850, 542)
EDITOR = vision.Word("你好", 485, 500, 690, 534)


def with_editor(cmd="type"):
    return plan(dict(action=cmd, text="你好", focus=[595, 918], scope="测试"),
                dict(action="tap", scope="测试", label="发送", submit=True))


class ScreenRules(unittest.TestCase):
    def test_local_swipe_bounds_duration_and_legacy_direction(self):
        move = {"action": "swipe", "from": [584, 645], "to": [270, 645], "duration_ms": 260}
        size = (864, 966)
        self.assertEqual(plans.decode(plan(move), size), ("swipe", (584, 645, 270, 645, 260)))
        self.assertEqual(plans.decode(plan(dict(action="swipe", direction="left")), size),
                         ("swipe", "left"))
        for override in ({"from": [864, 2]}, {"to": [-1, 3]}, {"to": [3, 966]},
                         {"from": [True, 3]}, {"to": [1.5, 3]}, {"from": [270, 645]},
                         {"duration_ms": 79}, {"duration_ms": 1501}, {"duration_ms": 110.5},
                         {"direction": "left"}, {"submit": True}):
            with self.subTest(override=override), self.assertRaises(ValueError):
                plans.decode(plan({**move, **override}), size)
        with self.assertRaises(ValueError):
            plans.decode(plan(move, move), size)

    def test_named_point_must_be_current_and_never_submit(self):
        tap = dict(action="tap", label="列表", point=[55, 20])
        later = dict(action="hold", label="预览", scope="列表")
        self.assertEqual(plans.decode(plan(tap, later), (100, 100))[1][0].point, (55, 20))
        for bad in (plan(tap, dict(later, point=[80, 80])), plan(dict(tap, submit=True)),
                    plan(dict(tap, point=[55, 100])), plan(dict(action="type", text="abc", point=[2, 4]))):
            with self.assertRaises(ValueError):
                plans.decode(bad, (100, 100))
        with self.assertRaises(ValueError):
            plans.parse(plan(tap))

    def test_icons_are_not_portable_labels(self):
        for icon in ("★", "＋", "➖", "⋮", "→", "✓", "🗂️"):
            self.assertTrue(vision.icon_label(icon))
        for word in ("★ 已收藏", "B+", "1", "3.5", "查找", "次へ", "موافق", "  "):
            self.assertFalse(vision.icon_label(word))

    def test_scoped_icon_never_redirects_to_a_different_row(self):
        icon = vision.Word("★", 140, 120, 155, 145)
        target = dict(label="★", scope="文档")
        name = vision.Word("文档", 20, 51, 70, 82)
        self.assertEqual(vision.match([name, icon], target, hint=(146, 70), current=True), (146, 70))
        duplicate = vision.Word("文档", 20, 120, 70, 145)
        for words, hint, current in (([name, icon], (146, 70), False), ([icon], (146, 70), True),
                                    ([name, icon], (146, 130), True),
                                    ([name, duplicate, icon], (146, 130), True),
                                    ([name, icon], (146, 200), True)):
            with self.assertRaises(plans.UnsupportedAction):
                vision.match(words, target, hint=hint, current=current)

    def test_ocr_glyph_and_duplicate_label_handling(self):
        decorated = vision.Word("◎ 播放全部", 14, 158, 130, 186)
        second = vision.Word("播放全部", 48, 730, 178, 768)
        target = dict(label="播放全部")
        self.assertEqual(vision.match([decorated], target), decorated.center)
        self.assertEqual(vision.match([decorated, second], target), second.center)
        same = vision.Word("播放全部", 14, 158, 130, 186)
        self.assertEqual(vision.match([same, second], target, hint=(75, 750)), second.center)
        for words, match_target, hint in (([same, second], target, (200, 200)),
                                          ([decorated], dict(label="播放"), None),
                                          ([decorated], dict(target, scope="门徒"), (40, 160)),
                                          ([decorated], dict(target, same_window=True), None),
                                          ([], target, (40, 160))):
            with self.assertRaises(UnsupportedAction):
                vision.match(words, match_target, hint=hint)

    def test_numeric_plan_cannot_tap_a_sidebar_digit(self):
        target = dict(label="0", scope="换算工具", keypad=True)
        def digit(label, x, y):
            return vision.Word(label, x-8, y-10, x+8, y+10)
        sidebar = digit("0", 105, 875)
        grid = [digit("换算工具", 130, 71), digit("2", 541, 784), digit("00", 432, 873)]
        zero = digit("0", 542, 873)
        self.assertEqual(vision.match(grid + [sidebar, zero], target), zero.center)
        for words in [grid + [sidebar], grid + [zero, zero], [grid[0], zero]]:
            with self.assertRaises(UnsupportedAction) as blocked:
                vision.match(words, target)
            self.assertEqual(blocked.exception.code, "keypad_uncertain")

    def test_moving_thumbnail_requires_spatial_and_text_evidence(self):
        card = vision.Word("w 2048小游您", 468, 758, 528, 772)
        target = dict(label="2048 小游戏")
        self.assertEqual(vision.match([card], target, hint=(505, 810)), card.center)
        for words, hint in (([card], None), ([card], (200, 400)), ([card, card], (505, 810)),
                            ([vision.Word("2049小游戏", 468, 758, 528, 772)], (505, 810))):
            with self.assertRaises(UnsupportedAction):
                vision.match(words, target, hint=hint)

    def test_focus_is_a_current_first_edit_hint_only(self):
        edit = dict(action="type", text="你好", scope="测试", focus=[20, 80])
        tap = dict(action="tap", label="搜索")
        self.assertEqual(plans.decode(plan(edit), (100, 100))[1][0].focus, (20, 80))
        for bad in (plan(tap, edit), plan(dict(tap, focus=[20, 80])),
                    *(plan(dict(edit, focus=p)) for p in ([100, 80], [20, -1], [True, 1], [1], "a"))):
            with self.assertRaises(ValueError):
                plans.decode(bad, (100, 100))
        with self.assertRaises(ValueError):
            plans.parse(plan(edit))

    def test_labels_are_exact_and_unique(self):
        target = dict(label="发送", scope="测试")
        self.assertEqual(vision.match([TITLE, SEND], target), (826, 527))
        for words, code in (([TITLE, EDITOR], "target_missing"),
                            ([TITLE, SEND, SEND], "target_ambiguous"),
                            ([SEND], "scope_changed"),
                            ([TITLE, vision.Word("已发送", 0, 1, 2, 3)], "target_missing")):
            with self.assertRaises(UnsupportedAction) as result:
                vision.match(words, target)
            self.assertEqual(result.exception.code, code)

    def test_relation_uses_current_editor_text_not_old_coordinates(self):
        target = dict(label="发送", relation="right_of_editor")
        old = vision.Word("发送", 804, 386, 848, 416)
        self.assertEqual(vision.match([EDITOR, old, SEND], target, "你好"), (826, 527))
        with self.assertRaises(UnsupportedAction):
            vision.match([EDITOR, old], target, "你好")

    def test_only_a_current_single_navigation_action_can_use_points(self):
        raw = dict(action="tap", point=[55, 20])
        self.assertEqual(plans.decode(plan(raw), (100, 100)), ("tap", (55, 20)))
        self.assertEqual(plans.decode(plan(dict(action="back")), (100, 100)), ("back", None))
        for bad in (plan(raw, raw), plan(dict(raw, submit=True)), plan(dict(raw, point=[100, 0])),
                    plan(dict(raw, point=[True, 1])), "tap 55 20", "type 文本\ndraft 55 20 甲|旧内容"):
            with self.assertRaises(ValueError):
                plans.decode(bad, (100, 100))
        self.assertNotIn("draft X Y", plans.PROTOCOL)
        self.assertNotIn("You may instead", plans.PROTOCOL)


class ReaderTiming(unittest.IsolatedAsyncioTestCase):
    async def test_only_cold_start_gets_extended_deadline(self):
        proc = Mock()
        proc.stdin.drain = AsyncMock()
        proc.stdout.readline = AsyncMock(return_value=b"[]")
        reader = vision.Reader()
        with patch.object(asyncio, "create_subprocess_exec", return_value=proc) as start, \
                patch.object(asyncio, "timeout", wraps=asyncio.timeout) as timeout:
            image = SimpleNamespace(size=(100, 100))
            first = SimpleNamespace(seq=1, jpeg=b"first", image=image)
            await reader.read(first)
            await reader.read(first)
            await reader.read(SimpleNamespace(seq=2, jpeg=b"second", image=image))
        start.assert_awaited_once()
        self.assertEqual([args.args[0] for args in timeout.call_args_list], [6, 3])
        self.assertEqual(proc.stdout.readline.await_count, 2)


class PipelinedOCR(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.phone = Phone(AsyncMock(), True)
        self.phone.publish(frame(1))
        self.reader = vision.PipelinedReader(self.phone)
        self.reader.quiet = 0
        self.addAsyncCleanup(self.reader.close)

    async def prepare(self, read):
        self.reader.ahead.read = AsyncMock(side_effect=read)

        async def wait_for_start():
            async with asyncio.timeout(1):
                while not self.reader.ahead.read.await_count:
                    await asyncio.sleep(.001)

        await self.reader.during_plan(asyncio.create_task(wait_for_start()))

    async def test_exact_capture_shares_inflight_work_and_keeps_ambiguity_check(self):
        release = asyncio.Event()

        async def recognize(scene):
            await release.wait()
            return [TITLE, SEND, vision.Word("发送", 180, 150, 225, 190)]

        await self.prepare(recognize)
        task = asyncio.create_task(self.reader.locate(
            self.phone, {"label": "发送"}, None, lambda: None))
        await asyncio.sleep(0)
        self.assertFalse(task.done())
        release.set()
        with self.assertRaises(UnsupportedAction) as error:
            await task
        self.assertEqual(error.exception.code, "target_ambiguous")
        self.reader.ahead.read.assert_awaited_once()
        self.assertIsNone(self.reader.process)

    async def test_late_frame_during_lookup_never_returns_previous_coordinate(self):
        release = asyncio.Event()

        async def recognize(scene):
            await release.wait()
            return [SEND]

        await self.prepare(recognize)
        label = vision.Word("发送", 100, 150, 150, 180)
        with patch.object(vision.Reader, "read", AsyncMock(return_value=[label])) as fallback:
            task = asyncio.create_task(self.reader.locate(
                self.phone, {"label": "发送"}, None, lambda: None))
            await asyncio.sleep(0)
            self.phone.publish(frame(2, "gray"))
            release.set()
            self.assertEqual(await task, label.center)
            fallback.assert_awaited_once_with(self.phone.frame)

    async def test_new_scene_does_not_wait_for_stale_job_even_with_identical_pixels(self):
        async def stuck(scene):
            await asyncio.Event().wait()

        await self.prepare(stuck)
        self.phone.pause_screen(1)
        self.phone.publish(frame(2))
        with patch.object(vision.Reader, "read", AsyncMock(return_value=[TITLE])) as fallback:
            self.assertEqual(await asyncio.wait_for(self.reader.read(self.phone.frame), .5), [TITLE])
            fallback.assert_awaited_once_with(self.phone.frame)
            self.assertFalse(self.reader.job.done())

    async def test_recognition_failure_falls_back_to_normal_lookup(self):
        await self.prepare(UnsupportedAction("error", code="vision_error"))
        with patch.object(vision.Reader, "read", AsyncMock(return_value=[TITLE])) as fallback:
            self.assertEqual(await self.reader.read(self.phone.frame), [TITLE])
            fallback.assert_awaited_once()

    async def test_interrupted_editor_does_not_promote_pending_recognition(self):
        await self.prepare([[SEND]])
        self.phone.edit_epoch += 1
        with patch.object(vision.Reader, "read", AsyncMock(return_value=[TITLE])) as fallback:
            self.assertEqual(await self.reader.read(self.phone.frame), [TITLE])
            fallback.assert_awaited_once()

    async def test_stop_tracker_on_cancel_and_keep_exact_frame_usable(self):
        started = asyncio.Event()

        async def recognize(scene):
            started.set()
            return [TITLE]

        self.reader.ahead.read = AsyncMock(side_effect=recognize)
        request = asyncio.create_task(asyncio.Event().wait())
        job = asyncio.create_task(self.reader.during_plan(request))
        await asyncio.wait_for(started.wait(), 1)
        request.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await job
        self.assertEqual(await self.reader.read(self.phone.frame), [TITLE])
        self.phone.publish(frame(2, "gray"))
        await asyncio.sleep(.01)
        self.reader.ahead.read.assert_awaited_once()

    async def test_follow_latest_capture_but_cap_work_and_stop_on_close(self):
        async def recognize(scene):
            self.phone.publish(frame(scene.seq + 1, "gray"))
            if scene.seq == 2:
                await asyncio.Event().wait()
            return [TITLE]

        self.reader.ahead.read = AsyncMock(side_effect=recognize)
        await asyncio.wait_for(self.reader._follow(0), 1)
        await asyncio.sleep(0)
        self.assertEqual([c.args[0].seq for c in self.reader.ahead.read.await_args_list], [1, 2])
        job = self.reader.job
        self.assertFalse(job.done())
        await self.reader.close()
        self.assertTrue(job.cancelled())


class VisualExecution(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.wire = AsyncMock(side_effect=self.ack)
        self.phone = Phone(self.wire, True)
        self.phone.unified = self.phone.visual_only = self.phone.action_plan = True
        self.phone.publish(frame(1, size=(864, 966)))
        self.phone.reader = vision.Reader()
        self.phone.reader.read = AsyncMock(return_value=[TITLE, EDITOR, SEND])
        self.addAsyncCleanup(self.phone.reader.close)
        self.model = SimpleNamespace(decide=AsyncMock())
        self.events = AsyncMock()
        self.ctl = Controller(self.phone, self.model, self.events, duplex=True)
        self.ctl.continuous = True
        self.addAsyncCleanup(self.ctl.stop)

    async def ack(self, kind, **msg):
        self.phone.acknowledge(dict(id=msg["id"], result="ok"))

    async def goal(self, *answers):
        self.model.decide.side_effect = answers
        await self.ctl.start("回复测试")
        await asyncio.wait_for(self.ctl.job, 2)
        return [call.kwargs for call in self.wire.await_args_list]

    async def navigation(self, goal, action):
        async def ack(kind, **msg):
            await self.ack(kind, **msg)
            self.phone.publish(frame(self.phone.frame.seq + 1, "gray", size=(864, 966)))
        self.wire.side_effect = ack
        self.model.decide.side_effect = [plan(action), "done 已完成"]
        await self.ctl.start(goal)
        await asyncio.wait_for(self.ctl.job, 2)
        self.wire.assert_awaited_once()
        self.assertEqual(self.ctl.outcome, "done")
        return self.wire.await_args.kwargs

    async def test_thumbnail_uses_current_point_without_ocr(self):
        self.phone.reader.read.return_value = [vision.Word("w 2048小游您", 468, 758, 528, 772)]
        msg = await self.navigation("打开游戏", dict(action="tap", point=[505, 765], label="2048 小游戏"))
        self.assertEqual((msg["cmd"], msg["value"]), ("tap", [505, 765]))
        self.assertNotIn("target", msg)
        self.phone.reader.read.assert_not_awaited()

    async def post_action_review(self, answer):
        async def ack(kind, **msg):
            await self.ack(kind, **msg)
            self.phone.publish(frame(2, "gray", size=(864, 966)))
        self.wire.side_effect = ack
        self.model.decide.side_effect = [plan(dict(action="tap", point=[658, 313])), "wait", answer]
        await self.ctl.start("苹果加一份")
        await asyncio.wait_for(self.ctl.job, 3)
        self.wire.assert_awaited_once()
        self.assertEqual(self.model.decide.await_count, 3)
        self.assertTrue(self.model.decide.await_args.args[1]["verify_result"])
        self.assertEqual([f.seq for f in self.model.decide.await_args.args[1]["past_frames"]], [1])
        self.assertEqual(self.model.decide.await_args.args[0].seq, 2)

    async def test_static_result_is_reviewed_once(self):
        await self.post_action_review("done 数量为一")
        self.assertEqual(self.ctl.outcome, "done")

    async def test_review_cannot_repeat_a_click(self):
        await self.post_action_review(plan(dict(action="tap", point=[658, 313])))
        self.assertEqual(self.ctl.outcome, "skip")

    async def test_quantity_does_not_move_to_another_row(self):
        self.phone.visual_only = False
        self.phone.reader.read.return_value = [vision.Word("＋", 640, 130, 690, 170)]
        msg = await self.navigation("苹果加一份", dict(action="tap", point=[658, 313], label="+"))
        self.assertEqual(msg["value"], [658, 313])
        self.phone.reader.read.assert_not_awaited()

    async def test_layout_spacing_only_for_current_unscoped_navigation(self):
        self.phone.visual_only = False
        label = "示例 10:30 内容"
        original = {"label": label}
        current = self.phone.frame
        await self.phone.act("tap", (200, 120), current, lambda: None, target=original)
        self.assertTrue(self.wire.await_args.kwargs["target"]["layout_spacing"])
        self.assertEqual(original, {"label": label})
        for point, target in [(None, original), ((200, 120), {**original, "scope": "标题"})]:
            await self.phone.act("tap", point, current, lambda: None, target=target)
            self.assertNotIn("layout_spacing", self.wire.await_args.kwargs["target"])
        self.phone.publish(frame(2, "gray", size=(864, 966)))
        await self.phone.act("tap", (200, 120), current, lambda: None, target=original)
        self.assertNotIn("layout_spacing", self.wire.await_args.kwargs["target"])

    async def test_identical_target_row_survives_an_unrelated_refresh(self):
        old = self.phone.frame
        self.phone.publish(frame(2, size=(864, 966)))
        await self.phone.act("tap", (218, 313), old, lambda: None, target={"label": "外文曲目"})
        self.assertEqual(self.wire.await_args.kwargs["value"], [218, 313])
        self.phone.reader.read.assert_not_awaited()

    async def test_even_a_small_local_change_requires_fresh_target_lookup(self):
        old = self.phone.frame
        self.phone.publish(frame(2, size=(864, 966)))
        self.phone.frame.image.putpixel((218, 313), (160, 160, 160))
        self.phone.reader.read.return_value = [vision.Word("曲目", 220, 400, 280, 440)]
        await self.phone.act("tap", (218, 313), old, lambda: None, target={"label": "曲目"})
        self.assertEqual(self.wire.await_args.kwargs["value"], [250, 420])

    async def test_stale_quantity_point_is_not_reused(self):
        old = self.phone.frame
        self.phone.publish(frame(2, "gray", size=(864, 966)))
        with self.assertRaises(plans.UnsupportedAction):
            await self.phone.act("tap", (658, 313), old, lambda: None, target={"label": "＋"})
        self.wire.assert_not_awaited()

    async def test_swipe_inside_board_reaches_phone_unchanged(self):
        msg = await self.navigation("玩游戏", {"action": "swipe", "from": [575, 643],
                                               "to": [285, 643], "duration_ms": 250})
        self.assertEqual((msg["cmd"], msg["value"]), ("swipe", [575, 643, 285, 643, 250]))
        self.phone.reader.read.assert_not_awaited()

    async def test_current_point_does_not_override_protected_operation(self):
        sent = await self.goal(plan(dict(action="tap", label="付款", point=[100, 200])))
        self.assertFalse(sent)
        self.assertEqual(self.ctl.outcome, "ask")

    async def test_refresh_resolves_moved_label_before_tapping(self):
        old = self.phone.frame
        self.phone.publish(frame(2, "gray", size=(864, 966)))
        self.phone.reader.read.return_value = [vision.Word("播放全部", 20, 120, 100, 160)]
        await self.phone.act("tap", (450, 730), old, lambda: None, target=dict(label="播放全部"))
        self.assertEqual(self.wire.await_args.kwargs["value"], [60, 140])
        self.wire.assert_awaited_once()

    async def test_icon_discovered_from_same_scope_without_a_new_request(self):
        self.phone.reader.read.return_value = [TITLE]
        msg = await self.navigation("播放歌曲", dict(action="tap", scope="测试", label="播放",
                                                   point=[216, 830]))
        self.assertEqual(msg["value"], [216, 830])
        self.assertEqual(self.model.decide.await_count, 2)

    async def test_demo_uses_indicated_row_in_split_view(self):
        self.phone.fast_demo = True
        self.phone.reader.read.return_value = [
            vision.Word("锁屏", 607, 56, 652, 96),
            vision.Word("自动锁屏", 90, 127, 175, 150),
            vision.Word("自动锁屏", 430, 173, 516, 202)]
        msg = await self.navigation("打开自动锁屏选项", dict(
            action="tap", point=[634, 190], label="自动锁屏", scope="锁屏"))
        self.assertEqual(msg["value"], [634, 190])
        self.phone.reader.read.assert_not_awaited()

    async def demo_query(self, last):
        self.phone.fast_demo = True
        self.phone.reader.read.return_value = [vision.Word("搜索", 780, 58, 832, 90)]
        async def reply(kind, **msg):
            if msg["id"] < 3:
                return await self.focus_receipt(kind, **msg)
            await self.ack(kind, **msg)
            if msg["id"] == 4:
                self.phone.publish(frame(3, "black", size=(864, 966)))
        self.wire.side_effect = reply
        self.model.decide.side_effect = [plan(
            dict(action="type", focus=[364, 146], text="2048 在线游戏", scope="Explore"),
            last), "done 显示结果"]
        await self.ctl.start("打开浏览器并玩一个2048游戏")
        await asyncio.wait_for(self.ctl.job, 2)
        self.assertEqual(self.ctl.outcome, "done")
        self.assertEqual(self.model.decide.await_count, 2)
        return [(call.kwargs["cmd"], call.kwargs["value"]) for call in self.wire.await_args_list]

    async def test_demo_homepage_disappears_on_focus(self):
        sent = await self.demo_query(dict(action="tap", label="搜索", scope="Explore"))
        self.assertEqual(sent, [("type", "2048 在线游戏"), ("tap", [364, 146]),
                                ("type", "2048 在线游戏"), ("tap", [806, 74])])
        self.phone.reader.read.assert_awaited_once()

    async def test_demo_keyboard_search_needs_no_ocr(self):
        sent = await self.demo_query(dict(action="enter"))
        self.assertEqual(sent, [("type", "2048 在线游戏"), ("tap", [364, 146]),
                                ("type", "2048 在线游戏"), ("enter", None)])
        self.phone.reader.read.assert_not_awaited()

    async def test_demo_keeps_editor_scope_and_receipts_for_messages(self):
        self.phone.fast_demo = True
        self.wire.side_effect = self.focus_receipt
        sent = await self.goal(with_editor())
        self.assertEqual([m["cmd"] for m in sent], ["type", "tap", "type", "tap"])
        self.assertEqual(sent[-1]["expected"], "你好")
        self.assertEqual(self.phone.reader.read.await_count, 3)

    async def test_demo_cannot_send_by_keyboard_or_tap_payment(self):
        self.phone.fast_demo = True
        query = plan(dict(action="type", text="你好"), dict(action="enter"))
        with self.assertRaises(ValueError):
            plans.decode(query, (864, 966))
        self.assertEqual(await self.goal(query), [])
        self.assertEqual(await self.goal(plan(dict(action="tap", label="付款", point=[150, 80]))), [])
        self.assertEqual(self.ctl.outcome, "ask")

    async def test_waits_for_button_after_ime_and_no_tree_command(self):
        async def read(scene):
            if scene.seq == 1:
                return [TITLE]
            if scene.seq == 2:
                asyncio.get_running_loop().call_later(.02, self.phone.publish, frame(3, size=(864, 966)))
                return [TITLE, EDITOR]
            return [TITLE, EDITOR, SEND]
        self.phone.reader.read.side_effect = read
        async def ack(kind, **msg):
            await self.ack(kind, **msg)
            if msg["cmd"] == "type":
                self.phone.publish(frame(2, size=(864, 966)))
        self.wire.side_effect = ack
        sent = await self.goal(submission())
        self.assertEqual([m["cmd"] for m in sent], ["type", "tap"])
        self.assertTrue(all("target" not in m for m in sent))
        self.assertEqual(sent[1]["value"], [826, 527])
        self.assertEqual(sent[1]["expected"], "你好")
        self.assertEqual(sent[1]["frame"], 3)
        self.model.decide.assert_awaited_once()

    async def test_ocr_miss_after_edit_uses_latest_screen_without_retyping(self):
        # The result and the query have the same label but no horizontal overlap.
        self.phone.reader.read.return_value = [
            vision.Word("中国", 600, 54, 680, 84),
            vision.Word("中国", 40, 200, 100, 240)]
        async def ack(kind, **msg):
            await self.ack(kind, **msg)
            if msg["cmd"] == "type":
                self.phone.publish(frame(2, "gray", size=(864, 966)))
        self.wire.side_effect = ack
        original = plan(dict(action="type", text="中国", focus=[640, 69]),
                        dict(action="tap", label="中国", relation="below_editor", submit=True))
        self.model.decide.side_effect = [original, "locate 62 220"]
        await self.ctl.start("选择中国")
        await asyncio.wait_for(self.ctl.job, 3)
        self.assertEqual(self.model.decide.await_count, 2)
        scene, ctx = self.model.decide.await_args.args
        self.assertEqual(scene.seq, 2)
        self.assertTrue(ctx["locate_target"])
        self.assertEqual(ctx["recent_actions"], ["type 中国"])
        self.assertEqual(ctx["reason"], "target_missing")
        self.assertTrue(ctx["submit"])
        sent = [call.kwargs for call in self.wire.await_args_list]
        self.assertEqual([(m["cmd"], m["value"]) for m in sent],
                         [("type", "中国"), ("tap", [70, 220])])
        self.assertEqual(sent[-1]["expected"], "中国")
        self.assertEqual(self.ctl.outcome, "pressed")

    async def test_static_ambiguous_navigation_resolved_by_one_model_read(self):
        self.phone.reader.read.return_value = [TITLE, vision.Word("测试", 10, 56, 60, 86)]
        self.model.decide.side_effect = [plan(dict(action="hold", label="测试")),
                                         "locate 36 70", "done 已选中"]
        async def ack(kind, **msg):
            await self.ack(kind, **msg)
            self.phone.publish(frame(2, "gray", size=(864, 966)))
        self.wire.side_effect = ack
        await self.ctl.start("长按左侧的测试")
        await asyncio.wait_for(self.ctl.job, 2)
        self.wire.assert_awaited_once()
        self.assertEqual(self.wire.await_args.kwargs["cmd"], "hold")
        self.assertEqual(self.wire.await_args.kwargs["value"], [35, 71])
        self.assertEqual(self.model.decide.await_args_list[1].args[1]["reason"], "target_ambiguous")
        self.assertEqual(self.ctl.outcome, "done")

    async def test_missing_submit_never_accepts_unverified_or_replayed_actions(self):
        self.phone.reader.read.return_value = [TITLE, EDITOR]
        self.phone.reader.locate = AsyncMock(side_effect=[
            None, UnsupportedAction("未找到控件", code="target_missing")] * 5)
        for answer in ("locate 826 527", "locate 864 400", "locate 600 510",
                       submission(), "skip"):
            with self.subTest(answer=answer):
                self.wire.reset_mock()
                self.model.decide.reset_mock()
                sent = await self.goal(submission(), answer)
                self.assertEqual([m["cmd"] for m in sent], ["type"])
                self.assertEqual(self.model.decide.await_count, 2)
                self.assertEqual(self.ctl.outcome, "skip")

    async def test_relocation_discarded_if_screen_changes_during_inference(self):
        self.phone.reader.locate = AsyncMock(side_effect=UnsupportedAction(
            "未找到控件", code="target_missing"))
        async def decide(scene, context, **kwargs):
            if context.get("locate_target"):
                self.phone.publish(frame(2, "black", size=(864, 966)))
                return "locate 650 73"
            if scene.seq == 2:
                return "skip 已切换页面"
            return plan(dict(action="tap", label="测试"))
        self.model.decide.side_effect = decide
        await self.ctl.start("点测试")
        await asyncio.wait_for(self.ctl.job, 2)
        self.wire.assert_not_awaited()
        self.assertTrue(self.model.decide.await_args_list[1].args[1]["locate_target"])

    async def test_phone_refusal_is_not_a_local_miss(self):
        async def refused(kind, **msg):
            self.phone.acknowledge(dict(id=msg["id"], result="target_missing"))
        self.wire.side_effect = refused
        sent = await self.goal(plan(dict(action="tap", label="测试")))
        self.assertEqual(len(sent), 1)
        self.model.decide.assert_awaited_once()

    async def test_unreadable_label_can_be_located_for_ordinary_navigation(self):
        self.phone.reader.locate = AsyncMock(side_effect=UnsupportedAction(
            "未找到控件", code="target_missing"))
        async def ack(kind, **msg):
            await self.ack(kind, **msg)
            self.phone.publish(frame(2, "black", size=(864, 966)))
        self.wire.side_effect = ack
        self.model.decide.side_effect = [plan(dict(action="tap", label="相册")),
                                         "locate 55 80", "done 已打开"]
        await self.ctl.start("打开相册")
        await asyncio.wait_for(self.ctl.job, 2)
        self.wire.assert_awaited_once()
        self.assertEqual(self.wire.await_args.kwargs["value"], [55, 80])
        self.assertEqual(self.model.decide.await_args_list[1].args[1]["current_request"], "打开相册")
        self.assertEqual(self.ctl.outcome, "done")

    async def test_recovered_submit_with_unknown_receipt_never_retries(self):
        self.phone.reader.locate = AsyncMock(side_effect=[
            None, UnsupportedAction("未找到控件", code="target_missing")])
        async def ack(kind, **msg):
            result = "ok" if msg["cmd"] == "type" else "unknown"
            self.phone.acknowledge(dict(id=msg["id"], result=result))
        self.wire.side_effect = ack
        sent = await self.goal(submission(), "locate 824 527")
        self.assertEqual([m["cmd"] for m in sent], ["type", "tap"])
        self.assertEqual(sent[-1]["expected"], "你好")
        self.assertEqual(self.model.decide.await_count, 2)
        self.assertEqual(self.ctl.outcome, "uncertain")

    async def test_user_edit_interrupts_relocation(self):
        self.phone.reader.locate = AsyncMock(side_effect=UnsupportedAction(
            "未找到控件", code="target_missing"))
        async def decide(scene, context, **kwargs):
            if context.get("locate_target"):
                self.phone.edit_epoch += 1
                return "locate 650 73"
            return plan(dict(action="tap", label="测试"))
        self.model.decide.side_effect = decide
        await self.ctl.start("点测试")
        await asyncio.wait_for(self.ctl.job, 2)
        self.wire.assert_not_awaited()
        self.assertEqual(self.ctl.outcome, "skip")

    async def test_wrong_editor_content_blocks_any_retry(self):
        async def ack(kind, **msg):
            result = "draft_changed" if msg["cmd"] == "tap" else "ok"
            self.phone.acknowledge(dict(id=msg["id"], result=result))
        self.wire.side_effect = ack
        sent = await self.goal(submission(cmd="replace"), "draft 826 527 测试|旧草稿")
        self.assertEqual(len(sent), 2)
        self.assertEqual(self.ctl.outcome, "skip")
        self.assertIn("正文不一致", str(self.events.await_args_list))
        self.model.decide.assert_awaited_once()

    async def test_tree_miss_keeps_original_replacement_in_visual_fallback(self):
        self.phone.visual_only = False
        async def ack(kind, **msg):
            self.phone.acknowledge(dict(id=msg["id"], result="scope_changed" if msg["id"] == 1 else "ok"))
        self.wire.side_effect = ack
        sent = await self.goal(submission(cmd="replace"))
        self.assertEqual([m["cmd"] for m in sent], ["replace", "replace", "tap"])
        self.assertIn("target", sent[0])
        self.assertNotIn("target", sent[1])
        self.assertEqual(sent[1]["value"], "你好")
        self.model.decide.assert_awaited_once()

    async def test_failed_replace_never_replans_into_old_draft(self):
        async def ack(kind, **msg):
            self.phone.acknowledge(dict(id=msg["id"], result="no_focus"))
            self.phone.publish(frame(2, "black", size=(864, 966)))
        self.wire.side_effect = ack
        sent = await self.goal(submission(cmd="replace"), "draft 826 527 测试|旧草稿")
        self.assertEqual([m["cmd"] for m in sent], ["replace"])
        self.assertTrue(self.phone.failed_edit)
        self.assertEqual(self.ctl.outcome, "skip")
        self.assertEqual(self.model.decide.await_count, 2)
        self.assertTrue(self.model.decide.await_args.args[1]["locate_editor"])
        self.phone.unified = False
        await self.goal("draft 826 527 测试|旧草稿")
        self.assertEqual(self.wire.await_count, 1)

    async def focus_receipt(self, kind, **msg):
        result = "no_focus" if msg["id"] == 1 else "ok"
        self.phone.acknowledge(dict(id=msg["id"], result=result))
        if msg["id"] == 2:
            self.phone.publish(frame(2, "gray", size=(864, 966)))

    async def test_refocus_preserves_original_replacement_and_submit(self):
        self.wire.side_effect = self.focus_receipt
        sent = await self.goal(with_editor("replace"))
        self.assertEqual([(m["cmd"], m["value"]) for m in sent], [
            ("replace", "你好"), ("tap", [595, 918]), ("replace", "你好"), ("tap", [826, 527])])
        self.assertEqual(sent[-1]["expected"], "你好")
        self.assertFalse(self.phone.failed_edit)
        self.assertEqual(self.ctl.actions, 3)
        self.assertEqual(self.ctl.outcome, "pressed")
        self.model.decide.assert_awaited_once()

    async def test_short_focus_check_only_on_first_scoped_attempt(self):
        self.phone.visual_only = False
        self.wire.side_effect = self.focus_receipt
        sent = await self.goal(with_editor("replace"))
        self.assertEqual([m["cmd"] for m in sent], ["replace", "tap", "replace", "tap"])
        self.assertEqual(sent[0]["target"], dict(scope="测试", can_refocus=True))
        self.assertEqual(sent[2]["target"], dict(scope="测试"))
        self.assertNotIn("can_refocus", sent[3]["target"])
        self.model.decide.assert_awaited_once()

    async def test_no_hint_can_only_locate_editor(self):
        self.wire.side_effect = self.focus_receipt
        sent = await self.goal(submission(), "focus 595 918")
        self.assertEqual([m["cmd"] for m in sent], ["type", "tap", "type", "tap"])
        self.assertEqual(sent[1]["value"], [595, 918])
        self.assertEqual(sent[2]["value"], sent[0]["value"])
        self.assertTrue(self.model.decide.await_args.args[1]["locate_editor"])

    async def test_existing_focus_does_not_add_a_tap(self):
        sent = await self.goal(with_editor())
        self.assertEqual([m["cmd"] for m in sent], ["type", "tap"])
        self.assertEqual(sent[-1]["value"], [826, 527])

    async def test_bare_pair_only_for_editor_recovery_after_explicit_miss(self):
        self.wire.side_effect = self.focus_receipt
        sent = await self.goal(submission(), "620 69")
        self.assertEqual([m["cmd"] for m in sent], ["type", "tap", "type", "tap"])
        self.assertEqual(sent[1]["value"], [620, 69])
        self.assertEqual(sent[2]["value"], sent[0]["value"])
        self.assertTrue(self.model.decide.await_args.args[1]["locate_editor"])
        with self.assertRaises(ValueError):
            plans.decode("620 69", (864, 966))

    async def test_locator_refuses_extra_actions_outside_screen_or_changed_scene(self):
        source = self.phone.frame
        self.ctl.requests.append("定位输入框")
        step = plans.parse(plan(dict(action="type", text="示例")))[0]
        for answer in ("620 69 tap", "tap 620 69", "864 69", "-1 69", "620 966", None):
            self.model.decide.return_value = answer
            self.assertIsNone(await plans._editor_point(self.ctl, step, source, lambda: None, 1))

        async def switch(*args, **kwargs):
            self.phone.publish(frame(2, "gray", size=(864, 966)))
            return "620 69"
        self.model.decide.side_effect = switch
        self.assertIsNone(await plans._editor_point(self.ctl, step, source, lambda: None, 1))
        self.wire.assert_not_awaited()

    async def test_second_no_focus_never_repeats_or_submits(self):
        async def ack(kind, **msg):
            if msg["cmd"] == "tap":
                return await self.focus_receipt(kind, **msg)
            self.phone.acknowledge(dict(id=msg["id"], result="no_focus"))
        self.wire.side_effect = ack
        sent = await self.goal(with_editor())
        self.assertEqual([m["cmd"] for m in sent], ["type", "tap", "type"])
        self.assertEqual(self.ctl.outcome, "skip")
        self.assertTrue(self.phone.failed_edit)
        self.model.decide.assert_awaited_once()

    async def test_unconfirmed_edit_does_not_refocus_or_replay(self):
        async def ack(kind, **msg):
            self.phone.acknowledge(dict(id=msg["id"], result="edit_failed"))
        self.wire.side_effect = ack
        sent = await self.goal(with_editor())
        self.assertEqual([m["cmd"] for m in sent], ["type"])
        self.assertTrue(self.phone.failed_edit)
        self.model.decide.assert_awaited_once()

    async def test_owner_interruption_during_refocus_cancels_edit(self):
        async def ack(kind, **msg):
            await self.focus_receipt(kind, **msg)
            if msg["cmd"] == "tap":
                self.phone.edit_epoch += 1
        self.wire.side_effect = ack
        sent = await self.goal(with_editor())
        self.assertEqual([m["cmd"] for m in sent], ["type", "tap"])
        self.assertEqual(self.ctl.outcome, "skip")

    async def test_approval_relocates_on_current_screen_and_only_commits_once(self):
        self.model.decide.return_value = with_editor()
        await self.ctl.start("和测试打个招呼，发送前让我确认")
        await self.ctl.job
        self.assertEqual(self.ctl.outcome, "ask")
        self.wire.assert_awaited_once()
        self.assertEqual(self.wire.await_args.kwargs["cmd"], "type")
        self.assertIn("你好", self.events.await_args.kwargs["text"])
        self.phone.publish(frame(2, "gray", size=(864, 966)))
        self.phone.reader.read.return_value = [TITLE, EDITOR, vision.Word("发送", 760, 500, 800, 540)]
        for _ in range(2):
            await self.ctl.start("确认发送")
            await self.ctl.job
        self.assertIsNone(self.ctl.pending_submission)
        self.assertEqual(self.wire.await_count, 2)
        self.assertEqual(self.wire.await_args.kwargs["value"], [780, 520])
        self.assertEqual(self.wire.await_args.kwargs["expected"], "你好")
        self.model.decide.assert_awaited_once()

    async def test_older_phone_rechecks_text_on_confirmation(self):
        self.phone.visual_only = False
        self.model.decide.return_value = with_editor()
        await self.ctl.start("先让我确认，再提交")
        await self.ctl.job
        self.assertEqual(self.ctl.outcome, "ask")
        self.phone.reader.read.return_value = [TITLE, SEND]
        await self.ctl.start("确认提交")
        await self.ctl.job
        self.assertEqual(self.ctl.outcome, "skip")
        self.assertIsNone(self.ctl.pending_submission)
        self.wire.assert_awaited_once()
        self.assertEqual(self.wire.await_args.kwargs["cmd"], "type")

    async def test_review_is_canceled_by_new_task_or_stop(self):
        for interruption in ("停止", "读一下当前画面"):
            self.model.decide.side_effect = [with_editor(), "done 正在浏览"]
            await self.ctl.start("回复测试，先让我确认")
            await self.ctl.job
            self.assertIsNotNone(self.ctl.pending_submission)
            await self.ctl.start(interruption)
            await self.ctl.job
            await self.ctl.start("确认提交")
            await self.ctl.job
            self.assertEqual(self.ctl.outcome, "skip")
            self.wire.assert_awaited_once()
            self.wire.reset_mock()

    async def test_existing_value_never_rewrites_or_commits_changed_text(self):
        async def changed(kind, **msg):
            self.phone.acknowledge(dict(id=msg["id"], result="draft_changed"))
        self.wire.side_effect = changed
        for attempt in (with_editor(), plan(dict(action="tap", point=[820, 520])),
                        plan(dict(action="tap", scope="测试", label="发送", submit=True, expected="你好"))):
            self.model.decide.return_value = attempt
            await self.ctl.start("发出去")
            await self.ctl.job
            self.assertEqual(self.ctl.outcome, "skip")
        self.wire.assert_awaited_once()
        self.assertEqual(self.wire.await_args.kwargs["expected"], "你好")
        self.assertEqual(self.wire.await_args.kwargs["cmd"], "tap")

    async def test_strict_planner_rejects_legacy_dispatch(self):
        self.assertEqual(await self.goal("draft 827 400 测试|旧内容"), [])

    async def test_overlay_has_specific_error(self):
        async def ack(kind, **msg):
            self.phone.acknowledge(dict(id=msg["id"], result="overlay"))
        self.wire.side_effect = ack
        await self.goal(plan(dict(action="tap", label="测试")))
        self.assertIn("悬浮框挡住", str(self.events.await_args_list))
        self.assertNotIn("连接异常", str(self.events.await_args_list))
