"""Assemble adjacent speech segments without granting authority to transcripts."""
from dataclasses import dataclass
import re
import unicodedata

from . import intent, safety, watch

try:
    from opencc import OpenCC
except ImportError:  # Existing hosts can still compare exact scripts before updating.
    def simplified(value):
        return value
else:
    simplified = OpenCC("t2s").convert

# The server already waited for silence. Hold only the remainder, overlapping
# transcription and routing with the pause, not another fixed delay per request.
JOIN_WINDOW = .8
SPLIT_WINDOW = 1.5
FINAL_GRACE = 1.4
MAX_PARTS = 6
_LEAD = re.compile(r"(?:麻烦|请|你|帮我|替我|给我|先|\s)*(?:给|給|向|跟|和|回复|回覆)")


@dataclass
class Part:
    item: str
    stopped: float | None = None
    caption: str | None = None
    task: str = ""


def unfinished(text):
    """An address lead is context only, even if the router marks it TASK."""
    return bool(_LEAD.fullmatch((text or "").strip().rstrip("。！!，, …")))


def join_window(parts):
    # The final object of a fragmented request can arrive after the router
    # has already answered. Measure silence from VAD, never from API latency.
    incomplete = parts and unfinished(parts[-1].caption)
    return SPLIT_WINDOW if len(parts) > 1 or incomplete else JOIN_WINDOW


def normal(text):
    # Compare repeated context only. Never transliterate a title or a draft.
    return re.sub(r"[\s，,。.!！?？]+", "", simplified(unicodedata.normalize("NFKC", text))).casefold()


def qualifier(text):
    """A location, addressee or restriction can qualify an approved task."""
    text = simplified(text)
    if intent.OPERATE.search(text) or re.search(r"发送|删除|点击|提交|回复|转发|确认|监控|支付|修改", text):
        return False
    return bool(re.fullmatch(r"(?:请|麻烦|你|帮我|先|\s)*(?:在|到|向|给|对|跟|和|用|以)"
                             r"[^，,。！？!?]{1,48}", text))


@dataclass(frozen=True)
class RecipientChoice:
    request: str
    spoken: str
    routed: str

    def restore(self, name):
        if not valid_name(name):
            return ""
        m = _DIRECT.search(self.request)
        if not m or m[1] != self.routed:
            return ""
        # Only the address span can change. Do not rewrite a name in the body.
        text = self.request[:m.start(1)] + name + self.request[m.end(1):]
        limit = safety.constraint(self.request)
        if (destination(text) != (name, False) or safety.constraint(text) != limit
                or safety.protected_reason(text) or watch.requested(text)):
            return ""
        if limit == "automatic":
            text = text.rstrip("。！？!?,， ") + "，发送前让我确认"
            if safety.constraint(text) != "preview":
                return ""
        return text if len(text) <= 500 else ""


def valid_name(name):
    # Explicit corrections may supply a spelling that neither recognizer knew.
    return bool(re.fullmatch(r"[\w· -]{1,24}", name)
                and name not in ("其他人", "他", "她", "我", "对方", "当前会话", "你")
                and not re.search(r"收件人|群|取消|停止|确认|发送|转发|不要|改为|提交|删除", name)
                and not safety.SENSITIVE.search(name) and not safety.protected_reason(name))


def direct_chat(request):
    """Narrow, single-person chat requests suitable for read-only discovery."""
    dest = destination(request)
    return bool(dest and not dest[1] and valid_name(dest[0])
                and len(_DIRECT.findall(request)) == 1
                and not watch.requested(request) and not safety.protected_reason(request)
                and not safety.SENSITIVE.search(request)
                and safety.constraint(request) in ("automatic", "draft", "preview"))


def chat_request(request):
    # Limit name suggestions to direct chats on a visible WeChat screen.
    if not direct_chat(request):
        return False
    prefix = request[:_DIRECT.search(request).start()]
    return bool(re.fullmatch(r"(?:请|你|帮我|麻烦|替我|先|再|在|打开|用|通过|到|微信|上|里|[，,\s])*", prefix)
                and re.search(r"微信|聊天|聊聊", request)
                and not re.search(r"短信|邮件|QQ|钉钉|飞书|企业微信|WhatsApp|Telegram|视频|通话", request, re.I))


def _sounds(name):
    if not re.fullmatch(r"[\u3400-\u9fff]{2,8}", name):
        return ()
    try:
        from pypinyin import lazy_pinyin
    except ImportError:
        return ()
    return tuple(lazy_pinyin(name))


