from __future__ import annotations

import asyncio
import base64
import copy
import io
import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from abc import ABC, abstractmethod
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from benchmarks.core.schema import CameraFrame


def encode_frame_base64(frame: CameraFrame, *, image_format: str = "png") -> str:
    is_jpeg = image_format.lower() in ("jpg", "jpeg")
    if not is_jpeg and frame.png_base64:
        return frame.png_base64
    cached_jpeg = getattr(frame, "_jpeg_base64", None)
    if is_jpeg and cached_jpeg:
        return cached_jpeg
    img = frame.image
    if img is None:
        if frame.png_base64 and is_jpeg:
            from PIL import Image

            img = Image.open(io.BytesIO(base64.b64decode(frame.png_base64)))
        else:
            raise ValueError(f"CameraFrame {frame.name!r} has neither png_base64 nor image")
    if isinstance(img, (bytes, bytearray)):
        encoded = base64.b64encode(bytes(img)).decode("ascii")
    elif hasattr(img, "save"):
        buf = io.BytesIO()
        if is_jpeg:
            rgb = img.convert("RGB") if getattr(img, "mode", "RGB") != "RGB" else img
            rgb.save(buf, format="JPEG", quality=85)
        else:
            img.save(buf, format="PNG")
        encoded = base64.b64encode(buf.getvalue()).decode("ascii")
    else:
        raise TypeError(f"Unsupported frame image type: {type(img).__name__}")
    if is_jpeg:
        try:
            setattr(frame, "_jpeg_base64", encoded)
        except AttributeError:
            pass
    else:
        frame.png_base64 = encoded
    return encoded


@dataclass(frozen=True)
class ModelProfile:
    name: str
    think_end: str | None = "</think>"
    strip_historical_think: bool = False
    replay_reasoning_content: bool = False
    image_format: str = "png"
    default_sampling: dict[str, Any] = field(
        default_factory=lambda: {"temperature": 1.0, "top_p": 0.95, "max_tokens": 32768}
    )
    extra_body: dict[str, Any] = field(default_factory=dict)
    max_context_tokens: int = 260096
    max_images: int = 1016


BUILTIN_PROFILES: dict[str, ModelProfile] = {
    "qwen3_vl": ModelProfile(
        name="qwen3_vl",
        think_end="</think>",
        strip_historical_think=False,
        replay_reasoning_content=True,
        image_format="png",
        default_sampling={"temperature": 1.0, "top_p": 0.95, "max_tokens": 32768},
        extra_body={"top_k": 20, "chat_template_kwargs": {"enable_thinking": True}},
        max_context_tokens=260096,
        max_images=1016,
    ),
    "qwen36": ModelProfile(
        name="qwen36",
        think_end="</think>",
        strip_historical_think=True,
        replay_reasoning_content=False,
        image_format="png",
        default_sampling={"temperature": 0.7, "top_p": 0.95, "max_tokens": 32768},
        extra_body={"chat_template_kwargs": {"enable_thinking": True}},
        max_context_tokens=262144,
        max_images=1016,
    ),
    "deepseek_chat": ModelProfile(
        name="deepseek_chat",
        think_end="</think>",
        strip_historical_think=True,
        replay_reasoning_content=False,
        image_format="png",
        default_sampling={"temperature": 0.0, "top_p": 0.95, "max_tokens": 4096},
        extra_body={},
        max_context_tokens=131072,
        max_images=64,
    ),
    "deepseek_flash": ModelProfile(
        name="deepseek_flash",
        think_end="</think>",
        strip_historical_think=True,
        replay_reasoning_content=False,
        image_format="png",
        default_sampling={"temperature": 0.0, "top_p": 0.95, "max_tokens": 2048},
        extra_body={"thinking": {"type": "disabled"}},
        max_context_tokens=1048576,
        max_images=256,
    ),
    "openai_chat": ModelProfile(
        name="openai_chat",
        think_end=None,
        strip_historical_think=False,
        replay_reasoning_content=True,
        image_format="png",
        default_sampling={"temperature": 0.0, "max_tokens": 8192},
        extra_body={},
        max_context_tokens=256000,
        max_images=256,
    ),
    "gpt6_terra": ModelProfile(
        name="gpt6_terra",
        think_end=None,
        strip_historical_think=False,
        replay_reasoning_content=False,
        image_format="jpeg",
        default_sampling={"max_completion_tokens": 8192},
        extra_body={"reasoning_effort": "low"},
        max_context_tokens=400000,
        max_images=256,
    ),
}


