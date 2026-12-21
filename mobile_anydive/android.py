import asyncio
import io
import json
import re
import shlex
import tempfile
from collections import deque
from dataclasses import dataclass
from pathlib import Path
from time import monotonic
import av
from PIL import Image, ImageChops, ImageStat

from .ime import ensure_keyboard, insert_unicode

W, H = 432, 960
ADB = "/opt/androidworld/runtime/sdk/platform-tools/adb"


@dataclass
class Frame:
    seq: int
    image: Image.Image
    jpeg: bytes
    when: float


def invalidated(device, frame):
    """A capture gap invalidates old decisions even if the same pixels reappear."""
    return frame is not None and frame.seq <= getattr(device, "hidden_through", -1)


def changed(a, b):
    # Ignore the status bar, but detect even local changes such as one digit.
    if a.image.size != b.image.size:
        return True
    w, h = a.image.size
    region = (0, round(h * 32 / H), w, round(h * 906 / H))
    diff = ImageChops.difference(a.image, b.image).crop(region).convert("L")
    return sum(diff.histogram()[48:]) > 135 or ImageStat.Stat(diff).mean[0] > 2


def swipe_changed(a, b, gesture):
    """Track the dragged strip, including small digits, independently of other panes."""
    if a is b:
        return False
    if isinstance(gesture, str) or a.image.size != b.image.size:
        return changed(a, b)
    w, h = a.image.size
    x1, y1, x2, y2, _ = gesture
    margin = max(24, round(min(w, h) * .09))
    region = (max(0, min(x1, x2) - margin), max(0, min(y1, y2) - margin),
              min(w, max(x1, x2) + margin), min(h, max(y1, y2) + margin))
    diff = ImageChops.difference(a.image.crop(region), b.image.crop(region)).convert("L")
    return sum(diff.histogram()[48:]) > 48 or ImageStat.Stat(diff).mean[0] > 2


