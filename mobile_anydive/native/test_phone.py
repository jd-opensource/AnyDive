"""Network-isolated Android handset transport and controller tests."""

import asyncio
from contextlib import redirect_stdout
import io
import json
import secrets
import ssl
import struct
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, Mock, patch

from aiohttp import WSServerHandshakeError
from aiohttp.test_utils import TestClient, TestServer
from PIL import Image

from ..android import changed
from .controller import Controller, parse, repeated_press
from .phone import Phone, application
from .phone_pair import configure


def frame(seq, color="white", size=(432, 960)):
    buf = io.BytesIO()
    Image.new("RGB", size, color).save(buf, "JPEG")
    return b"F" + struct.pack(">Q", seq) + buf.getvalue()


def submission(body="你好", scope="测试", cmd="type"):
    return "plan " + json.dumps([
        dict(action=cmd, text=body),
        dict(action="tap", scope=scope, label="发送", relation="right_of_editor", submit=True),
    ], ensure_ascii=False)


def existing(body="你好", scope="测试", label="发送"):
    return "plan " + json.dumps([
        dict(action="tap", scope=scope, label=label, submit=True, expected=body)
    ], ensure_ascii=False)


def video_frame(seq, button=True):
    # A changing video above a fixed control strip on the Fold 4 inner screen.
    image = Image.new("RGB", (864, 966), "white")
    image.paste("black" if seq % 2 else "gray", (0, 0, 864, 800))
    if button:
        image.paste("black", (724, 852, 748, 876))
    buf = io.BytesIO()
    image.save(buf, "JPEG")
    return b"F" + struct.pack(">Q", seq) + buf.getvalue()