def get_profile(name: str) -> ModelProfile:
    if name not in BUILTIN_PROFILES:
        raise KeyError(f"Unknown model profile {name!r}; available: {sorted(BUILTIN_PROFILES)}")
    return BUILTIN_PROFILES[name]


_THINK_BLOCK_RE = re.compile(r"<think>.*?</think>\s*", re.DOTALL)


def strip_think_tags(text: str) -> str:
    return _THINK_BLOCK_RE.sub("", text).strip()


class ContextPolicy(ABC):
    name: str

    @abstractmethod
    def prepare(
        self,
        messages: list[dict[str, Any]],
        *,
        profile: ModelProfile,
    ) -> list[dict[str, Any]]:
        pass


class FullHistoryPolicy(ContextPolicy):
    name = "full_history"

    def prepare(
        self,
        messages: list[dict[str, Any]],
        *,
        profile: ModelProfile,
    ) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        last_idx = len(messages) - 1
        for idx, msg in enumerate(messages):
            copied = copy.deepcopy(msg)
            if (
                profile.strip_historical_think
                and copied.get("role") == "assistant"
                and idx < last_idx
                and isinstance(copied.get("content"), str)
            ):
                copied["content"] = strip_think_tags(copied["content"])
            if not profile.replay_reasoning_content:
                copied.pop("reasoning_content", None)
            out.append(copied)
        return out


class WindowedImagesPolicy(ContextPolicy):
    def __init__(self, keep_image_turns: int = 5) -> None:
        if keep_image_turns < 1:
            raise ValueError("keep_image_turns must be >= 1")
        self.keep_image_turns = keep_image_turns
        self.name = f"windowed_images(k={keep_image_turns})"

    def prepare(
        self,
        messages: list[dict[str, Any]],
        *,
        profile: ModelProfile,
    ) -> list[dict[str, Any]]:
        base = FullHistoryPolicy().prepare(messages, profile=profile)
        user_indices = [i for i, m in enumerate(base) if m.get("role") == "user"]
        keep_set = set(user_indices[-self.keep_image_turns :])

        for idx in user_indices:
            if idx in keep_set:
                continue
            content = base[idx].get("content")
            if isinstance(content, list):
                new_blocks: list[dict[str, Any]] = []
                dropped = 0
                for block in content:
                    if block.get("type") in ("image", "image_url"):
                        dropped += 1
                    else:
                        new_blocks.append(block)
                if dropped:
                    new_blocks.append(
                        {"type": "text", "text": f"[{dropped} historical camera frame(s) omitted]"}
                    )
                base[idx]["content"] = new_blocks
        return base


