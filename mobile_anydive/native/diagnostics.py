"""Redacted phone events and separate, opt-in private request history."""

import asyncio
from contextlib import contextmanager
from contextvars import ContextVar
from datetime import datetime, timezone, timedelta
import fcntl
import json
import os
from pathlib import Path
import stat
import re
from time import monotonic, time_ns

from ..models import Models

# asyncio copies this context into each new command, action and speculative reader.
_context = ContextVar("phone_trace", default=None)
_sink = ContextVar("phone_event_sink", default=None)
_CST = timezone(timedelta(hours=8))
FRAME_LIMIT = 20
_FRAME_NAME = re.compile(r"[0-9a-f]{12}-f[0-9]{1,20}\.jpg")
_COMMANDS = frozenset(
    "tap hold swipe type plan propose focus locate replace select_all back home recents enter backspace wait ask done trigger watch notify skip continue".split()
)
_SAFE_REASONS = frozenset(
    (
        "当前为只读模式，操作手机需要重新授权",
        "手机画面已中断",
        "请等待上一个动作完成",
        "未收到手机回执，已停止自动操作",
        "操作未获确认，已暂停本次任务",
        "画面没有变化，无法确认结果",
        "目标区域仍未响应，已拦截重复点击。请确认画面后继续",
        "界面没有响应，已拦截重复操作",
        "模型响应未完整结束，已停止",
        "动作过长",
        "请输入 1 至 500 个字符",
        "无法安全执行此动作",
        "坐标落在画面外，已暂停",
        "指令必须为单行",
        "滑动参数无效",
        "点击参数无效",
        "坐标越界",
        "实时音视频请求失败",
        "Realtime closed",
        "PCM16 chunk",
        "frame size",
        "frame order",
        "portrait frame required",
        "rotation",
        "heartbeat",
        "unexpected receipt",
        "start",
        "empty request",
        "unexpected packet",
        "event",
        "message",
    )
)


@contextmanager
def scope(**fields):
    token = _context.set({**(_context.get() or {}), **fields})
    try:
        yield
    finally:
        _context.reset(token)


def enabled():
    return bool(_context.get() and "sid" in _context.get())


@contextmanager
def event_sink(write):
    """Route the whole asyncio task tree to a private metadata-only writer."""
    token = _sink.set(write)
    try:
        yield
    finally:
        _sink.reset(token)


def elapsed(start):
    return round(1000 * (monotonic() - start))


def _record(name, fields):
    # Event-specific values may refine a scope (e.g. the source frame).
    # A collision in diagnostics must never interrupt the phone controller.
    # The Terminal collector recognizes the leading timestamp.
    return {"ts": datetime.now(_CST).isoformat(timespec="milliseconds"), "event": name,
            **_context.get(), **fields}


def event(name, **fields):
    if not enabled():
        return
    record = _record(name, fields)
    try:
        if _sink.get() is not None:
            _sink.get()(record)
            return
        print(json.dumps(record, ensure_ascii=False, separators=(",", ":")), flush=True)
    except (OSError, TypeError, ValueError):
        pass  # A full log volume must not break control or audio.


def text(name, value, **fields):
    """Only explicitly selected strings. Never print to the public event stream."""
    path = os.environ.get("ANYDIVE_TEXT_LOG")
    if _sink.get() is not None or not path or not enabled() or not isinstance(value, str):
        return
    value = re.sub(r"sk-[A-Za-z0-9_-]{16,}|[A-Za-z0-9_-]{32}\.[0-9a-f]{64}", "[已隐藏密钥]", value)
    record = _record(name, fields)
    record["text"] = value
    try:
        fd = os.open(path, os.O_APPEND | os.O_WRONLY | os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600)
        with os.fdopen(fd, "a", encoding="utf-8") as stream:
            info = os.fstat(fd)
            if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_nlink != 1:
                raise OSError()
            os.fchmod(fd, 0o600)
            stream.write(json.dumps(record, ensure_ascii=False, separators=(",", ":")) + "\n")
    except (OSError, TypeError, ValueError):
        event("trace.error")