class TestPhone(unittest.IsolatedAsyncioTestCase):
    async def test_blackout_needs_fresh_frame_even_if_pixels_match(self):
        send = AsyncMock()
        phone = Phone(send, True)
        phone.publish(frame(1))
        original = phone.frame
        with self.assertRaises(ValueError):
            phone.pause_screen(2)
        phone.pause_screen(1)
        waiter = asyncio.create_task(phone.wait_for_change(original, timeout=.01))
        phone.heartbeat(1)
        await asyncio.sleep(.03)
        self.assertFalse(waiter.done())
        self.assertFalse(await phone.act("tap", [20, 90], original, lambda: None))
        phone.publish(frame(2))
        self.assertEqual((await asyncio.wait_for(waiter, .2)).seq, 2)
        self.assertEqual([f.seq for f in phone.recent], [2])
        self.assertFalse(await phone.act("type", "旧计划", original, lambda: None))
        send.assert_not_awaited()
        phone.pause_screen(2)
        pending = asyncio.create_task(phone.stable())
        await asyncio.sleep(0)
        phone.disconnect()
        with self.assertRaisesRegex(RuntimeError, "画面已中断"):
            await asyncio.wait_for(pending, .2)

    async def test_sample_immediately_and_wake_on_first_change(self):
        p = Phone(AsyncMock(), True)
        p.publish(frame(1))
        first = await asyncio.wait_for(p.stable(), 0.1)
        observing = asyncio.create_task(p.stable(first))
        await asyncio.sleep(0)
        self.assertFalse(observing.done())
        p.publish(frame(2, "black"))
        self.assertEqual((await asyncio.wait_for(observing, 0.1)).seq, 2)
        waiting = asyncio.create_task(p.stable(p.frame))
        await asyncio.sleep(0)
        p.disconnect()
        with self.assertRaisesRegex(RuntimeError, "画面已中断"):
            await asyncio.wait_for(waiting, 0.1)

    async def test_identical_capture_can_be_the_next_observation(self):
        p = Phone(AsyncMock(), True)
        p.publish(frame(1))
        before = p.frame
        p.publish(frame(2))
        self.assertEqual((await asyncio.wait_for(p.stable(before), .1)).seq, 2)

    async def test_frame_change_during_inference_does_not_cancel_input(self):
        async def ack(kind, **data):
            phone.acknowledge(dict(id=data["id"], result="ok"))
            phone.publish(frame(3))
        async def plan(scene, ctx, **kw):
            if scene.seq == 1:
                phone.publish(frame(2, "black"))
                await asyncio.sleep(.12)
                return "type 测试"
            return "done 已输入"
        send = AsyncMock(side_effect=ack)
        phone = Phone(send, True)
        phone.publish(frame(1))
        decide = AsyncMock(side_effect=plan)
        ctl = Controller(phone, SimpleNamespace(decide=decide), AsyncMock(), duplex=True)
        await ctl.start("输入测试")
        await asyncio.wait_for(ctl.job, 2)
        send.assert_awaited_once_with("execute", id=1, frame=2, cmd="type", value="测试")
        self.assertEqual(decide.await_count, 2)

    async def test_playback_keeps_inflight_decision_and_uses_latest_frame_number(self):
        for duplex in (False, True):
            with self.subTest(duplex=duplex):
                send, emit = AsyncMock(), AsyncMock()
                phone = Phone(send, True)
                for seq in range(1, 4):
                    phone.publish(video_frame(seq))

                async def decide(scene, context, **kwargs):
                    if scene.seq == 3:
                        phone.publish(video_frame(4))
                        await asyncio.sleep(0.12)  # outlive a duplex scene poll
                        return "tap 736 864"
                    phone.publish(video_frame(6, button=False))
                    return "done 播放中"

                async def receive(kind, **values):
                    phone.acknowledge(dict(id=values["id"], result="ok"))
                    phone.publish(video_frame(5, button=False))

                send.side_effect = receive
                model = SimpleNamespace(decide=AsyncMock(side_effect=decide))
                ctl = Controller(phone, model, emit, duplex=duplex)
                await ctl.start("点下方按钮")
                await asyncio.wait_for(ctl.job, 2)
                send.assert_awaited_once_with(
                    "execute", id=1, frame=4, cmd="tap", value=[736, 864]
                )
                self.assertEqual(model.decide.await_count, 2)
                self.assertEqual(emit.await_args.kwargs.get("state"), "done")

    def test_fold4_inner_and_landscape(self):
        for size in ((864, 772), (864, 966), (864, 370)):
            with self.subTest(size=size):
                p = Phone(AsyncMock(), True)
                p.publish(frame(1, size=size))
                w, h = size
                self.assertEqual(p.frame.image.size, size)
                self.assertEqual(p.point(w - 1, h - 1), [w - 1, h - 1])
                self.assertEqual(parse("tap 820 221", size=size), ("tap", (820, 221)))
                self.assertTrue(repeated_press("tap 818 219", "tap", (820, 221), size))
                for line in ("tap 864 0", f"swipe 20 20 50 {h} 300"):
                    with self.assertRaises(ValueError):
                        parse(line, size=size)
                before = p.frame
                p.publish(frame(2, size=size))
                p.frame.image.paste("black", (790, 180, 830, 220))
                self.assertTrue(changed(before, p.frame))
                with self.assertRaises(ValueError):
                    p.publish(frame(3, size=(432, 1008)))

    def test_fold4_cover(self):
        p = Phone(AsyncMock(), True)
        p.publish(frame(1, size=(432, 1008)))
        self.assertEqual(p.point(216, 480), [216, 504])
        self.assertEqual(p.point(10, 0), [0, 0])
        with self.assertRaises(ValueError):
            p.point(9, 100)
        with self.assertRaises(ValueError):
            p.point(421, 100)

    async def test_padding_and_bounds(self):
        p = Phone(AsyncMock(), True)
        p.publish(frame(1, size=(432, 768)))
        self.assertEqual(p.point(216, 480), [216, 384])
        with self.assertRaises(ValueError):
            p.point(216, 30)
        tall = Phone(AsyncMock(), True)
        tall.publish(frame(1, size=(432, 1080)))
        self.assertEqual(tall.point(216, 480), [216, 540])
        with self.assertRaises(ValueError):
            tall.point(0, 500)

    async def test_invalid_images_sequence_and_heartbeat(self):
        p = Phone(AsyncMock(), True)
        p.publish(frame(1))
        for data in (
            frame(1),
            frame(2, size=(435, 960)),
            frame(2, size=(432, 850)),
            b"Fshort",
        ):
            with self.assertRaises(ValueError):
                p.publish(data)
        with self.assertRaises(ValueError):
            p.heartbeat(2)
        p.last -= 4
        self.assertFalse(p.online)
        self.assertFalse(await p.act("home", None, p.frame, lambda: None))
        p.send.assert_not_called()

    async def test_receipt_must_match_disconnect_releases_waiter(self):
        p = Phone(AsyncMock(), True)
        p.publish(frame(1))
        task = asyncio.create_task(p.act("tap", (100, 123), p.frame, lambda: None))
        await asyncio.sleep(0)
        with self.assertRaises(ValueError):
            p.acknowledge(dict(id=2, result="ok"))
        with self.assertRaises(RuntimeError):
            await p.act("home", None, p.frame, lambda: None)
        p.disconnect()
        with self.assertRaises(asyncio.CancelledError):
            await task
        self.assertIsNone(p.pending)

    async def test_scene_change_and_read_only(self):
        p = Phone(AsyncMock(), True)
        p.publish(frame(1))
        before = p.frame
        p.publish(frame(2, "black"))
        p.send.side_effect = lambda kind, **kw: p.acknowledge(dict(id=kw["id"], result="ok"))
        self.assertTrue(await p.act("home", None, before, lambda: None))
        p.send.assert_awaited_once()
        p.send.reset_mock()
        p.control = False
        with self.assertRaises(RuntimeError):
            await p.act("home", None, p.frame, lambda: None)
        p.send.assert_not_called()

    def test_pairing_is_private_and_uses_tls(self):
        token = secrets.token_urlsafe(24)
        for host in ("0.0.0.0", "8.8.8.8", "localhost"):
            with self.assertRaises(ValueError):
                configure(host, 8877, token)
        ctx, pair = configure("192.168.1.2", 8877, token)
        self.assertIsInstance(ctx, ssl.SSLContext)
        self.assertTrue(pair.startswith("wss://192.168.1.2:8877/phone#" + token + "."))
        self.assertEqual(len(pair.rsplit(".", 1)[1]), 64)


