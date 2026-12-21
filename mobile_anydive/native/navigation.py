"""Narrow eligibility and independent visual checks for speculative Android reads."""

import re

from . import plans, safety, vision, watch
from ..android import unchanged_row


# A backup cannot choose an app, a person or an operation by implication.
# A single literal destination must be present in the final owner request.
_OPEN = re.compile(
    r"(?:请|你|帮我|麻烦|替我|先|\s)*(?:打开|进入|点开|切换到|切到|转到|查看|"
    r"open\s+|go to\s+|switch to\s+)([^，,、。？！!?;；:：\n]{1,50})", re.I)
_EFFECT = re.compile(
    r"发|写|输入|编辑|回复|转账|支付|授权|权限|确认|购买|删除|清除|清空|移除|"
    r"保存|提交|注册|登录|退出|开启|关闭|启用|停用|安装|卸载|重置|修改|设置为|"
    r"新增|新建|添加|下单|同意|拒绝|分享|上传|下载|拨打|呼叫|联系人|聊天|群聊|"
    r"切换账号|接着|然后|并且|并|不要|取消|再|或者|以及|"
    r"\b(?:submit|send|save|delete|clear|reset|reply|allow|confirm|buy|and|then|or)\b", re.I)


def destination(text):
    value = text.strip().rstrip("。！! ")
    match = _OPEN.fullmatch(value)
    if (not match or _EFFECT.search(value) or safety.SENSITIVE.search(value)
            or safety.protected_reason(value) or safety.constraint(value) != "automatic"
            or watch.requested(value)):
        return ""
    return match[1].strip().strip("「」“”\"").strip()


def path(text):
    """All clauses must be independent, positive navigation instructions."""
    clauses = re.split(r"\s*(?:[，,。]\s*(?:然后|接着|再)?|然后|接着|再(?=打开|进入|点开|切换到))\s*",
                       text.strip().rstrip("。！! "))
    if not 1 <= len(clauses) <= 3:
        return ()
    names = tuple(destination(c) for c in clauses)
    return names if all(names) and len(set(names)) == len(names) else ()


def matches_label(name, label):
    return bool(label and name in (label, label + "分类", label + "页面", label + "选项卡"))


def next_name(context):
    names = path(context.get("current_request", ""))
    index = context.get("navigation_step", 0)
    if not 0 <= index < len(names):
        return ""
    if index:
        history = context.get("recent_actions", [])[-index:]
        if len(history) != index or not all(
                row.startswith("tap ") and matches_label(name, row[4:])
                for name, row in zip(names, history)):
            return ""
    return names[index]


def eligible(context):
    if (not context.get("action_plan") or context.get("submission_limit") != "automatic"
            or any(context.get(k) for k in ("feedback", "watch", "watch_evidence",
                    "watch_conversation", "verify_result", "reference_data", "checkpoint",
                    "locate_editor", "locate_target", "scroll_start_frame"))):
        return False
    return bool(next_name(context))


def _single_tap(line, frame):
    try:
        cmd, steps = plans.decode(line, frame.image.size)
        if cmd != "plan" or len(steps) != 1:
            return None
        step = steps[0]
        if (step.action != "tap" or step.submit or not step.point
                or set(step.target) != {"label"} or step.expected):
            return None
        safety.authorize_plan(steps, "automatic")
    except (ValueError, safety.Blocked, safety.Takeover):
        return None
    return step


def stable_tap(line, frame, current):
    step = _single_tap(line, frame)
    return bool(step and not _EFFECT.search(step.target["label"])
                and not vision.icon_label(step.target["label"])
                and unchanged_row(frame, current, step.point))


def verified(line, context, frame, words):
    """Accept only one bounded tap on the unique, explicitly named visible label."""
    if not words or not eligible(context) or not (step := _single_tap(line, frame)):
        return False
    label = step.target["label"]
    if not matches_label(next_name(context), label):
        return False
    # An OCR spacing or case difference cannot disambiguate two controls.
    key = vision.key(label)
    matches = [w for w in words if vision.key(w.text) == key]
    if len(matches) != 1 or matches[0].text != label or vision.icon_label(label):
        return False
    w, (x, y) = matches[0], step.point
    return w.left <= x <= w.right and w.top <= y <= w.bottom
