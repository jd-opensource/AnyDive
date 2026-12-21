"""Resolve semantic targets using only the existing shared frames."""
import asyncio
from dataclasses import dataclass
import io
import json
import os
from pathlib import Path
import struct
from time import monotonic
import unicodedata
from PIL import ImageOps

from . import diagnostics as log
from ..android import changed, invalidated
from .plans import UnsupportedAction

HELPER = Path(__file__).resolve().parent / ".build/anydive-vision"


def available():
    return HELPER.is_file() and os.access(HELPER, os.X_OK)


def key(value):
    return "".join(unicodedata.normalize("NFKC", value).casefold().split())


def icon_label(value):
    """Pictograms and punctuation alone cannot identify a row after a redraw."""
    normalized = key(value)
    return (any(unicodedata.category(c)[0] in "PS" for c in normalized)
            and not any(c.isalnum() for c in normalized))


@dataclass(frozen=True)
class Word:
    text: str
    left: int
    top: int
    right: int
    bottom: int

    @property
    def center(self):
        return (self.left + self.right) // 2, (self.top + self.bottom) // 2


def related(word, anchor, relation, *, aligned=True):
    if (word.left < anchor.right and anchor.left < word.right
            and word.top < anchor.bottom and anchor.top < word.bottom):
        # A fragment of the label cannot double as evidence for the editor.
        return False
    x, y = word.center
    row = not aligned or (word.bottom > anchor.top and word.top < anchor.bottom)
    col = not aligned or (word.right > anchor.left and word.left < anchor.right)
    return {
        "right_of_editor": row and x > anchor.right,
        "left_of_editor": row and x < anchor.left,
        "above_editor": col and y < anchor.top,
        "below_editor": col and y > anchor.bottom,
    }.get(relation, False)


def _near_caption(word, name, hint):
    """Relocate a moving thumbnail with a point and one noisy OCR character."""
    x, y = hint
    margin = max(word.right - word.left, 3 * (word.bottom - word.top))
    if not (word.left - margin <= x <= word.right + margin and
            word.top - margin <= y <= word.bottom + margin):
        return False
    text = key(word.text)
    # A separate leading glyph can be a misread app icon.
    if len(text) == len(name) + 1 and len(word.text.split(maxsplit=1)[0]) == 1:
        text = text[1:]
    if len(text) != len(name):
        return False
    differences = [(a, b) for a, b in zip(name, text) if a != b]
    return len(differences) <= 1 and not any(a.isdigit() or b.isdigit() for a, b in differences)


def _control_labels(words, label):
    """Recognize an entire isolated run, never a substring of a longer caption."""
    name = key(label)
    exact = [w for w in words if key(w.text) == name]
    if not 2 <= len(name) <= 6 or not all("\u3400" <= c <= "\u9fff" for c in name):
        return exact
    # Only control labels can be reconstructed. Scope, editor and draft checks
    # still use the original observations. Count a duplicate split label too.
    for first in words:
        part = key(first.text)
        if not part or part == name or not name.startswith(part):
            continue
        h = first.bottom - first.top
        if h <= 0:
            continue
        row = sorted((w for w in words if key(w.text)
                      and min(w.bottom, first.bottom) - max(w.top, first.top) >= .7 * h),
                     key=lambda w: w.left)
        i = row.index(first)
        if i and row[i-1].right >= first.left - .3 * h:
            continue
        last = first
        for w in row[i+1:]:
            if not (-.1 * h <= w.left - last.right <= .25 * h
                    and abs(w.top - first.top) <= .2 * h and abs(w.bottom - first.bottom) <= .2 * h):
                break
            part += key(w.text)
            if not name.startswith(part):
                break
            last = w
            i += 1
        if (part == name and (i+1 == len(row) or row[i+1].left > last.right + .3 * h)
                and .65 * h * len(name) <= last.right - first.left <= 1.35 * h * len(name)):
            exact.append(Word(name, first.left, first.top, last.right, first.bottom))
    return exact