def _store_frame(folder, sid, frame):
    """Keep the rolling screenshot history consistent across local sessions."""
    name = f"{sid}-f{frame.seq}.jpg"
    if not _FRAME_NAME.fullmatch(name):
        raise ValueError("invalid frame identity")
    folder.mkdir(mode=0o700, exist_ok=True)
    info = folder.lstat()
    if (not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid()
            or info.st_mode & 0o077):
        raise OSError("private directory required")
    fd = os.open(folder, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        return _write_frame(folder, name, frame)
    finally:
        os.close(fd)


def _write_frame(folder, name, frame):
    recent = {}
    for path in folder.iterdir():
        if not _FRAME_NAME.fullmatch(path.name):
            continue
        info = path.lstat()
        if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid()
                or info.st_nlink != 1 or info.st_mode & 0o077):
            raise OSError("unexpected history file")
        recent[path] = info.st_mtime_ns
    dest = folder / name
    stamp = max(time_ns(), max(recent.values(), default=0) + 1)
    # Refresh a reused context frame without storing a second copy. Only retire
    # files matching our own names, never unrelated files in the directory.
    existing = recent.pop(dest, None)
    for path in sorted(recent, key=recent.get)[:max(0, len(recent) + 1 - FRAME_LIMIT)]:
        path.unlink()
    if existing is None:
        fd = os.open(dest, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        try:
            with os.fdopen(fd, "wb") as out:
                out.write(frame.jpeg)
        except OSError:
            dest.unlink(missing_ok=True)
            raise
    os.utime(dest, ns=(stamp, stamp), follow_symlinks=False)
    return name


def submitted(name, frames, *, model, label="", **fields):
    """Record only completed client writes. No headers, audio or image data in JSON."""
    if _sink.get() is not None or not enabled() or not os.environ.get("ANYDIVE_TEXT_LOG"):
        return
    folder = os.environ.get("ANYDIVE_FRAME_DIR")
    images = []
    for frame in frames:
        saved = None
        if folder:
            try:
                saved = _store_frame(Path(folder), _context.get()["sid"], frame)
            except (OSError, ValueError, NotImplementedError):
                event("trace.error", frame=frame.seq)
        images.append(dict(frame=frame.seq, file=saved, age_ms=elapsed(frame.when)))
    text(name, label, model=model, images=images, **fields)


def safe_reason(message):
    return message in _SAFE_REASONS or bool(re.fullmatch(
        r"已达 [0-9]{1,3} (?:次决策|个动作)上限，等待新指令|Terra 请求失败 HTTP [1-5][0-9]{2}",
        message,
    ))


def failure(exc):
    # Neither exception text from the network nor model output belongs in logs.
    details = {"error": type(exc).__name__}
    tb = exc.__traceback__
    while tb:
        module = tb.tb_frame.f_globals.get("__name__", "")
        if module.startswith("mobile_anydive.native."):
            details["site"] = (
                f"{module.rsplit('.', 1)[-1]}.{tb.tb_frame.f_code.co_name}:{tb.tb_lineno}"
            )
        tb = tb.tb_next
    if isinstance(exc, TimeoutError):
        details["reason"] = "超时"
    elif isinstance(exc, asyncio.QueueFull):
        details["reason"] = "队列已满"
    elif type(exc) in (ValueError, RuntimeError, ConnectionError):
        message = str(exc)
        if safe_reason(message):
            details["reason"] = message
    return details


async def decide(model, frame, context, *, number, origin, **kwargs):
    if not enabled():
        return await model.decide(frame, context, **kwargs)
    start = monotonic()
    with scope(request=number, origin=origin, frame=frame.seq):
        event("decision.start", model=getattr(model, "models", Models()).vision)
        try:
            answer = await model.decide(frame, context, **kwargs)
        except asyncio.CancelledError:
            text("model.cancel", "", ms=elapsed(start))
            event("decision.cancel", ms=elapsed(start))
            raise
        except Exception as exc:
            text("model.error", type(exc).__name__, ms=elapsed(start))
            event("decision.error", ms=elapsed(start), **failure(exc))
            raise
        text("model.output", answer, ms=elapsed(start))
        cmd = answer.partition(" ")[0] if isinstance(answer, str) else ""
        event(
            "decision.return",
            cmd=cmd if cmd in _COMMANDS else "invalid",
            ms=elapsed(start),
        )
        return answer