class TestPhoneSocket(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.enterContext(patch("mobile_anydive.native.vision.available", return_value=True))
        self.token = secrets.token_urlsafe(24)
        self.model = SimpleNamespace(
            decide=AsyncMock(), http=SimpleNamespace(close=AsyncMock())
        )
        self.client = TestClient(
            TestServer(application(self.token, lambda: self.model))
        )
        await self.client.start_server()
        self.addAsyncCleanup(self.client.close)
        self.headers = {"Authorization": "Bearer " + self.token}

    async def test_exclusive_session_and_no_browser(self):
        for headers in ({}, {**self.headers, "Origin": "https://example.com"}):
            with self.assertRaises(WSServerHandshakeError) as e:
                await self.client.ws_connect("/phone", headers=headers)
            self.assertEqual(e.exception.status, 401)
        ws = await self.client.ws_connect("/phone", headers=self.headers)
        with self.assertRaises(WSServerHandshakeError) as e:
            await self.client.ws_connect("/phone", headers=self.headers)
        self.assertEqual(e.exception.status, 409)
        await ws.close()
        self.model.decide.assert_not_called()

    async def start(self, control=True, size=(432, 960), **extra):
        ws = await self.client.ws_connect("/phone", headers=self.headers)
        self.assertEqual((await ws.receive_json())["kind"], "hello")
        await ws.send_json(
            dict(kind="start", text="测试", control=control, duplex=True,
                 visual_only=True, planner_version=2, action_plan=True, **extra)
        )
        await ws.send_bytes(frame(1, size=size))
        self.assertEqual((await ws.receive_json())["kind"], "ready")
        return ws

    async def until(self, ws, kind):
        async with asyncio.timeout(4):
            while True:
                msg = await ws.receive_json()
                if msg.get("state") == "error" or msg["kind"] in (
                    "execute",
                    "result",
                    kind,
                ):
                    return msg

    async def test_fold4_right_pane(self):
        self.model.decide.side_effect = ['plan [{"action":"tap","point":[750,400]}]', "done 完成"]
        ws = await self.start(size=(864, 772))
        cmd = await self.until(ws, "execute")
        self.assertEqual(cmd["value"], [750, 400])
        await ws.send_json(dict(kind="ack", id=cmd["id"], result="ok"))
        await ws.send_bytes(frame(2, "gray", size=(864, 772)))
        self.assertEqual((await self.until(ws, "result"))["text"], "完成")
        await ws.close()

    async def test_visual_only_handshake_never_dispatches_a_node_request(self):
        from .vision import Word
        self.enterContext(patch("mobile_anydive.native.vision.available", return_value=True))
        self.enterContext(patch("mobile_anydive.native.vision.Reader.read", new=AsyncMock(
            return_value=[Word("测试", 610, 50, 680, 90), Word("你好", 490, 510, 600, 540),
                          Word("发送", 800, 510, 852, 544)])))
        self.model.decide.side_effect = [submission()]
        ws = await self.client.ws_connect("/phone", headers=self.headers)
        self.assertTrue((await ws.receive_json())["visual_targets"])
        await ws.send_json(dict(kind="start", control=True, continuous=True, duplex=True,
                                action_plan=True, visual_only=True, planner_version=2,
                                app_version="0.1.15-dev", text="回复测试"))
        await ws.send_bytes(frame(1, size=(864, 966)))
        write = await self.until(ws, "execute")
        self.assertEqual(write["cmd"], "type")
        self.assertNotIn("target", write)
        await ws.send_json(dict(kind="ack", id=write["id"], result="ok"))
        tap = await self.until(ws, "execute")
        self.assertNotIn("target", tap)
        self.assertEqual((tap["cmd"], tap["value"], tap["expected"]), ("tap", [826, 527], "你好"))
        await ws.send_json(dict(kind="ack", id=tap["id"], result="ok"))
        self.assertEqual((await self.until(ws, "result"))["state"], "done")
        self.model.decide.assert_awaited_once()
        await ws.close()

    async def test_control_rejects_nonvisual_client(self):
        start = dict(kind="start", control=True, continuous=True, visual_only=True,
                     planner_version=2, action_plan=True)
        for invalid in (dict(visual_only=False), dict(action_plan=False),
                        dict(planner_version=1), dict(legacy_controls=True)):
            with self.subTest(invalid=invalid):
                ws = await self.client.ws_connect("/phone", headers=self.headers)
                await ws.receive_json()
                await ws.send_json({**start, **invalid})
                await ws.receive()
                self.assertEqual(ws.close_code, 1008)
        self.model.decide.assert_not_called()

    async def test_action_receipt_then_observe(self):
        self.model.decide.side_effect = ['plan [{"action":"tap","point":[100,200]}]', "done 成功"]
        ws = await self.start()
        cmd = await self.until(ws, "execute")
        self.assertEqual(
            cmd, dict(kind="execute", id=1, frame=1, cmd="tap", value=[100, 200])
        )
        await ws.send_json(dict(kind="ack", id=1, result="ok"))
        await ws.send_bytes(frame(2, "black"))
        msg = await self.until(ws, "result")
        self.assertEqual(msg.get("text"), "成功")
        await ws.close()

    async def test_apk_version_only_logs_valid_versions(self):
        for ver in ("0.1.10-dev", "private string", None, ["no"]):
            with redirect_stdout(io.StringIO()) as output:
                self.model.decide.return_value = "done 测试"
                ws = await self.start(app_version=ver)
                await self.until(ws, "result")
                await ws.close()
            self.assertNotIn("private string", output.getvalue())
            rows = [json.loads(s) for s in output.getvalue().splitlines()]
            start = next(row for row in rows if row["event"] == "session.start")
            self.assertEqual(start["app_version"], ver if ver == "0.1.10-dev" else "unknown")

    async def test_private_trace_links_model_execution_and_ack(self):
        self.model.decide.side_effect = ['plan [{"action":"type","text":"private_input"}]' , "done private_output"]
        with redirect_stdout(io.StringIO()) as output:
            ws = await self.start()
            action = await self.until(ws, "execute")
            await ws.send_json(dict(kind="ack", id=action["id"], result="ok"))
            await ws.send_bytes(frame(2, "gray"))
            self.assertEqual((await self.until(ws, "result"))["text"], "private_output")
            await ws.close()
        raw = output.getvalue()
        for secret in (
            self.token,
            "测试",
            "private_input",
            "private_output",
            "data:image",
        ):
            self.assertNotIn(secret, raw)
        records = [json.loads(line) for line in raw.splitlines()]
        self.assertEqual(len({x["sid"] for x in records}), 1)
        by_name = {x["event"]: x for x in records}
        self.assertTrue(by_name["session.start"]["duplex"])
        self.assertEqual(by_name["action.sent"]["cmd"], "type")
        self.assertEqual(by_name["action.ack"]["action"], action["id"])
        self.assertEqual(by_name["action.ack"]["result"], "ok")
        self.assertTrue(by_name["session.start"]["fast_demo"])
        self.assertIn("plan.complete", by_name)
        for name in ("decision.return", "action.ack", "task.result"):
            self.assertGreaterEqual(by_name[name]["ms"], 0)
            self.assertEqual(by_name[name]["task"], by_name["task.start"]["task"])

    async def test_explicit_stop_has_a_bounded_reason_and_normal_close(self):
        for source in ("user", "untrusted details"):
            self.model.decide.return_value = "done 完成"
            with redirect_stdout(io.StringIO()) as log:
                ws = await self.start()
                await self.until(ws, "result")
                await ws.send_json(dict(kind="stop", source=source))
                await asyncio.wait_for(ws.receive(), 2)
                await ws.close()
                await asyncio.sleep(.02)
            events = [json.loads(line) for line in log.getvalue().splitlines()]
            stops = [e["source"] for e in events if e["event"] == "session.stop"]
            self.assertEqual(stops, ["user" if source == "user" else "client"])
            self.assertNotIn("untrusted details", log.getvalue())
            self.assertEqual(ws.close_code, 1000)

    async def test_focus_diagnostics_survive_socket_and_legacy_receipt(self):
        for labels in ({}, {"focus": "missing", "input_path": "ime_inactive"},
                       {"focus": "other_window"}):
            with self.subTest(labels=labels), redirect_stdout(io.StringIO()) as output:
                self.model.decide.return_value = 'plan [{"action":"type","text":"private_input"}]'
                ws = await self.start()
                action = await self.until(ws, "execute")
                await ws.send_json(dict(kind="ack", id=action["id"], result="no_focus", **labels))
                await self.until(ws, "result")
                await ws.close()
                records = [json.loads(line) for line in output.getvalue().splitlines()]
                acks = [r for r in records if r["event"] == "action.ack"]
                self.assertEqual(len(acks), 1)
                self.assertEqual(acks[0]["result"], "no_focus")
                self.assertEqual({k: acks[0][k] for k in ("focus", "input_path") if k in acks[0]}, labels)
                self.assertEqual("核对 APK" in acks[0]["reason"], not labels)
                if labels.get("input_path") == "ime_inactive":
                    self.assertIn("连接未就绪", acks[0]["reason"])
                if labels.get("focus") == "other_window":
                    self.assertIn("窗口不一致", acks[0]["reason"])
                self.assertNotIn("private_input", output.getvalue())

    async def test_trace_rejection_and_untrusted_receipt(self):
        for code in ("protected", "private_ack"):
            with redirect_stdout(io.StringIO()) as output:
                self.model.decide.return_value = 'plan [{"action":"tap","point":[12,40]}]'
                ws = await self.start()
                action = await self.until(ws, "execute")
                await ws.send_json(dict(kind="ack", id=action["id"], result=code))
                result = await self.until(ws, "result")
                self.assertEqual(result["state"], "ask" if code == "protected" else "error")
                self.model.decide.assert_awaited_once()
                self.model.decide.reset_mock()
                await ws.close()
            self.assertNotIn("private_ack", output.getvalue())
            events = [json.loads(line) for line in output.getvalue().splitlines()]
            ack = next(x for x in events if x["event"] == "action.ack")
            self.assertEqual(
                ack["result"], "protected" if code == "protected" else "unknown"
            )
            if code == "protected":
                self.assertIn("受保护", ack["reason"])
                self.assertIn("受保护", result["text"])
            else:
                error = next(x for x in events if x["event"] == "task.error")
                self.assertIn("phone._dispatch:", error["site"])

    async def test_trace_serial_requests_and_error_redaction(self):
        self.model.decide.side_effect = [
            "home",
            RuntimeError("private_error"),
            RuntimeError("Terra 请求失败 HTTP 429"),
        ]
        with redirect_stdout(io.StringIO()) as output:
            ws = await self.client.ws_connect("/phone", headers=self.headers)
            await ws.receive_json()
            await ws.send_json(dict(kind="start", continuous=True))
            await ws.send_bytes(frame(1))
            await self.until(ws, "ready")
            for _ in range(3):
                await ws.send_json(dict(kind="text", text="private_goal"))
                self.assertEqual((await self.until(ws, "result"))["state"], "error")
            await ws.close()
        self.assertNotIn("private_", output.getvalue())
        records = [json.loads(line) for line in output.getvalue().splitlines()]
        errors = [x for x in records if x["event"] == "task.error"]
        self.assertEqual(len({x["task"] for x in errors}), 3)
        self.assertIn("只读", errors[0]["reason"])
        self.assertNotIn("reason", errors[1])
        self.assertIn("429", errors[2]["reason"])
        self.assertEqual(sum(x["event"] == "decision.error" for x in records), 2)
        self.assertFalse(any(x["event"] == "action.sent" for x in records))

    async def test_readonly_never_dispatches(self):
        self.model.decide.return_value = "home"
        ws = await self.start(False)
        msg = await self.until(ws, "result")
        self.assertEqual(msg.get("state"), "error")
        self.assertIn("只读", msg["text"])
        await ws.close()

    async def test_continuous_starts_idle_and_keeps_context_after_result_and_error(
        self,
    ):
        self.model.decide.side_effect = ["done 一", "tap 12 12", "done 三"]
        ws = await self.client.ws_connect("/phone", headers=self.headers)
        self.assertTrue((await ws.receive_json())["continuous"])
        await ws.send_json(dict(kind="start", continuous=True))
        await ws.send_bytes(frame(1))
        self.assertEqual((await ws.receive_json())["kind"], "ready")
        self.model.decide.assert_not_called()
        for prompt, expected in [
            ("第一次", "一"),
            ("第二次", "只读"),
            ("第三次", "三"),
        ]:
            await ws.send_json(dict(kind="text", text=prompt))
            self.assertIn(expected, (await self.until(ws, "result"))["text"])
            await ws.send_json(dict(kind="still", frame=1))
        self.assertEqual(
            self.model.decide.await_args.args[1]["previous_requests"],
            ["第一次", "第二次"],
        )
        await ws.close()

    async def test_followup_while_waiting_for_ack_does_not_block_reader(self):
        self.model.decide.side_effect = ['plan [{"action":"tap","point":[111,123]}]', "done 改好"]
        ws = await self.client.ws_connect("/phone", headers=self.headers)
        await ws.receive_json()
        await ws.send_json(
            dict(kind="start", continuous=True, control=True, visual_only=True, planner_version=2, action_plan=True, text="开始")
        )
        await ws.send_bytes(frame(1))
        action = await self.until(ws, "execute")
        await ws.send_json(dict(kind="text", text="改口"))
        await asyncio.sleep(0.05)
        await ws.send_json(dict(kind="ack", id=action["id"], result="ok"))
        self.assertEqual((await self.until(ws, "result"))["text"], "改好")
        self.assertEqual(self.model.decide.await_count, 2)
        await ws.close()

    async def test_parallel_wire_pauses_while_editing_then_executes_fifo(self):
        ws = await self.client.ws_connect("/phone", headers=self.headers)
        self.assertTrue((await ws.receive_json())["parallel"])
        await ws.send_json(dict(kind="start", continuous=True, control=True, visual_only=True, planner_version=2, action_plan=True, duplex=True))
        await ws.send_bytes(frame(1))
        await self.until(ws, "ready")
        await ws.send_json(dict(kind="editing", active=True))
        self.model.decide.side_effect = lambda f,c,**kw: "done " + c["current_request"]
        for value in ["任务A", "任务B"]:
            await ws.send_json(dict(kind="text", text=value))
        await asyncio.sleep(.05)
        self.model.decide.assert_not_called()
        await ws.send_json(dict(kind="editing", active=False))
        for expected in ["任务A", "任务B"]:
            self.assertEqual((await self.until(ws,"result"))["text"], expected)
        await ws.close()

    async def test_screen_recovery_and_user_editing_are_independent(self):
        ws = await self.client.ws_connect("/phone", headers=self.headers)
        self.assertTrue((await ws.receive_json())["screen_pause"])
        await ws.send_json(dict(kind="start", continuous=True, control=True, visual_only=True, planner_version=2, action_plan=True, duplex=True))
        await ws.send_bytes(frame(1))
        await self.until(ws, "ready")
        self.model.decide.side_effect = lambda f, c, **kw: "done 已观察" + str(f.seq)
        for seq, resume_screen_first in [(1, True), (2, False)]:
            await ws.send_json(dict(kind="screen_hidden", frame=seq))
            await ws.send_json(dict(kind="editing", active=True))
            await ws.send_json(dict(kind="text", text=f"查看第{seq}页"))
            resume = ws.send_bytes(frame(seq + 1))
            edited = ws.send_json(dict(kind="editing", active=False))
            first, second = (resume, edited) if resume_screen_first else (edited, resume)
            await first
            await asyncio.sleep(.05)
            self.assertEqual(self.model.decide.await_count, seq - 1)
            await second
            self.assertEqual((await self.until(ws, "result"))["text"], f"已观察{seq + 1}")
        await ws.close()

    async def test_hidden_timeout_has_distinct_stop_reason(self):
        output = io.StringIO()
        with redirect_stdout(output):
            ws = await self.client.ws_connect("/phone", headers=self.headers)
            await ws.receive_json()
            await ws.send_json(dict(kind="start", continuous=True))
            await ws.send_bytes(frame(1))
            await self.until(ws, "ready")
            await ws.send_json(dict(kind="screen_hidden", frame=1))
            await ws.send_json(dict(kind="stop", source="screen_timeout"))
            await ws.receive(timeout=2)
            await ws.close()
        events = [json.loads(line) for line in output.getvalue().splitlines() if line.startswith("{")]
        self.assertEqual([e["source"] for e in events if e["event"] == "session.stop"], ["screen_timeout"])
        self.assertTrue(any(e["event"] == "screen.ended_hidden" for e in events))
        self.model.decide.assert_not_called()

    async def test_old_inflight_click_discarded_after_blackout(self):
        started, release = asyncio.Event(), asyncio.Event()

        async def decide(scene, context, **kw):
            if scene.seq == 1:
                started.set()
                await release.wait()
                return 'plan [{"action":"tap","point":[100,204]}]'
            return 'plan [{"action":"tap","point":[120,226]}]'

        self.model.decide.side_effect = decide
        ws = await self.start(continuous=True)
        await asyncio.wait_for(started.wait(), 2)
        await ws.send_json(dict(kind="screen_hidden", frame=1))
        await ws.send_bytes(frame(2))
        # The ordered WebSocket reader answers a bad command before the old result returns.
        await ws.send_json(dict(kind="text", text=""))
        self.assertEqual((await self.until(ws, "unused"))["state"], "error")
        release.set()
        cmd = await self.until(ws, "execute")
        self.assertEqual((cmd["frame"], cmd["value"]), (2, [120, 226]))
        self.assertEqual(self.model.decide.await_count, 2)
        await ws.send_json(dict(kind="ack", id=cmd["id"], result="ok"))
        await ws.close()

    async def test_parallel_wire_watches_survive_interleaved_commands(self):
        ws = await self.client.ws_connect("/phone", headers=self.headers)
        await ws.receive_json()
        await ws.send_json(dict(kind="start", continuous=True, control=True, visual_only=True, planner_version=2, action_plan=True, duplex=True))
        await ws.send_bytes(frame(1))
        await self.until(ws, "ready")
        self.model.decide.side_effect = lambda f,c,**kw: "watch" if c.get("watch") else "done 完成"
        await ws.send_json(dict(kind="text", text="持续监控微信并自动回复"))
        msg = await self.until(ws,"monitors")
        self.assertEqual((msg["count"],msg["replies"]), (1,1))
        await ws.send_json(dict(kind="text", text="当前画面有什么"))
        self.assertEqual((await self.until(ws,"result"))["text"], "完成")
        await ws.send_json(dict(kind="text", text="持续监控屏幕，有变化就提醒我"))
        msg = await self.until(ws,"monitors")
        self.assertEqual((msg["count"],msg["replies"]), (2,1))
        await ws.send_json(dict(kind="text", text="停止"))
        async with asyncio.timeout(2):
            while True:
                event = await ws.receive_json()
                if event["kind"] == "monitors" and event["count"] == 0:
                    break
        await ws.close()

    async def test_missing_node_replans_but_never_retries_a_rejected_action(self):
        self.model.decide.side_effect = ['plan [{"action":"tap","point":[100,204]}]', 'plan [{"action":"tap","point":[101,212]}]']
        ws = await self.start()
        cmd = await self.until(ws, "execute")
        await ws.send_bytes(frame(2, "gray"))
        await ws.send_json(dict(kind="ack", id=cmd["id"], result="no_target"))
        alternative = await self.until(ws, "execute")
        self.assertIn("Not executed", self.model.decide.await_args.args[1]["feedback"])
        self.assertEqual(alternative["value"], [101, 212])
        await ws.send_json(dict(kind="ack", id=alternative["id"], result="rejected"))
        self.assertIn("未接受", (await self.until(ws, "result"))["text"])
        self.assertEqual(self.model.decide.await_count, 2)
        await ws.close()

    async def test_unsupported_action_cannot_be_repeated_or_claim_success(self):
        for line in ['plan [{"action":"tap","point":[11,22]}]', "done 已点击"]:
            self.model.decide.side_effect = ['plan [{"action":"tap","point":[11,22]}]', line]
            ws = await self.start()
            cmd = await self.until(ws, "execute")
            await ws.send_bytes(frame(2, "gray"))
            await ws.send_json(dict(kind="ack", id=cmd["id"], result="no_target"))
            msg = await self.until(ws, "result")
            self.assertEqual(msg["state"], "error")
            self.assertIn("可点击", msg["text"])
            await ws.close()

    def stall_microphone(self):
        upstream = MagicMock()
        upstream.receive_json = AsyncMock(return_value={"type":"session.updated"})
        blocked = asyncio.Event()
        audio = []

        async def write(value):
            if value["type"] == "input_audio_buffer.append":
                audio.append(value["audio"])
                await blocked.wait()

        async def messages():
            await blocked.wait()
            yield None

        upstream.send_json = write
        upstream.__aiter__.side_effect = messages
        self.model.http.ws_connect = MagicMock()
        self.model.http.ws_connect.return_value.__aenter__.return_value = upstream
        self.model.proxy = None
        return audio

    async def test_stalled_voice_discards_old_turn_and_preserves_watch(self):
        audio = self.stall_microphone()
        self.enterContext(patch("mobile_anydive.native.live.AUDIO_SEND_TIMEOUT", .15))
        self.enterContext(patch("mobile_anydive.native.watch.MIN_INTERVAL", 0))
        self.model.decide.side_effect = ["watch", "notify 新画面"]
        ws = await self.client.ws_connect("/phone", headers=self.headers)
        await ws.receive_json()
        await ws.send_json(dict(kind="start", control=True, continuous=True, duplex=True,
                                action_plan=True, visual_only=True, planner_version=2,
                                voice=True, text="持续监控画面，有变化提醒我"))
        await ws.send_bytes(frame(1))
        await self.until(ws, "monitors")
        await ws.send_bytes(b"A"+bytes(1920))
        await ws.send_bytes(b"A"+bytes(1920))
        async with asyncio.timeout(3):
            while self.model.http.ws_connect.call_count < 2:
                await asyncio.sleep(.01)
        await ws.send_bytes(b"A"+b"\x01"*1920)
        self.assertEqual((await self.until(ws,"disconnected"))["kind"], "disconnected")
        self.assertEqual(len(audio), 2)
        self.assertNotEqual(*audio)
        await ws.send_bytes(frame(2, "gray"))
        self.assertIn("新画面", (await self.until(ws, "result"))["text"])
        await ws.send_json(dict(kind="voice", enabled=True))
        self.assertTrue((await self.until(ws,"voice"))["enabled"])
        async with asyncio.timeout(2):
            while self.model.http.ws_connect.call_count < 3:
                await asyncio.sleep(.01)
        await ws.send_json(dict(kind="stop"))
        await ws.close()

    async def test_audio_overload_keeps_text_frames_and_receipts_alive(self):
        self.stall_microphone()
        self.model.decide.side_effect = ['plan [{"action":"tap","point":[42,133]}]', "done 已处理", "done 正常"]
        ws = await self.start(continuous=True, voice=True)
        action = await self.until(ws, "execute")
        # Keep a phone receipt outstanding through two consecutive stalls.
        for phase in ("notice", "disconnected"):
            for _ in range(255):
                await ws.send_bytes(b"A"+bytes(1920))
            msg = await self.until(ws, phase)
            self.assertEqual(msg["kind"], phase)
        await ws.send_bytes(frame(2, "gray"))
        await ws.send_json(dict(kind="ack", id=action["id"], result="ok"))
        self.assertEqual((await self.until(ws,"result"))["text"], "已处理")
        await ws.send_json(dict(kind="text", text="检查画面"))
        self.assertEqual((await self.until(ws,"result"))["text"], "正常")
        self.assertEqual(self.model.decide.await_args.args[0].seq, 2)
        self.assertEqual(self.model.http.ws_connect.call_count, 2)
        await ws.close()

    async def test_continuous_voice_toggle(self):
        live = SimpleNamespace(
            start=AsyncMock(), push=Mock(), close=AsyncMock(), typed=AsyncMock()
        )
        with patch("mobile_anydive.native.phone.Live", return_value=live):
            ws = await self.client.ws_connect("/phone", headers=self.headers)
            await ws.receive_json()
            await ws.send_json(dict(kind="start", continuous=True))
            await ws.send_bytes(frame(1))
            await ws.receive_json()
            for enabled in [True, False]:
                await ws.send_json(dict(kind="voice", enabled=enabled))
                self.assertEqual(
                    await ws.receive_json(), dict(kind="voice", enabled=enabled)
                )
            live.start.assert_awaited_once()
            live.close.assert_awaited_once()
            await ws.close()

    async def test_stale_receipt_replans(self):
        self.model.decide.side_effect = ['plan [{"action":"back"}]', "done 已更新"]
        ws = await self.start()
        action = await self.until(ws, "execute")
        await ws.send_bytes(frame(2, "gray"))
        await ws.send_json(dict(kind="ack", id=action["id"], result="stale"))
        msg = await self.until(ws, "result")
        self.assertEqual(msg["text"], "已更新")
        self.assertEqual(self.model.decide.await_args.args[0].seq, 2)
        await ws.close()

    async def test_audio_starts_only_after_image_and_stops_with_session(self):
        live = SimpleNamespace(start=AsyncMock(), push=Mock(), close=AsyncMock())
        with patch("mobile_anydive.native.phone.Live", return_value=live):
            ws = await self.client.ws_connect("/phone", headers=self.headers)
            await ws.receive_json()
            await ws.send_json(dict(kind="start", voice=True))
            await ws.send_bytes(frame(1))
            self.assertEqual((await ws.receive_json())["kind"], "ready")
            audio = bytes(1920)
            await ws.send_bytes(b"A" + audio)
            await ws.send_json(dict(kind="still", frame=1))
            await ws.send_json(dict(kind="stop"))
            await asyncio.wait_for(ws.receive(), 2)
            live.start.assert_awaited_once()
            live.push.assert_called_once_with(audio)
            live.close.assert_awaited_once()
            self.model.decide.assert_not_called()
            await ws.close()

    async def test_shutdown_cancels_waiting_action(self):
        self.model.decide.return_value = 'plan [{"action":"tap","point":[42,133]}]'
        ws = await self.start()
        self.assertEqual((await self.until(ws, "execute"))["kind"], "execute")
        await ws.send_json(dict(kind="stop"))
        await asyncio.wait_for(ws.receive(), 2)
        self.assertEqual(self.model.decide.await_count, 1)
        self.model.http.close.assert_awaited_once()
        await ws.close()