def _pane_edge(image):
    """Look for a persistent vertical divider above the on-screen keyboard."""
    width, height = image.size
    if width < height * .7:
        return None
    pixels = image.convert("L").load()
    rows = range(round(height * .05), round(height * .42), max(1, height // 72))
    edges = [x for x in range(round(width * .25), round(width * .75))
             if sum(abs(pixels[x, y] - pixels[x - 1, y]) >= 7 for y in rows) >= .75 * len(rows)]
    if not edges or edges[-1] - edges[0] > width * .02:
        return None
    # Browser chrome or an app bar may sit above both panes. Anchor to
    # the start of the divider rather than widening the entire title band.
    first = next((y for y in range(0, rows.stop, rows.step)
                  if all(any(abs(pixels[x, j] - pixels[x - 1, j]) >= 7 for x in edges)
                         for j in (y, y + rows.step, y + 2 * rows.step))), None)
    if first is None or first > height * .13:
        return None
    return (edges[0] + edges[-1]) // 2, first


def _check_header(words, target, frame):
    if target.get("chat_header"):
        # A group name in a message body or a list preview is not the title
        # of the conversation containing this editor.
        title = key(target["scope"])
        width, height = frame.image.size
        edge, top = _pane_edge(frame.image) or (None, 0)
        x = target.get("editor_x")
        headings = [w for w in words if key(w.text) == title
                    and w.center[1] < max(height * .14, top + height * .08)]
        all_headings = headings
        if edge and x is not None:
            # Only the pane containing the planned editor can supply the title,
            # draft and submit label. Never disambiguate by the name alone.
            left, right = (0, edge) if x < edge else (edge, width)
            if not left + 4 < x < right - 4:
                raise UnsupportedAction("无法核对输入框所在窗格", code="scope_changed")
            headings = [w for w in headings if left <= w.left and w.right <= right]
        if len(headings) != 1:
            raise UnsupportedAction("无法唯一核对会话标题", code="scope_changed")
        if edge:
            heading = headings[0]
            hx, hy = heading.center
            left, right = (0, edge) if hx < edge else (edge, width)
            if (any(w is not heading and w.bottom > heading.top and w.top < heading.bottom
                    for w in all_headings)
                    or not top <= hy <= top + height * .08
                    or abs(hx - (left + right) / 2) > .18 * (right - left)
                    or heading.left < left or heading.right > right):
                raise UnsupportedAction("会话名称不在窗格标题栏", code="scope_changed")
            words = [w for w in words if left <= w.left and w.right <= right]
    return words


def _keypad_keys(words, candidates):
    """Require a numeric grid, independent of the keypad's size and position."""
    digits = [w for w in words if key(w.text).isdecimal() and len(key(w.text)) <= 2]
    for candidate in candidates:
        x, y = candidate.center
        h = max(1, candidate.bottom - candidate.top)
        neighbors = [(abs(w.center[0]-x), abs(w.center[1]-y)) for w in digits
                     if .55*h <= w.bottom-w.top <= 1.8*h]
        row = any(dy < .6*h and h < dx < 9*h for dx, dy in neighbors)
        column = any(dx < .6*h and h < dy < 9*h for dx, dy in neighbors)
        if row and column:
            yield candidate


def match(words, target, written=None, *, hint=None, current=False):
    def find(label):
        name = key(label)
        return [w for w in words if key(w.text) == name]

    if target.get("scope") and not find(target["scope"]):
        raise UnsupportedAction("画面中未找到指定页面标识", code="scope_changed")
    if target.get("focus_label") and len(find(target["focus_label"])) != 1:
        raise UnsupportedAction("画面中未能唯一定位输入框", code="no_focus")
    if "label" not in target:
        return None
    matches = _control_labels(words, target["label"])
    if target.get("keypad"):
        keys = list(_keypad_keys(words, matches))
        if len(keys) != 1:
            # Replan from the new image instead of redirecting to an isolated digit.
            raise UnsupportedAction("无法确认数字键位置", code="keypad_uncertain")
        return keys[0].center
    if not matches and not (target.get("same_window") or target.get("relation") or written):
        # Vision sometimes groups a leading play glyph and its caption in
        # one box. Keep scopes, edits and dependent submissions exact.
        name = key(target["label"])
        matches = [w for w in words if name and key(w.text).lstrip("◎◉●○▶▷►▻⏵") == name]
    if target.get("relation"):
        body = key(written or "")
        # OCR can split a multi-line editor into several runs.
        anchors = [w for w in words if body and key(w.text) and key(w.text) in body]
        matches = [w for w in matches if any(
            a != w and related(w, a, target["relation"]) for a in anchors)]
    if hint is not None and not target.get("relation"):
        if icon_label(target["label"]) and not written and not target.get("same_window"):
            # An isolated glyph elsewhere is not evidence for this row. A
            # scope must already have passed the exact text check above.
            _, y = hint
            rows = find(target["scope"]) if target.get("scope") else []
            if current and (not target.get("scope") or
                            (len(rows) == 1 and rows[0].top <= y <= rows[0].bottom)):
                return hint
            raise UnsupportedAction("无法核对图标所在位置", code="target_ambiguous")
        if len(matches) > 1:
            x, y = hint
            located = [w for w in matches if w.left <= x <= w.right and w.top <= y <= w.bottom]
            if len(located) == 1:
                return located[0].center
        if not matches and current:
            return hint
        if not matches and not (written or target.get("same_window")):
            name = key(target["label"])
            if len(name) >= 6:
                matches = [w for w in words if _near_caption(w, name, hint)]
    if not matches:
        raise UnsupportedAction("画面中尚未找到目标控件", code="target_missing")
    if len(matches) != 1:
        raise UnsupportedAction("画面中存在多个同名目标", code="target_ambiguous")
    return matches[0].center


class Reader:
    """One private worker per sharing session. Never store OCR results on disk."""
    def __init__(self):
        self.process = self.seq = None
        self.words = []

    async def close(self):
        p, self.process = self.process, None
        self.seq, self.words = None, []
        if p:
            if p.returncode is None:
                try:
                    p.kill()
                except ProcessLookupError:
                    pass
            await p.wait()

    async def read(self, frame):
        if self.seq == frame.seq:
            return self.words
        self.words = await self._recognize(frame.jpeg, frame.image.size)
        self.seq = frame.seq
        return self.words

    async def _recognize(self, jpeg, size):
        try:
            # First recognition includes process and OCR model startup. Do not
            # charge that setup cost to the per-frame deadline on a busy host.
            timeout = 6 if self.process is None else 3
            async with asyncio.timeout(timeout):
                if self.process is None:
                    self.process = await asyncio.create_subprocess_exec(
                        str(HELPER), stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
                        stderr=asyncio.subprocess.DEVNULL, limit=512 * 1024)
                p = self.process
                p.stdin.write(struct.pack(">I", len(jpeg)) + jpeg)
                await p.stdin.drain()
                data = json.loads(await p.stdout.readline())
                if not isinstance(data, list):
                    raise ValueError()
                w, h = size
                return [Word(text, round(l*w), round(t*h), round(r*w), round(b*h))
                        for text, l, t, r, b, confidence in data if confidence > 0]
        except asyncio.CancelledError:
            await self.close()
            raise
        except (OSError, ValueError, TypeError) as exc:
            await self.close()
            raise UnsupportedAction("服务端画面识别不可用", code="vision_error") from exc

    async def editor_button(self, frame, words, target, written):
        """Retry a missed control on a magnified row. No fuzzy draft matching."""
        relation = target.get("relation")
        if (not written or not target.get("chat_header") or not target.get("scope")
                or relation not in (None, "right_of_editor", "left_of_editor")
                or _pane_edge(frame.image) or len(_control_labels(words, target["label"])) > 1):
            return None
        width, height = frame.image.size
        # A merged icon or low contrast can hide the button completely.
        # Pick only a possible editor row here, never a destination.
        rows = [w for w in words if w.center[1] > height * .35
                and w.right - w.left > width * .10
                and (not relation or (w.right < width * .88 if relation == "right_of_editor"
                                      else w.left > width * .12))]
        if not rows:
            return None
        anchor = max(rows, key=lambda w: w.center[1])
        pad = max(32, round(height * .04))
        y = anchor.center[1]
        top, bottom = max(0, y - pad), min(height, y + pad)
        bounds = frame.image.getbbox()
        if not bounds:
            return None
        left, _, right, _ = bounds
        crop = frame.image.crop((left, top, right, bottom))
        zoom = ImageOps.expand(crop.resize((crop.width * 2, crop.height * 2)), 38, "white")
        buf = io.BytesIO()
        zoom.save(buf, "JPEG", quality=96)
        detail = await self._recognize(buf.getvalue(), zoom.size)
        bodies = [w for w in detail if w.text == written]
        buttons = [w for w in detail if w.text == target["label"]]
        sides = (relation,) if relation else ("right_of_editor", "left_of_editor")
        if (len(bodies) != 1 or len(buttons) != 1
                or not any(related(buttons[0], bodies[0], side) for side in sides)):
            return None
        x, y = buttons[0].center
        x, y = left + (x - 38) // 2, top + (y - 38) // 2
        bx, by = bodies[0].center
        if not (anchor.left <= left + (bx - 38) // 2 <= anchor.right and
                anchor.top <= top + (by - 38) // 2 <= anchor.bottom
                and anchor.top <= y <= anchor.bottom and 0 < x < width):
            return None
        if any(not (w.left <= x <= w.right and w.top <= y <= w.bottom)
               for w in _control_labels(words, target["label"])):
            return None
        return x, y

    async def contains_value(self, device, expected, guard):
        """Conservative fallback for clients without an editor content receipt."""
        frame = device.frame
        words = await self.read(frame)
        guard()
        if frame is not device.frame and changed(frame, device.frame):
            return False
        return sum(word.text == expected for word in words) == 1

    async def locate(self, device, target, written, guard, *, hint=None, source_seq=None):
        if not any(k in target for k in ("scope", "focus_label", "label")):
            return None
        start = monotonic()
        while True:
            guard()
            frame = device.frame
            try:
                words = await self.read(frame)
                guard()
                if target.get("chat_header") and frame is not device.frame and changed(frame, device.frame):
                    raise UnsupportedAction("核对会话时画面已改变", code="scope_changed")
                words = _check_header(words, target, frame)
                try:
                    point = match(words, target, written, hint=hint, current=device.frame.seq == source_seq)
                except UnsupportedAction as miss:
                    if miss.code != "target_missing" or not written:
                        raise
                    point = await self.editor_button(frame, words, target, written)
                    guard()
                    if not point or device.frame is not frame:
                        raise
                    log.event("vision.editor_row", frame=frame.seq, result="verified")
            except UnsupportedAction as exc:
                left = 1.2 - (monotonic() - start)
                if left <= 0 or exc.code in ("target_ambiguous", "keypad_uncertain", "vision_error"):
                    raise
                try:
                    async with asyncio.timeout(left):
                        await device.wait_for_change(frame, monitor=False)
                except TimeoutError:
                    raise exc from None
                continue
            log.event("plan.located", frame=frame.seq, ms=log.elapsed(start), source="vision")
            return point

    async def verify_hint(self, device, scene, target, hint, written, guard, *, submit, ambiguous):
        """A model hint may disambiguate a submission, never replace its label."""
        guard()
        current = device.frame
        if current is not scene and changed(scene, current):
            return None
        require_label = submit or ambiguous
        if not require_label and not target.get("scope"):
            return hint
        words = await self.read(current)
        guard()
        if device.frame is not current and changed(current, device.frame):
            return None
        words = _check_header(words, target, current)
        if target.get("scope") and not any(key(w.text) == key(target["scope"]) for w in words):
            return None
        if not require_label:
            return hint
        x, y = hint
        labels = [w for w in _control_labels(words, target["label"])
                  if w.left <= x <= w.right and w.top <= y <= w.bottom]
        if len(labels) != 1:
            return None
        label = labels[0]
        # The visual hint resolves cross-axis offsets. Still require the requested
        # side of a distinct editor so an echoed query cannot select itself.
        if target.get("relation"):
            body = key(written or "")
            if not any(w != label and key(w.text) and key(w.text) in body
                       and related(label, w, target["relation"], aligned=False) for w in words):
                return None
        return label.center


class PipelinedReader(Reader):
    """Speculate locally on stable frames while a foreground plan is in flight."""
    quiet = .16

    def __init__(self, device):
        super().__init__()
        self.device = device
        # Do not queue a real lookup behind speculative OCR of an obsolete frame.
        self.ahead = Reader()
        self.job = self.scene = self.epoch = None

    async def close(self):
        if self.job:
            self.job.cancel()
            await asyncio.gather(self.job, return_exceptions=True)
        self.job = self.scene = self.epoch = None
        await self.ahead.close()
        await super().close()

    def current(self, scene, epoch):
        d = self.device
        return (d.online and not d.editing and d.edit_epoch == epoch
                and scene is d.frame and not invalidated(d, scene))

    async def _prepare(self, scene):
        start = monotonic()
        try:
            words = await self.ahead.read(scene)
        except UnsupportedAction:
            log.event("vision.prefetch", frame=scene.seq, result="failed", ms=log.elapsed(start))
            return None
        return words, log.elapsed(start)

    async def _follow(self, epoch):
        # Coalesce bursts and bound CPU work even on a long or stalled model call.
        for _ in range(2):
            if self.job and not self.job.done():
                await asyncio.shield(self.job)
            while True:
                scene = self.device.frame
                if not self.current(scene, epoch):
                    return
                if self.seq == scene.seq or (self.scene is scene and self.epoch == epoch):
                    await self.device.wait_for_change(scene, monitor=False)
                    continue
                await asyncio.sleep(self.quiet)
                if self.current(scene, epoch):
                    break
            self.scene, self.epoch = scene, epoch
            self.job = asyncio.create_task(self._prepare(scene))
            log.event("vision.prefetch", frame=scene.seq, result="started")

    async def during_plan(self, task):
        tracker = asyncio.create_task(self._follow(self.device.edit_epoch))
        try:
            await task
        finally:
            tracker.cancel()
            await asyncio.gather(tracker, return_exceptions=True)

    def prepared(self, frame):
        """Read a completed OCR result without waiting on, or starting, a worker."""
        if not self.current(frame, self.epoch) or self.scene is not frame:
            return None
        if not self.job or not self.job.done() or self.job.cancelled() or self.job.exception():
            return None
        result = self.job.result()
        return result[0] if result else None

    async def read(self, frame):
        if self.seq != frame.seq and self.scene is frame and self.current(frame, self.epoch):
            start = monotonic()
            result = await asyncio.shield(self.job)
            if not self.current(frame, self.epoch):
                # locate() retries on the latest capture within its normal budget.
                raise UnsupportedAction("画面已更新，重新定位目标", code="scope_changed")
            if result is not None:
                self.words, work = result
                self.seq = frame.seq
                log.event("vision.prefetch", frame=frame.seq, result="hit",
                          ms=log.elapsed(start), work_ms=work)
                return self.words
        return await super().read(frame)


def session_reader(device):
    if (device.unified and device.visual_only and not device.fast_demo
            and os.getenv("ANYDIVE_OCR_PREFETCH", "1") != "0"):
        return PipelinedReader(device)
    return Reader()