class BlockWindowedImagesPolicy(ContextPolicy):
    """Prefix-stable image window using block eviction across [keep_min, keep_max].

    Within each epoch of ``block = keep_max - keep_min + 1`` user turns, earlier
    turns are never modified so provider/vLLM prefix KV-caches remain valid.
    Once the window exceeds ``keep_max``, the oldest ``block`` image turns are
    evicted together, returning the active window to ``keep_min``.
    """

    def __init__(self, keep_min: int = 4, keep_max: int = 8) -> None:
        if keep_min < 1:
            raise ValueError("keep_min must be >= 1")
        if keep_max < keep_min:
            raise ValueError("keep_max must be >= keep_min")
        self.keep_min = keep_min
        self.keep_max = keep_max
        self.keep_image_turns = keep_max
        self.name = f"block_windowed_images(min={keep_min},max={keep_max})"

    def _evicted_user_count(self, total_user_turns: int) -> int:
        # Hold eviction count steady across each epoch of `block` turns so the
        # serialized prefix stays byte-identical until the window exceeds keep_max.
        if total_user_turns <= self.keep_max:
            return 0
        block = self.keep_max - self.keep_min + 1
        epochs = (total_user_turns - self.keep_min) // block
        return epochs * block

    def prepare(
        self,
        messages: list[dict[str, Any]],
        *,
        profile: ModelProfile,
    ) -> list[dict[str, Any]]:
        base = FullHistoryPolicy().prepare(messages, profile=profile)
        user_indices = [i for i, m in enumerate(base) if m.get("role") == "user"]
        evict_n = self._evicted_user_count(len(user_indices))
        if evict_n <= 0:
            return base

        for idx in user_indices[:evict_n]:
            content = base[idx].get("content")
            if isinstance(content, list):
                new_blocks: list[dict[str, Any]] = []
                dropped = 0
                for block in content:
                    if block.get("type") in ("image", "image_url"):
                        dropped += 1
                    else:
                        new_blocks.append(block)
                if dropped:
                    new_blocks.append(
                        {"type": "text", "text": f"[{dropped} historical camera frame(s) omitted]"}
                    )
                base[idx]["content"] = new_blocks
        return base


