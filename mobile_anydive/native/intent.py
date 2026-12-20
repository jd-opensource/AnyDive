"""Short-lived referents and conservative checks for an answer without an action."""
from dataclasses import dataclass
import re
from time import monotonic

from . import safety


# These patterns can request a recheck. They grant no action or permission.
EXPLAIN = re.compile(
    r"怎么|如何|为什么|教程|步骤|只(?:想知道|回答|告诉)|有没有|是否|能否介绍|能不能介绍|教我|讲解|"
    r"(?:不要|不用|不需要|别|先不|请勿|不许)(?:帮我|给我|替我)?(?:操作|播放|放|打开|切|点|搜|调|执行)|"
    r"(?:在哪[里儿]?|是什么|有什么|了吗|了没|着吗|的是谁|叫什么|哪首歌)[？?。！!]*$"
)
OPERATE = re.compile(
    r"打开|切到|切换|调到|转到|进入|点开|点一下|跳到|带我去|切回|调出|搜一下|搜一搜|"
    r"搜索|查找|帮我找|播放|我想(?:要)?听|放一首|放这|放那|你放|帮我放|开始计时|"
    r"帮我(?:在.{1,15})?(?:填|算|输入|按)|(?:输入|填入|填到).{0,20}(?:栏|框|换算|显示)|"
    r"(?:帮我|替我|给我|麻烦你|请)(?:先|再)?(?:订|定|设|建|加|新建|创建|保存|添加|记录|修改|调整)|"
    r"(?:把|将).{1,55}?(?:改成|换成|改到|调成|提前|推迟|挪|移到|放进|加到|存到|写进|关掉|开启|关闭)|"
    r"(?:放一下|接着放|继续放|放这首)"
)
REFER = re.compile(r"[这那上](?:个|一|首|部|本|条|张|款|里|边|面|次|种)|刚才|播放它|打开它|那你|就它|你说的")
MEDIA = re.compile(r"播放|放一?首|放一下|接着放|继续放|想(?:要)?听|帮我放|音乐|歌曲|曲风|播放器|播客")
SWITCH = re.compile(r"换|改用|改成|改为")
ADVICE = re.compile(r"你可以|请先|建议你|可以通过|操作步骤|方法是|歌名是|主题曲是")
ALREADY = re.compile(r"已在|已经在|当前(?:就在|正|为|是|显示|处于)|正在播放|已是|已处于|已经是")
PRIVATE = re.compile(r"发给|发送|转发|回复|提交|发布|收件人|联系人|群聊|发消息|监控|付款|支付|转账")


def eligible(text):
    return (safety.constraint(text) == "automatic" and not safety.protected_reason(text)
            and not PRIVATE.search(text) and not safety.SENSITIVE.search(text))


@dataclass(frozen=True)
class Reference:
    request: str
    answer: str
    when: float

    @classmethod
    def capture(cls, text, outcome, summary):
        if (outcome == "done" or MEDIA.search(text)) and eligible(text):
            answer = summary[:160] if outcome == "done" and eligible(summary) else ""
            return cls(text[:240], answer, monotonic())

    def resolve(self, text):
        if monotonic() - self.when > 120 or not eligible(text):
            return
        if MEDIA.search(self.request) and SWITCH.search(text) and MEDIA.search(text):
            if self.answer and REFER.search(text):
                return {"request": self.request, "answer": self.answer}
            return {"request": self.request}
        if self.answer and REFER.search(text) and OPERATE.search(text):
            return {"request": self.request, "answer": self.answer}


def answer_only(text, summary, actions):
    """A user-facing explanation does not establish that the phone changed."""
    return bool(not actions and OPERATE.search(text) and not EXPLAIN.search(text)
                and not PRIVATE.search(text) and (ADVICE.search(summary) or not ALREADY.search(summary)))


# Explicit, on-device assistance can be split at a human-only boundary.
# A plain how-to question, file download or compound task is never rewritten.
_APP = re.compile(r"(?:请|你|帮我|麻烦|替我|\s)*(?:在应用商店下载|下载(?:一个|个))"
                  r"[“「]?([\w·+ -]{1,35}?)[”」]?(?:吧|啊)?[。！! ]*")
_DEVICE = re.compile(r"(?:请|你|帮我|麻烦|替我|\s)*(?:看看|看一下|找一下|查一下|查看)"
                     r"(?:在)?(?:我的|这台|这部|本机的?)手机(?:里面|里|上)?(?:怎么|如何)"
                     r"(?:打开|开启|找到|进入|设置)([\w· -]{2,22}?)(?:吧|呢)?[。！？!? ]*")


