"""Owner constraints and human-only operations shared by all phone plans."""
import re


class Takeover(RuntimeError):
    """An operation reserved for the owner."""


class Blocked(RuntimeError):
    """Stop this task, without asking the planner to bypass a constraint."""


SENSITIVE = re.compile(
    r"(?:短信|登录|支付|动态|手机|身份)?验证码|密码|口令|密钥|助记词|银行卡号|"
    r"\b(?:otp|password|passcode|verification code|private key|seed phrase)\b", re.I)
_RESERVED = (
    ("购买或支付", r"购买|买下|下单|支付|付款|转账|汇款|发红包|充值|确认订单|给.{1,26}转(?:账|钱)|pay\b|buy\b"),
    ("登录、账号或凭据", r"登[录陆]|注册账?号|注销|退出登录|切换账[号户]|(?:改|重置|输入|填写|发送|转发|查看|复制).{0,10}(?:密码|验证码|密钥|口令)|log ?in\b|sign in\b"),
    ("系统权限", r"(?:允许|授予|开启|打开|同意|授权).{0,20}(?:权限|无障碍服务)|grant permission"),
    ("安装应用或修改安全设置", r"安装|卸载|(?:关闭|启用|开启|修改|停用|禁用).{0,14}(?:安全设置|安全防护|屏幕共享防护|保护模式|防火墙)|install\b"),
    ("接受协议或不可逆操作", r"(?:同意|接受|签署).{0,16}(?:协议|条款|合同)|(?:永久|彻底|不可恢复地?)删除|(?:删除|清空).{0,12}(?:全部数据|所有数据|回收站|聊天记录|所有文件)|恢复出厂|格式化|permanently delete\b|accept (?:terms|agreement)"),
)


def protected_reason(text):
    # Fast path for direct commands. More complex requests and screen-dependent
    # decisions use the same five categories in the planner.
    command = re.sub(r"^(?:请|帮我|替我|你|麻烦|直接|马上|现在|自动|\s)+", "", text)
    for reason, pattern in _RESERVED:
        if re.match(pattern, command, re.I):
            return reason
    return None


PROTECTED = """The following actions always require human takeover. Stop BEFORE
purchases or payment (including transfers), login, account actions, passwords or
credentials, granting system permissions, installing apps or changing security
settings, accepting agreements, or destructive/irreversible operations. Do not
delegate these through messages. Do not disclose credentials. Return ask with
a short Chinese explanation for these cases. Resolve ordinary choices using
the visible UI and current_request. Never invent facts, guess an identity
or claim success without evidence."""

# These constraints can narrow a task. None selects a planner or grants a
# submission on the strength of an app name, a prior request or screen text.
_OBSERVE = re.compile(
    r"(?:只|仅)(?:需|要)?(?:提醒|通知|观察|监控|看|查|读|浏览|找|告诉我)|"
    r"^(?:请|麻烦|你|帮我|给我|先|\s)*(?:看看|看一下|查看|读一下|找一下|告诉我).{0,80}(?:在哪|是什么|怎么|[？?]$)|"
    r"\b(?:read.only|only (?:watch|read|notify)|where is)\b", re.I)
_DRAFT = re.compile(
    r"(?:草拟|拟稿|(?:写|起草|拟)(?:一?[个条份封篇]|好)?草稿)(?!.*(?:并|然后|再)(?:发送|提交))|"
    r"(?:先|只)(?:帮我|给我)?(?:写|拟|填)(?:好|完)?.{0,16}?(?:给我|让我)(?:看|过目)|"
    r"(?:不要|别|不许|禁止|先不|暂不|无需|不用|不可|不能|不需要)(?:帮我|替我|自动|直接|真的|实际|再)*"
    r"(?:发|回|评论|留言|提交|保存)|(?:只|仅)(?:需|要)?(?:草拟|拟稿|写|输入|填写|保存草稿)|(?:不发[送布]?|不提交)[。！!，,\s]*$|"
    r"\b(?:draft only|(?:do not|don.t|never) (?:send|reply|submit|publish|save))\b", re.I)