def press_highlight(a, b):
    """Detect a broad change in shading with almost no changed text or edges."""
    if a.image.size != b.image.size:
        return False
    w, h = a.image.size
    diff = ImageChops.difference(a.image, b.image).crop((0, h//25, w, h-h//20))
    bins = diff.convert("L").histogram()
    return sum(bins[24:]) > w*h*.012 and sum(bins[64:]) < 60


def unchanged_row(before, after, point):
    """A fresh sequence number alone does not invalidate an ordinary tap."""
    if after is None or before is None or changed(before, after):
        return False
    w, h = before.image.size
    _, y = point
    margin = max(24, round(h * .055))
    band = (0, max(0, y - margin), w, min(h, y + margin))
    return before.image.crop(band).tobytes() == after.image.crop(band).tobytes()


class Android:
    def __init__(self, state, host, port, known_hosts):
        self.path = Path(state).resolve() / "guest/ready.json"
        r = json.loads(self.path.read_text())
        if (
            r["status"] != "ready"
            or Path(r["run"]).parent.parent != self.path.parent
            or not re.fullmatch(r"127\.0\.0\.1:\d+", r["adb_serial"])
        ):
            raise RuntimeError("UML ready.json 无效")
        self.run = r["run"]
        self.tmp = tempfile.TemporaryDirectory(prefix="mobile-ssh-", dir="/tmp")
        self.ssh = [
            "ssh",
            "-T",
            "-S",
            self.tmp.name + "/socket",
            "-o",
            "ControlMaster=auto",
            "-o",
            "ControlPersist=45",
            "-o",
            "ConnectTimeout=6",
            "-o",
            "BatchMode=yes",
            "-o",
            "StrictHostKeyChecking=yes",
            "-o",
            "UserKnownHostsFile=" + str(known_hosts),
            "-p",
            str(port),
            host,
        ]
        self.adb = [ADB, "-P", str(int(r["adb_server_port"])), "-s", r["adb_serial"]]
        self.recent = deque(maxlen=4)
        self.frame = None
        self.online = False
        self.seq = 0
        self.update = asyncio.Event()
        self.width, self.height = 1080, 2400
        self.lock = asyncio.Lock()

    async def spawn(self, *args):
        if json.loads(self.path.read_text())["run"] != self.run:
            raise RuntimeError("UML 已重启，请重启服务")
        return await asyncio.create_subprocess_exec(
            *self.ssh,
            shlex.join(self.adb + list(args)),
            stdin=asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL,
        )

    async def call(self, *args, timeout=15):
        p = await self.spawn(*args)
        try:
            data, _ = await asyncio.wait_for(p.communicate(), timeout)
            if p.returncode:
                raise RuntimeError("ADB 指令失败，请检查设备")
            return data
        finally:
            if p.returncode is None:
                p.kill()
                await p.wait()

    async def shell(self, *args):
        return (
            (await self.call("shell", shlex.join(args)))
            .decode(errors="replace")
            .strip()
        )

    async def connect(self):
        size = re.findall(r"(\d+)x(\d+)", await self.shell("wm", "size"))
        self.width, self.height = map(int, size[-1])
        if self.width * H != self.height * W:
            raise RuntimeError("需要 9:20 竖屏")

    async def close(self):
        proc = await asyncio.create_subprocess_exec(
            *self.ssh[:-1],
            "-O",
            "exit",
            self.ssh[-1],
            stderr=asyncio.subprocess.DEVNULL,
        )
        await proc.wait()
        self.tmp.cleanup()

    def publish(self, image):
        if image.size != (W, H):
            raise ValueError("屏幕方向改变")
        buf = io.BytesIO()
        image.save(buf, "JPEG", quality=91)
        self.seq += 1
        self.frame = Frame(self.seq, image, buf.getvalue(), monotonic())
        if not self.recent or (
            self.frame.when - self.recent[-1].when >= 0.32
            and changed(self.recent[-1], self.frame)
        ):
            self.recent.append(self.frame)
        self.online = True
        self.update.set()
        self.update = asyncio.Event()

    async def record(self):
        p = await self.spawn(
            "exec-out",
            f"echo $$; exec screenrecord --output-format=h264 --size {W}x{H} --bit-rate 2M --time-limit 165 -",
        )
        pid = None
        c = av.CodecContext.create("h264", "r")
        c.thread_count = 1
        try:
            raw = await asyncio.wait_for(p.stdout.readline(), 5)
            if not raw.strip().isdigit():
                raise ValueError("screenrecord PID")
            pid = int(raw.strip())
            deadline = monotonic() + 175
            start = self.seq
            while monotonic() < deadline:
                try:
                    chunk = await asyncio.wait_for(p.stdout.read(65536), 0.17)
                    if not chunk:
                        break
                except asyncio.TimeoutError:
                    chunk = b""
                for packet in c.parse(chunk):
                    for frame in c.decode(packet):
                        self.publish(frame.to_image())
                if start == self.seq and monotonic() > deadline - 166:
                    break
        finally:
            if p.returncode is None:
                try:
                    if pid and pid > 1:
                        await self.call(
                            "shell",
                            f'if [ "$(cat /proc/{pid}/comm)" = screenrecord ]; then kill -2 {pid}; fi',
                            timeout=3,
                        )
                finally:
                    if p.returncode is None:
                        p.terminate()
                    await p.communicate()

    async def video(self):
        while True:
            try:
                await self.record()
            except (
                OSError,
                RuntimeError,
                ValueError,
                av.error.FFmpegError,
                asyncio.IncompleteReadError,
            ) as exc:
                print("video reconnect", type(exc).__name__, flush=True)
            self.online = False
            await asyncio.sleep(0.6)

    async def stable(self, after=None):
        deadline = monotonic() + 4
        while monotonic() < deadline:
            f = self.frame
            if (
                self.online
                and f
                and (not after or (f.seq > after.seq and changed(after, f)))
            ):
                await asyncio.sleep(0.22)
                if self.online and not changed(f, self.frame):
                    return self.frame
            else:
                try:
                    await asyncio.wait_for(self.update.wait(), 0.3)
                except asyncio.TimeoutError:
                    pass
        if not self.online:
            raise RuntimeError("画面连接中断，已暂停")
        before = self.seq
        raw = await self.call("exec-out", "screencap", "-p")
        if before == self.seq:
            self.publish(Image.open(io.BytesIO(raw)).convert("RGB").resize((W, H)))
        return self.frame

    def native(self, xy):
        x, y = xy
        if not (0 <= x < W and 0 <= y < H):
            raise ValueError("坐标越界")
        return [str(round(x * self.width / W)), str(round(y * self.height / H))]

    async def act(self, cmd, value, scene, guard):
        keys = {
            "back": "BACK",
            "home": "HOME",
            "recents": "APP_SWITCH",
            "enter": "ENTER",
            "backspace": "DEL",
        }
        async with self.lock:
            if cmd == "type" and not value.isascii():
                guard()
                await ensure_keyboard(self)
            guard()
            if scene is not None and (not self.online or changed(scene, self.frame)):
                return False
            if cmd == "tap":
                args = ["input", "tap", *self.native(value)]
            elif cmd in ("swipe", "hold"):
                if cmd == "hold":
                    x, y = value
                    points = (x, y, x, y, 720)
                elif isinstance(value, str):
                    points = {
                        "up": (216, 776, 216, 248, 320),
                        "down": (216, 227, 216, 773, 320),
                        "left": (365, 460, 65, 460, 320),
                        "right": (65, 460, 365, 460, 320),
                    }[value]
                else:
                    points = value
                args = [
                    "input",
                    "swipe",
                    *self.native(points[:2]),
                    *self.native(points[2:4]),
                    str(points[4]),
                ]
            elif cmd == "select_all":
                args = ["input", "keycombination", "KEYCODE_CTRL_LEFT", "KEYCODE_A"]
            elif cmd in keys:
                args = ["input", "keyevent", "KEYCODE_" + keys[cmd]]
            elif cmd == "type":
                if value.isascii():
                    args = ["input", "text", value.replace(" ", "%s")]
                    await self.call("shell", shlex.join(args), timeout=45)
                else:
                    await insert_unicode(self, value, guard)
                await asyncio.sleep(0.35)
                return True
            else:
                raise ValueError("未知动作")
            await self.shell(*args)
            return True