def lookup(text):
    if (not eligible(text) or re.search(
            r"只说|不要|不用|不要动|别|先不|然后|并且|再|文件|文档|图片|视频|链接|网址|附件|安装|卸载|密码|授权", text)):
        return
    for kind, pattern in (("store", _APP), ("settings", _DEVICE)):
        match = pattern.fullmatch(text.strip())
        if match:
            query = match[1].strip()
            if query and query not in ("一个", "一下", "应用", "软件", "游戏") and not safety.protected_reason(query):
                return dict(kind=kind, query=query)


LOOKUP = """The owner requested on-device assistance. lookup_only narrows the task.
For store, navigate to the app store and search for the literal app name only.
For settings, use device Settings to locate an entry, then explain the visible path.
Prefer the shortest safe preparation over a tutorial. Return ONE step per observation:
home, back, a single tap with exact visible label for Settings, app store or search,
or a single type with focus inside the labeled search field and only the query.
No unlabeled point, switches, editing other fields, search submission, downloads,
installations, permission dialogs, login or other effects. Stop at results or
the first blocked step. Return ask with the exact next human action. Never claim
that the installation or settings change was completed."""

_APPS = dict(store=("应用商店", "应用市场", "软件商店", "应用商城", "Play 商店", "App Store"),
             settings=("设置", "系统设置", "Settings"))
_SEARCH = re.compile(r"(?:搜索|查找)(?:框|应用|应用和游戏|应用和游戏等|设置项|系统设置项|设置|软件)?|Search")
# A magnifying glass and adjacent prompt are often recognized as one run.
# Strip only a solitary glyph, never the leading characters of an instruction.
_LENS = re.compile(r"^(?:[QO]|[^\w\s])\s*(?=搜索|查找|发现|Search)")


def search_fields(goal, words, history):
    apps = _APPS[goal["kind"]]
    entered = any(w.text in apps for w in words) or any(a == "tap " + app for a in history for app in apps)
    hits = []
    for word in words:
        text = _LENS.sub("", word.text)
        domain = ("设置" in text if goal["kind"] == "settings" else
                  "应用" in text or "软件" in text)
        if ((entered or domain) and _SEARCH.fullmatch(text)
                or (domain and _LENS.match(word.text) and text.startswith(("发现", "搜索", "查找"))
                    and not re.search(r"安装|下载|支付|同意|授权|启用|允许", text))):
            hits.append(word)
    return hits


def bind_search(goal, cmd, arg, words, history):
    """Bind even an unlabeled model point to a unique OCR search hint."""
    fields = search_fields(goal, words, history)
    point = None
    if cmd == "tap":
        point = arg
    elif (cmd == "plan" and len(arg) == 1 and arg[0].action == "tap"
          and not arg[0].submit and set(arg[0].target) == {"label"}
          and (_SEARCH.fullmatch(arg[0].target["label"]) or
               any(_LENS.sub("", w.text) == arg[0].target["label"] for w in fields))):
        point = arg[0].point
    if point and len(fields) == 1:
        field = fields[0]
        x, y = point
        if field.left <= x <= field.right and field.top <= y <= field.bottom:
            from .plans import Step
            return "plan", [Step("tap", None, dict(label=field.text), False, point=point)]
    return cmd, arg


def check_lookup(goal, cmd, arg, words, history):
    """A scoped label or query is mandatory. Never recover by coordinates."""
    if cmd in ("home", "back", "wait", "ask", "skip", "done"):
        return True
    if cmd != "plan" or len(arg) != 1 or arg[0].submit or arg[0].expected:
        return False
    step = arg[0]
    apps = _APPS[goal["kind"]]
    search = search_fields(goal, words, history)
    if step.action == "type":
        if not step.focus or step.text != goal["query"] or len(search) != 1:
            return False
        x, y = step.focus
        w = search[0]
        return w.left <= x <= w.right and w.top <= y <= w.bottom
    if step.action != "tap" or step.target.get("relation"):
        return False
    label = step.target["label"]
    visible = [w for w in words if w.text == label]
    if len(visible) != 1 or (label not in apps and visible[0] not in search):
        return False
    if step.point:
        x, y = step.point
        w = visible[0]
        return w.left <= x <= w.right and w.top <= y <= w.bottom
    return True