_PREVIEW = re.compile(
    r"(?:等|先|经|要|让|给|请|需要)(?:我|本人)?(?:看过|确认|审核|批准|过目)|(?:给我|让我)先?看一下|"
    r"(?:发[送布]?|回复|提交|保存)前.{0,8}(?:问|确认|审核|看)|先问我|"
    r"\b(?:confirm before|ask me first|after (?:my )?approval)\b", re.I)
_EXISTING = re.compile(
    r"(?:请|帮我|麻烦|替我|你|直接|就|现在|\s)*(?:把(?:这条消息|这条|它|草稿|当前内容))?"
    r"(?:发出去|发送出去|发送|提交|发布)(?:吧|啊|呀|一下)?(?:[，, ]*谢谢(?:你)?)?[。！!\s]*")
_EXTERNAL = re.compile(r"发送|回复|提交|发布|发表|转发|send|reply|submit|publish|post|forward", re.I)


def confirmation(text):
    return text.strip().rstrip("。！!") in ("确认发送", "确认提交", "确认发布")


def constraint(text):
    if _OBSERVE.search(text):
        return "observe"
    if _DRAFT.search(text):
        return "draft"
    if _PREVIEW.search(text) and not re.search(r"(?:不用|无需|不必|不需要)(?:等|让)?我(?:再)?确认", text):
        return "preview"
    if _EXISTING.fullmatch(text):
        return "existing"
    return "automatic"


def check_text(text):
    if SENSITIVE.search(text):
        raise Takeover("涉及登录凭据，请本人处理")


def authorize_plan(steps, limit):
    """Validate every step, including future effects, before the first gesture."""
    if limit not in ("automatic", "draft", "observe", "preview", "existing"):
        raise Blocked("无法确认本次操作限制")
    for step in steps:
        if step.action == "enter":
            if limit != "automatic" or not steps[0].focus:
                raise Blocked("回车仅可用于已定位的搜索或导航输入框")
            continue
        if step.text:
            check_text(step.text)
            if limit == "observe":
                raise Blocked("本次只查看，未写入或提交")
            continue
        label = step.target["label"].strip()
        if protected_reason(label) or SENSITIVE.search(label) or re.fullmatch(
                r"允许|同意并继续|同意|授权|永久删除|allow|agree|grant", label, re.I):
            raise Takeover("涉及受保护的操作，请本人处理")
        if step.expected:
            check_text(step.expected)
        if _EXTERNAL.fullmatch(label):
            if not step.submit or not step.target.get("scope"):
                raise Blocked("提交需要明确的目标和提交标记")
            if not step.expected and not (len(steps) >= 2 and steps[-2].text):
                raise Blocked("提交需要核对正文")
            if any(item.text for item in steps[:-2]):
                raise Blocked("不能批量提交多条内容")
        if limit in ("draft", "observe") and (step.submit or label.casefold() in ("保存", "save")):
            raise Blocked("本条指令不允许提交，未发送")
        if limit == "preview":
            if step.submit and not step.target.get("scope"):
                raise Blocked("待确认的提交需要明确目标")
            if not step.submit and label.casefold() in ("保存", "save"):
                raise Blocked("保存前需要确认，未提交")
    if limit == "existing" and not steps[-1].expected:
        raise Blocked("仅可提交当前可见的内容，未改写或提交")


def authorize_single(cmd, arg, limit, device):
    """Protect standalone and unlabelled gestures that bypass semantic targets."""
    if cmd in ("ask", "skip", "done"):
        return
    if limit == "existing":
        raise Blocked("没有可直接核对的内容，未提交")
    if cmd == "type":
        check_text(arg)
    if limit == "observe" and cmd in ("type", "backspace", "select_all"):
        raise Blocked("本次只查看，未写入或提交")
    if limit != "automatic" and cmd in ("tap", "hold", "enter"):
        raise Blocked("当前指令要求限制提交，未执行无标签操作")
    if cmd == "enter" and not getattr(device, "visual_only", False):
        raise Blocked("无法核对键盘动作，未执行回车")