def _near(left, right):
    """Allow one nearby syllable, preserving surname and syllable count."""
    if not left or len(left) != len(right) or left[0] != right[0]:
        return False
    diff = [(a, b) for a, b in zip(left, right) if a != b]
    if len(diff) != 1:
        return False
    a, b = diff[0]
    if re.sub("ng?$", "", a) == re.sub("ng?$", "", b):
        return True
    # If the remainder agrees on a longer name, accept one varying
    # nasal final with the same onset for a suggestion, never a selection.
    return (len(left) >= 3 and a.endswith(("n", "ng")) and b.endswith(("n", "ng"))
            and re.split("[aeiouv]", a)[0] == re.split("[aeiouv]", b)[0])


def visible_contacts(choice, words, size):
    """Return suggestions only. Never use sounds for an edit or a submit."""
    w, h = size
    menu = [item.text for item in words if item.center[1] > h * .86]
    in_list = (any(re.fullmatch(r"微信(?:\s*[(（]\d+[）)])?|通讯录|联系人", item.text)
                   and item.center[1] < .13*h for item in words)
               and len(set(menu) & {"微信", "通讯录", "发现", "我"}) >= 2)
    names = (choice.spoken, choice.routed)
    sounds = tuple(_sounds(n) for n in names)
    matches = []
    for item in words:
        x, y = item.center
        # Avoid secondary text in conversations and all text in message bodies.
        if in_list:
            if not (.08*h < y < .91*h and .09*w < item.left < .36*w):
                continue
        elif not (.025*h < y < .103*h and abs(x - .5*w) < .16*w):
            continue
        value = item.text.strip()
        if not valid_name(value):
            continue
        if value in names:
            matches.append((0, value))
        elif (syllables := _sounds(value)):
            if syllables in sounds:
                matches.append((1, value))
            elif any(_near(syllables, prior) for prior in sounds):
                matches.append((2, value))
    # Keep duplicate labels, since two distinct rows must not appear unique.
    return tuple(n for _, n in sorted(matches)[:3])


def noise_tail(parts):
    """Only an explicitly empty final transcript can be dropped."""
    return (1 < len(parts) <= MAX_PARTS and parts[-1].caption is not None
            and not parts[-1].caption.strip() and not parts[-1].task)


def recoverable(part):
    text = (part.caption or "").strip()
    return bool(2 <= len(text) <= 500 and text.isprintable() and not unfinished(text)
                and not safety.confirmation(text) and not clarification(text)
                and not safety.protected_reason(text) and not safety.SENSITIVE.search(text)
                and not watch.requested(text) and safety.constraint(text) != "existing"
                and not re.search(r"别|停下|撤销|停止|取消|算了|不用了|确认|提交|删除|转账|支付", text))


REPLACE_DRAFT = re.compile(r"\s*(?:请|可以|允许)?(?:替换|覆盖)(?:现有|原有|原|当前的?)草稿[，,。！!]\s*")


def selects_contact(text):
    return text.strip().rstrip("。!！ ") in ("选这个联系人", "选择这个联系人")


def clarification(text):
    match = re.fullmatch(r"(?:收件人(?:是|为|為|改成|[：:])|发给的是|联系人是)\s*([^，,。！？!?：:\n]{1,24})",
                         text.strip().rstrip("。!！ "))
    return match[1].strip() if match else ""


def assemble(parts):
    result = resolve(parts)
    return result if isinstance(result, str) else ""