class CompactionPolicy(ContextPolicy):
    def __init__(self, keep_recent_turns: int = 6, stride: int = 1) -> None:
        if keep_recent_turns < 1:
            raise ValueError("keep_recent_turns must be >= 1")
        if stride < 1:
            raise ValueError("stride must be >= 1")
        self.keep_recent_turns = keep_recent_turns
        self.stride = stride
        self.name = (
            f"compaction(k={keep_recent_turns})"
            if stride == 1
            else f"compaction(k={keep_recent_turns},stride={stride})"
        )

    def prepare(
        self,
        messages: list[dict[str, Any]],
        *,
        profile: ModelProfile,
    ) -> list[dict[str, Any]]:
        base = FullHistoryPolicy().prepare(messages, profile=profile)
        if not base:
            return base
        system_msgs = [m for m in base if m.get("role") == "system"]
        dialog = [m for m in base if m.get("role") != "system"]

        keep_msg_count = self.keep_recent_turns * 2 + 1
        if len(dialog) <= keep_msg_count:
            return system_msgs + dialog

        if self.stride == 1:
            compact_msg_count = len(dialog) - keep_msg_count
        else:
            # Quantize compaction to `stride`-turn steps so the leading
            # [COMPACTED HISTORY] message remains unchanged between boundaries.
            excess_pairs = (len(dialog) - keep_msg_count) // 2
            compact_pairs = (excess_pairs // self.stride) * self.stride
            if compact_pairs <= 0:
                return system_msgs + dialog
            compact_msg_count = compact_pairs * 2

        older = dialog[:compact_msg_count]
        recent = dialog[compact_msg_count:]
        summary_lines: list[str] = ["[COMPACTED HISTORY]"]
        turn_no = 0
        for msg in older:
            role = msg.get("role")
            if role == "user":
                turn_no += 1
                text_parts = _extract_text(msg.get("content"))
                if text_parts.startswith("[EVENT] "):
                    # turn_text ends with the state and reminder. Split from the
                    # right so multiple events and multiline goals survive intact.
                    observation = text_parts.rsplit("\n\n", 2)[0]
                else:
                    observation = text_parts.splitlines()[0][:160] if text_parts else ""
                summary_lines.append(f"Turn {turn_no} obs: {observation}")
            elif role == "assistant":
                cleaned = strip_think_tags(_extract_text(msg.get("content")))
                compact = " ".join(cleaned.split())
                summary_lines.append(f"Turn {turn_no} act: {compact[:200]}")

        compacted_msg = {"role": "user", "content": "\n".join(summary_lines)}
        return system_msgs + [compacted_msg] + recent


def build_context_policy(name: str) -> ContextPolicy:
    if name == "full_history":
        return FullHistoryPolicy()
    if name.startswith("block_windowed_images"):
        _, _, param = name.partition(":")
        if not param:
            return BlockWindowedImagesPolicy()
        parts = param.split(":")
        if len(parts) == 1:
            k = int(parts[0])
            return BlockWindowedImagesPolicy(keep_min=k, keep_max=k * 2)
        if len(parts) == 2:
            return BlockWindowedImagesPolicy(keep_min=int(parts[0]), keep_max=int(parts[1]))
        raise ValueError(f"Invalid block_windowed_images spec {name!r}; expected keep_min:keep_max")
    if name.startswith("windowed_images"):
        _, _, param = name.partition(":")
        return WindowedImagesPolicy(keep_image_turns=int(param) if param else 5)
    if name.startswith("compaction"):
        _, _, param = name.partition(":")
        if not param:
            return CompactionPolicy()
        parts = param.split(":")
        if len(parts) == 1:
            return CompactionPolicy(keep_recent_turns=int(parts[0]))
        if len(parts) == 2:
            return CompactionPolicy(keep_recent_turns=int(parts[0]), stride=int(parts[1]))
        raise ValueError(f"Invalid compaction spec {name!r}; expected k or k:stride")
    raise ValueError(f"Unknown context policy {name!r}")


def _extract_text(content: Any) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(b.get("text", "") for b in content if b.get("type") == "text")
    return ""


@dataclass
class ModelTurnResult:
    text: str
    reasoning_text: str = ""
    prompt_tokens: int = 0
    completion_tokens: int = 0
    reasoning_tokens: int = 0
    wall_time_s: float = 0.0
    finish_reason: str | None = None
    opaque_reasoning: Any = None
    early_stopped: bool = False
    cached_tokens: int | None = None
    ttft_s: float | None = None


def _extract_cached_tokens(usage: Any) -> int | None:
    """Return provider-reported cached prompt tokens, or None if omitted."""
    if not isinstance(usage, dict):
        return None
    details = usage.get("prompt_tokens_details")
    if isinstance(details, dict) and details.get("cached_tokens") is not None:
        return max(0, int(details["cached_tokens"]))
    if usage.get("prompt_cache_hit_tokens") is not None:
        return max(0, int(usage["prompt_cache_hit_tokens"]))
    return None


def apply_effort_to_payload(
    payload: dict[str, Any],
    *,
    profile: ModelProfile,
    effort: str | None,
) -> dict[str, Any]:
    """Translate abstract reasoning effort onto provider-specific request fields.

    Binary thinking backends (Qwen vLLM ``chat_template_kwargs``, DashScope
    ``enable_thinking``, DeepSeek ``thinking``) disable chain-of-thought on
    ``none`` / ``low`` cruise turns and enable it on ``medium`` / ``high`` /
    ``xhigh`` turns without leaking unsupported ``reasoning_effort`` keys.
    OpenAI-style endpoints receive standard ``none | low | medium | high``
    values (clamping internal ``xhigh`` to ``high``).
    """
    if not effort or effort == "default":
        return payload

    enable_binary_thinking = effort not in ("none", "low")
    wire_effort = "high" if effort == "xhigh" else effort
    model_id = str(payload.get("model") or "").lower()
    base_model = model_id.rsplit("/", 1)[-1]
    is_qwen_model = base_model.startswith("qwen")
    supports_openai_effort = (
        "reasoning_effort" in payload
        or "reasoning_effort" in profile.extra_body
        or base_model.startswith(("gpt-5", "gpt-6", "o1", "o3", "o4"))
    )

    if isinstance(payload.get("chat_template_kwargs"), dict):
        ctk = dict(payload["chat_template_kwargs"])
        ctk["enable_thinking"] = enable_binary_thinking
        ctk.pop("reasoning_effort", None)
        payload["chat_template_kwargs"] = ctk
        payload.pop("reasoning_effort", None)
    elif "enable_thinking" in payload or "thinking_budget" in payload or is_qwen_model:
        payload["enable_thinking"] = enable_binary_thinking
        if not enable_binary_thinking:
            payload.pop("thinking_budget", None)
        payload.pop("reasoning_effort", None)
    elif profile.name.startswith("deepseek") or isinstance(payload.get("thinking"), dict):
        payload["thinking"] = {"type": "enabled" if enable_binary_thinking else "disabled"}
        payload.pop("reasoning_effort", None)
    elif supports_openai_effort:
        payload["reasoning_effort"] = wire_effort
    return payload


class ModelTransport(ABC):
    @property
    @abstractmethod
    def model_name(self) -> str:
        pass

    @abstractmethod
    async def generate(
        self,
        messages: list[dict[str, Any]],
        *,
        profile: ModelProfile,
        sampling: dict[str, Any] | None = None,
        effort: str | None = None,
        on_transport: Callable[[str], None] | None = None,
        early_stop_predicate: Callable[[str], bool] | None = None,
    ) -> ModelTurnResult:
        pass

    async def close(self) -> None:
        return None


def serialize_openai_messages(
    messages: list[dict[str, Any]],
    *,
    image_format: str = "png",
) -> list[dict[str, Any]]:
    mime = "image/jpeg" if image_format.lower() in ("jpg", "jpeg") else "image/png"
    wire: list[dict[str, Any]] = []
    for msg in messages:
        role = msg["role"]
        content = msg["content"]
        entry: dict[str, Any] = {"role": role}
        if isinstance(content, str):
            entry["content"] = content
        elif isinstance(content, list):
            blocks: list[dict[str, Any]] = []
            for block in content:
                btype = block.get("type")
                if btype == "text":
                    blocks.append({"type": "text", "text": block["text"]})
                elif btype == "image":
                    frame = block["frame"]
                    b64 = encode_frame_base64(frame, image_format=image_format)
                    blocks.append(
                        {"type": "image_url", "image_url": {"url": f"data:{mime};base64,{b64}"}}
                    )
                elif btype == "image_url":
                    blocks.append(block)
            entry["content"] = blocks
        else:
            entry["content"] = str(content)
        if "reasoning_content" in msg and msg["reasoning_content"]:
            entry["reasoning_content"] = msg["reasoning_content"]
        wire.append(entry)
    return wire


class OpenAIChatTransport(ModelTransport):
    def __init__(
        self,
        *,
        base_url: str,
        model: str,
        api_key: str | None = None,
        api_key_env: str | None = None,
        stream: bool = True,
        timeout_s: float = 300.0,
        extra_headers: dict[str, str] | None = None,
        trust_env: bool = True,
    ) -> None:
        self._base_url = base_url.rstrip("/")
        if not self._base_url.endswith("/chat/completions"):
            if not self._base_url.endswith("/v1"):
                self._endpoint = self._base_url + "/v1/chat/completions"
            else:
                self._endpoint = self._base_url + "/chat/completions"
        else:
            self._endpoint = self._base_url
        self._model = model
        resolved_key = api_key
        if resolved_key is None and api_key_env:
            resolved_key = os.environ.get(api_key_env, "")
        self._api_key = (resolved_key or "").strip()
        self._stream = stream
        self._timeout_s = timeout_s
        self._extra_headers = dict(extra_headers or {})
        host = (urllib.parse.urlparse(self._endpoint).hostname or "").lower()
        self._trust_env = False if host in ("127.0.0.1", "localhost", "::1") else trust_env
        self._httpx_client: Any = None

    @property
    def model_name(self) -> str:
        return self._model

    def _headers(self) -> dict[str, str]:
        headers = {
            "Content-Type": "application/json",
            **self._extra_headers,
        }
        if self._api_key:
            headers["Authorization"] = f"Bearer {self._api_key}"
        if self._stream:
            headers["Accept"] = "text/event-stream"
        return headers

    def _build_payload(
        self,
        messages: list[dict[str, Any]],
        *,
        profile: ModelProfile,
        sampling: dict[str, Any] | None,
        effort: str | None,
    ) -> dict[str, Any]:
        merged_sampling = {**profile.default_sampling, **(sampling or {})}
        payload: dict[str, Any] = {
            "model": self._model,
            "messages": serialize_openai_messages(messages, image_format=profile.image_format),
            "stream": self._stream,
            **merged_sampling,
            **copy.deepcopy(profile.extra_body),
        }
        if self._stream:
            payload.setdefault("stream_options", {"include_usage": True})
        return apply_effort_to_payload(payload, profile=profile, effort=effort)

    async def generate(
        self,
        messages: list[dict[str, Any]],
        *,
        profile: ModelProfile,
        sampling: dict[str, Any] | None = None,
        effort: str | None = None,
        on_transport: Callable[[str], None] | None = None,
        early_stop_predicate: Callable[[str], bool] | None = None,
    ) -> ModelTurnResult:
        payload = self._build_payload(messages, profile=profile, sampling=sampling, effort=effort)
        t0 = time.monotonic()

        try:
            import httpx
        except ImportError:
            if on_transport is not None:
                on_transport("uploaded")
            try:
                return await asyncio.to_thread(self._generate_urllib, payload, t0)
            finally:
                if on_transport is not None:
                    on_transport("released")

        if self._httpx_client is None:
            read_t = min(self._timeout_s, 90.0) if self._stream else self._timeout_s
            self._httpx_client = httpx.AsyncClient(
                timeout=httpx.Timeout(
                    self._timeout_s,
                    connect=min(self._timeout_s, 15.0),
                    read=read_t,
                ),
                trust_env=self._trust_env,
            )

        max_attempts = 4
        for attempt in range(max_attempts):
            try:
                if not self._stream:
                    if on_transport is not None:
                        on_transport("uploaded")
                    try:
                        resp = await self._httpx_client.post(
                            self._endpoint, headers=self._headers(), json=payload
                        )
                        if resp.status_code in (429, 500, 502, 503, 504) and attempt < max_attempts - 1:
                            await asyncio.sleep(0.8 * (2**attempt))
                            continue
                        if resp.status_code != 200:
                            raise RuntimeError(f"Model HTTP {resp.status_code}: {resp.text[:400]}")
                        return self._parse_non_stream_response(resp.json(), time.monotonic() - t0)
                    finally:
                        if on_transport is not None:
                            on_transport("released")

                return await self._generate_httpx_stream(
                    payload,
                    t0,
                    on_transport=on_transport,
                    early_stop_predicate=early_stop_predicate,
                )
            except asyncio.CancelledError:
                raise
            except httpx.TransportError:
                if attempt >= max_attempts - 1:
                    raise
                await asyncio.sleep(0.8 * (2**attempt))
            except RuntimeError as exc:
                msg = str(exc)
                if attempt < max_attempts - 1 and any(
                    f"Model HTTP {code}" in msg for code in (429, 500, 502, 503, 504)
                ):
                    await asyncio.sleep(0.8 * (2**attempt))
                    continue
                raise
        raise RuntimeError("Exhausted model HTTP retries")

    async def _generate_httpx_stream(
        self,
        payload: dict[str, Any],
        t0: float,
        *,
        on_transport: Callable[[str], None] | None = None,
        early_stop_predicate: Callable[[str], bool] | None = None,
    ) -> ModelTurnResult:
        content_parts: list[str] = []
        reasoning_parts: list[str] = []
        finish_reason: str | None = None
        prompt_tokens = 0
        cached_tokens: int | None = None
        completion_tokens = 0
        reasoning_tokens = 0
        ttft_s: float | None = None
        early_stopped = False

        request = self._httpx_client.build_request(
            "POST", self._endpoint, headers=self._headers(), json=payload
        )
        uploaded_fired = False
        if on_transport is not None:

            async def _trace(name: str, info: Any) -> None:
                nonlocal uploaded_fired
                if not uploaded_fired and name.endswith(".send_request_body.complete"):
                    uploaded_fired = True
                    on_transport("uploaded")

            request.extensions["trace"] = _trace

        try:
            resp = await self._httpx_client.send(request, stream=True)
        except BaseException:
            if on_transport is not None:
                on_transport("released")
            raise

        try:
            if on_transport is not None and not uploaded_fired:
                uploaded_fired = True
                on_transport("uploaded")

            if resp.status_code != 200:
                body = (await resp.aread()).decode("utf-8", errors="replace")
                raise RuntimeError(f"Model HTTP {resp.status_code}: {body[:400]}")

            data_lines: list[str] = []
            async for raw in resp.aiter_lines():
                if raw.startswith("data:"):
                    data_lines.append(raw[5:].lstrip(" "))
                    continue
                if raw != "" or not data_lines:
                    continue
                event = "\n".join(data_lines)
                data_lines.clear()
                if event == "[DONE]":
                    break
                obj = json.loads(event)
                if "error" in obj:
                    raise RuntimeError(f"Model SSE error: {obj['error']}")
                usage = obj.get("usage")
                if isinstance(usage, dict):
                    prompt_tokens = int(usage.get("prompt_tokens") or prompt_tokens)
                    reported_cached = _extract_cached_tokens(usage)
                    if reported_cached is not None:
                        cached_tokens = (
                            reported_cached
                            if cached_tokens is None
                            else max(cached_tokens, reported_cached)
                        )
                    completion_tokens = int(usage.get("completion_tokens") or completion_tokens)
                    details = usage.get("completion_tokens_details") or {}
                    reasoning_tokens = int(details.get("reasoning_tokens") or reasoning_tokens)
                should_break = False
                for choice in obj.get("choices") or []:
                    if choice.get("index", 0) != 0:
                        continue
                    delta = choice.get("delta") or {}
                    r_chunk = delta.get("reasoning_content") or delta.get("reasoning")
                    if r_chunk:
                        if ttft_s is None:
                            ttft_s = max(0.0, time.monotonic() - t0)
                        reasoning_parts.append(str(r_chunk))
                    if delta.get("content"):
                        if ttft_s is None:
                            ttft_s = max(0.0, time.monotonic() - t0)
                        chunk = str(delta["content"])
                        content_parts.append(chunk)
                        if (
                            early_stop_predicate is not None
                            and ("`" in chunk or "\n" in chunk)
                            and early_stop_predicate("".join(content_parts))
                        ):
                            early_stopped = True
                            finish_reason = str(choice.get("finish_reason") or "early_action_stop")
                            should_break = True
                            break
                    if choice.get("finish_reason"):
                        finish_reason = str(choice["finish_reason"])
                if should_break:
                    break
        finally:
            if on_transport is not None:
                on_transport("released")
            closing = asyncio.create_task(resp.aclose())
            try:
                await asyncio.wait_for(asyncio.shield(closing), timeout=2.0)
            except asyncio.TimeoutError:
                pass
            except asyncio.CancelledError:
                try:
                    await asyncio.wait_for(closing, timeout=1.0)
                except (asyncio.TimeoutError, Exception):
                    pass
                raise

        return ModelTurnResult(
            text="".join(content_parts),
            reasoning_text="".join(reasoning_parts),
            prompt_tokens=prompt_tokens,
            cached_tokens=cached_tokens,
            completion_tokens=completion_tokens,
            reasoning_tokens=reasoning_tokens,
            wall_time_s=time.monotonic() - t0,
            ttft_s=ttft_s,
            finish_reason=finish_reason,
            early_stopped=early_stopped,
        )

    def _generate_urllib(self, payload: dict[str, Any], t0: float) -> ModelTurnResult:
        non_stream = dict(payload)
        non_stream["stream"] = False
        non_stream.pop("stream_options", None)
        headers = {k: v for k, v in self._headers().items() if k.lower() != "accept"}
        req = urllib.request.Request(
            self._endpoint,
            data=json.dumps(non_stream).encode("utf-8"),
            headers=headers,
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=self._timeout_s) as resp:
                data = json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            body = exc.read().decode("utf-8", errors="replace")
            raise RuntimeError(f"Model HTTP {exc.code}: {body[:400]}") from exc
        return self._parse_non_stream_response(data, time.monotonic() - t0)

    @staticmethod
    def _parse_non_stream_response(data: dict[str, Any], wall_s: float) -> ModelTurnResult:
        choice = (data.get("choices") or [{}])[0]
        message = choice.get("message") or {}
        usage = data.get("usage") or {}
        details = usage.get("completion_tokens_details") or {}
        return ModelTurnResult(
            text=str(message.get("content") or ""),
            reasoning_text=str(message.get("reasoning_content") or message.get("reasoning") or ""),
            prompt_tokens=int(usage.get("prompt_tokens") or 0),
            cached_tokens=_extract_cached_tokens(usage),
            completion_tokens=int(usage.get("completion_tokens") or 0),
            reasoning_tokens=int(details.get("reasoning_tokens") or 0),
            wall_time_s=wall_s,
            ttft_s=None,
            finish_reason=choice.get("finish_reason"),
        )

    async def close(self) -> None:
        if self._httpx_client is not None:
            await self._httpx_client.aclose()
            self._httpx_client = None


class MockPolicyTransport(ModelTransport):
    def __init__(
        self,
        responder: Callable[[list[dict[str, Any]], int], ModelTurnResult | str] | None = None,
        *,
        name: str = "mock-policy",
        simulated_delay_s: float = 0.0,
        completion_tokens: int = 128,
    ) -> None:
        self._responder = responder
        self._name = name
        self._delay_s = simulated_delay_s
        self._completion_tokens = completion_tokens
        self._turn = 0

    @property
    def model_name(self) -> str:
        return self._name

    async def generate(
        self,
        messages: list[dict[str, Any]],
        *,
        profile: ModelProfile,
        sampling: dict[str, Any] | None = None,
        effort: str | None = None,
        on_transport: Callable[[str], None] | None = None,
        early_stop_predicate: Callable[[str], bool] | None = None,
    ) -> ModelTurnResult:
        t0 = time.monotonic()
        if on_transport is not None:
            on_transport("uploaded")
        try:
            if self._delay_s > 0:
                await asyncio.sleep(self._delay_s)
            idx = self._turn
            self._turn += 1
            if self._responder is not None:
                out = self._responder(messages, idx)
                if isinstance(out, ModelTurnResult):
                    return out
                text = str(out)
            else:
                zero = _infer_zero_action(messages)
                text = f"<think>Holding steady for smoke test.</think>\n```json\n{json.dumps(zero)}\n```"

            early_stopped = False
            finish_reason = "stop"
            if early_stop_predicate is not None:
                acc = ""
                for line in text.splitlines(keepends=True):
                    acc += line
                    if ("`" in line or "\n" in line) and early_stop_predicate(acc):
                        text = acc
                        early_stopped = True
                        finish_reason = "early_action_stop"
                        break
            return ModelTurnResult(
                text=text,
                completion_tokens=self._completion_tokens,
                wall_time_s=max(time.monotonic() - t0, self._delay_s),
                finish_reason=finish_reason,
                early_stopped=early_stopped,
            )
        finally:
            if on_transport is not None:
                on_transport("released")


def _infer_zero_action(messages: list[dict[str, Any]]) -> dict[str, dict[str, float]]:
    for msg in reversed(messages):
        if msg.get("role") == "user":
            txt = _extract_text(msg.get("content"))
            first = txt.splitlines()[0] if txt else ""
            try:
                state = json.loads(first)
                if isinstance(state, dict):
                    return {
                        part: {q: 0.0 for q in vals}
                        for part, vals in state.items()
                        if isinstance(vals, dict)
                    }
            except json.JSONDecodeError:
                pass
    return {"arm": {"x": 0.0, "y": 0.0, "z": 0.0, "roll": 0.0, "pitch": 0.0, "yaw": 0.0}, "gripper": {"width": 0.0}}


def load_model_registry_yaml(path: str | Path) -> dict[str, Any]:
    raw = Path(path).read_text(encoding="utf-8")
    try:
        import yaml

        data = yaml.safe_load(raw)
        if not isinstance(data, dict):
            raise ValueError(f"Model registry {path} must be a mapping")
        return data
    except ImportError:
        return json.loads(raw)