def resolve(parts):
    """The newest completed TASK is required. Never re-run an interrupted action."""
    if noise_tail(parts):
        parts = parts[:-1]
    last = parts[-1]
    task = last.task
    if unfinished(last.caption) or unfinished(task):
        return ""
    if not task or safety.confirmation(task):
        return task if len(parts) == 1 else ""
    if any(not p.caption or not p.caption.strip() for p in parts):
        return ""
    captions = [p.caption.strip() for p in parts]
    if (len(parts) == 2 and unfinished(captions[0])
            and not safety.confirmation(parts[0].task)):
        # A pause may separate the preposition from its object. Only rejoin
        # a literal address when the final router supplied the full action.
        joined = captions[0].rstrip("。！!，, …") + captions[1].lstrip("，, ")
        if destination(joined) and destination(task):
            captions = [joined]
    for part in reversed(parts[:len(captions)-1]):
        prefix = part.caption.strip().rstrip("。！!，, ")
        if not prefix or normal(prefix) in normal(task):
            continue
        if qualifier(prefix):
            task = prefix + "，" + task
        elif (part.task and len(task) <= 18 and not watch.requested(part.task)
              and not intent.OPERATE.search(simplified(task)) and not watch.requested(task)
              and not re.search(r"改|停|取消|别|不要|打开|点击|帮我|请|搜索|换|返回|关闭|发送|确认|提交|转发", task)
              and not re.search(r"[，,。？！!?]", task.rstrip("。！! "))):
            # A short trailing object such as a place or addressee, only
            # following an independently completed TASK, never an old guess.
            task = part.task.rstrip("。！! ") + task
        else:
            # Two independent commands must not become one compound action.
            return ""
    spoken = "，".join(captions)
    if (safety.constraint(simplified(spoken)) in ("draft", "preview", "observe")
            and safety.constraint(task) != safety.constraint(simplified(spoken))):
        return ""
    if (any(safety.protected_reason(p.caption) or safety.protected_reason(p.task) for p in parts)
            and not safety.protected_reason(task)):
        return ""
    if len(task) > 500 or not task.isprintable():
        return ""
    source, target = destination(spoken), destination(task)
    if target and not source:
        # The preceding fragment may have expired or been classified IGNORE.
        # A bare name at the start of the next segment is a veto only. Never
        # add it as a recipient or use it to construct an executable request.
        bare = re.match(r"^([\w· -]{1,24}?)(?=[发發](?:一|条|條|个|個|消息|微信|短信))", spoken)
        if bare and bare[1].strip() != target[0]:
            return ""
    if source and source != target:
        if (target and not source[1] and not target[1]
                and all(re.fullmatch(r"[\w· -]{1,24}", name) and not safety.SENSITIVE.search(name)
                        for name in (source[0], target[0]))
                and not any(watch.requested(t) or safety.protected_reason(t) or safety.SENSITIVE.search(t)
                            or len(_DIRECT.findall(t)) != 1 for t in (spoken, task))
                and safety.constraint(task) in ("automatic", "draft", "preview")):
            return RecipientChoice(task, source[0], target[0])
        return ""
    return task


# Compare a spoken destination with the action's visible scope, never just
# with arbitrary text on the screen. Only a group may add a member count.
_GROUP = re.compile(r"(?:在|到|向|给|給|进|進|去)(?:名[为為])?[「“\"]?"
                    r"([^，,。！？!?：:「」“”\"]{1,30}?)[」”\"]?(?:的)?群(?:聊)?(?:里|裡|裏|中|内|內|，|,|发|發|说|說|聊|回|$)")
_DIRECT = re.compile(r"(?:回复|回覆|给|給|跟|和)[「“\"]?([^，,。！？!?：:「」“”\"]{1,24}?)"
                     r"[」”\"]?(?:[，,]\s*)?(?=[发發](?:送|条|條|个|個|一|消息|微信|短信)|说|說|聊[天聊]|[：:])")


def destination(text):
    text = text.strip().rstrip("。！!？?")
    m = _GROUP.search(text)
    if m:
        return re.sub(r"^.+?(?:里的|中的)", "", m[1]).strip(), True
    m = _DIRECT.search(text)
    if m and m[1] not in ("我", "你", "他", "她", "对方", "当前会话"):
        return m[1].strip(), False
    return None


def check_destination(text, steps):
    effects = [s for s in steps if s.text or s.submit]
    if not effects:
        return
    target = destination(text)
    if not target:
        return
    expected, group = target
    for step in effects:
        # It is fine to type a query into a search field en route to the chat.
        scope = step.target.get("scope", "")
        if (not scope and not step.submit and not any(s.submit for s in effects)
                and step.text in (expected, expected + "群" if group else expected)):
            continue
        title = unicodedata.normalize("NFKC", scope).strip()
        expected = unicodedata.normalize("NFKC", expected)
        matches = title == expected
        if group:
            # The bare, stripped name could just as easily be a private chat.
            base = re.sub(r"\s*\([1-9]\d*\)$", "", title)
            matches = base == expected + "群" or (base != title and base == expected)
        if not matches:
            raise safety.Blocked("当前会话与语音指定的收件人不一致，已取消写入和发送")
        step.target["chat_header"] = True
        if step.text and not REPLACE_DRAFT.match(text):
            step.target["require_empty"] = True
        if effects[0].focus:
            step.target["editor_x"] = effects[0].focus[0]
