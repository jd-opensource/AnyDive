from __future__ import annotations

import asyncio
import base64
from typing import TYPE_CHECKING, Any

import aiohttp
from aiohttp import web

if TYPE_CHECKING:
    from benchmarks.live.server import LiveConsoleServer


def build_realtime_session_update(
    *,
    transcription_model: str = "gpt-4o-mini-transcribe",
    silence_ms: int = 450,
) -> dict[str, Any]:
    return {
        "type": "session.update",
        "session": {
            "type": "realtime",
            "audio": {
                "input": {
                    "format": {"type": "audio/pcm", "rate": 24000},
                    "transcription": {"model": transcription_model},
                    "turn_detection": {
                        "type": "server_vad",
                        "silence_duration_ms": int(silence_ms),
                        "create_response": False,
                        "interrupt_response": False,
                    },
                }
            },
        },
    }


def _realtime_ws_url(base_url: str) -> str:
    clean = base_url.rstrip("/")
    if clean.startswith("https://"):
        ws_base = "wss://" + clean[len("https://") :]
    elif clean.startswith("http://"):
        ws_base = "ws://" + clean[len("http://") :]
    else:
        raise ValueError(f"Unsupported base_url scheme for Realtime voice: {base_url!r}")
    return f"{ws_base}/realtime"


class RealtimeVoiceSession:
    def __init__(
        self,
        console: LiveConsoleServer,
        browser_ws: web.WebSocketResponse,
        *,
        base_url: str,
        api_key: str,
        voice_model: str = "gpt-4o-realtime-preview",
        transcription_model: str = "gpt-4o-mini-transcribe",
        silence_ms: int = 450,
        session_timeout_s: float = 1800.0,
    ) -> None:
        self.console = console
        self.browser = browser_ws
        self.base_url = base_url
        self.api_key = api_key
        self.voice_model = voice_model
        self.transcription_model = transcription_model
        self.silence_ms = silence_ms
        self.session_timeout_s = session_timeout_s

        self.revision: int | None = None
        self.segments: dict[str, str | None] = {}

    async def _emit(self, text: str, *, transcript: bool = False, error: bool = False) -> None:
        if not self.browser.closed:
            payload: dict[str, Any] = {"text": text}
            if transcript:
                payload["transcript"] = True
            if error:
                payload["error"] = True
            await self.browser.send_json(payload)

    async def _pump_microphone(self, upstream: aiohttp.ClientWebSocketResponse) -> None:
        async for msg in self.browser:
            if msg.type != aiohttp.WSMsgType.BINARY:
                break
            pcm = msg.data
            if not pcm or len(pcm) > 3840 or (len(pcm) % 2) != 0:
                raise ValueError("Invalid 16-bit PCM audio frame")
            await upstream.send_json(
                {
                    "type": "input_audio_buffer.append",
                    "audio": base64.b64encode(pcm).decode("ascii"),
                }
            )

    async def _handle_upstream_event(self, event: dict[str, Any]) -> None:
        kind = event.get("type", "")
        if kind == "error":
            code = (event.get("error") or {}).get("code", "unknown")
            raise RuntimeError(f"Realtime transcription error ({code})")

        item = str(event.get("item_id") or "")
        if kind == "input_audio_buffer.speech_started":
            await self.console.on_speech_started()
            if self.revision != self.console.rev:
                self.segments.clear()
            self.revision = self.console.rev
            if item:
                self.segments[item] = None
            await self._emit("Listening…")
            return

        if not item or item not in self.segments or self.revision != self.console.rev:
            return

        if kind == "input_audio_buffer.speech_stopped":
            await self._emit("Transcribing…")
            return

        if kind == "conversation.item.input_audio_transcription.failed":
            self.segments.pop(item, None)
            if any(val is None for val in self.segments.values()):
                return
            parts = [val.strip() for val in self.segments.values() if val and val.strip()]
            self.segments.clear()
            if parts:
                utterance = " ".join(parts)
                self.revision = await self.console.instruct(utterance, source="voice")
                await self._emit(utterance, transcript=True)
            else:
                self.revision = await self.console.on_speech_aborted()
                await self._emit("Transcription failed. Continuing the current task.")
            return

        if kind != "conversation.item.input_audio_transcription.completed":
            return

        self.segments[item] = str(event.get("transcript") or "")
        if any(val is None for val in self.segments.values()):
            return

        parts = [val.strip() for val in self.segments.values() if val and val.strip()]
        self.segments.clear()
        if not parts:
            self.revision = await self.console.on_speech_aborted()
            await self._emit("No speech detected. Still listening…")
            return

        utterance = " ".join(parts)
        self.revision = await self.console.instruct(utterance, source="voice")
        await self._emit(utterance, transcript=True)

    async def _pump_upstream(self, upstream: aiohttp.ClientWebSocketResponse) -> None:
        async for msg in upstream:
            if msg.type != aiohttp.WSMsgType.TEXT:
                break
            await self._handle_upstream_event(msg.json())
        raise ConnectionError("Realtime voice stream closed")

    async def run(self) -> None:
        reason = "Voice disconnected. Restart voice input."
        headers = {"Authorization": f"Bearer {self.api_key}"} if self.api_key else {}
        try:
            async with aiohttp.ClientSession(trust_env=True, headers=headers) as http:
                async with asyncio.timeout(self.session_timeout_s):
                    async with http.ws_connect(
                        _realtime_ws_url(self.base_url),
                        params={"model": self.voice_model},
                        heartbeat=20.0,
                        timeout=aiohttp.ClientWSTimeout(ws_close=2.0),
                    ) as upstream:
                        await upstream.send_json(
                            build_realtime_session_update(
                                transcription_model=self.transcription_model,
                                silence_ms=self.silence_ms,
                            )
                        )
                        async with asyncio.timeout(10.0):
                            while True:
                                ev = await upstream.receive_json()
                                if ev.get("type") == "session.updated":
                                    break
                                await self._handle_upstream_event(ev)

                        if not self.browser.closed:
                            await self.browser.send_json(
                                {"ready": True, "text": "Listening. Speak when ready."}
                            )

                        tasks = [
                            asyncio.create_task(self._pump_microphone(upstream)),
                            asyncio.create_task(self._pump_upstream(upstream)),
                        ]
                        try:
                            done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
                            for t in done:
                                t.result()
                        finally:
                            for t in tasks:
                                t.cancel()
                            await asyncio.gather(*tasks, return_exceptions=True)
        except asyncio.TimeoutError:
            reason = "Voice session expired. Restart voice input."
        except aiohttp.WSServerHandshakeError as exc:
            reason = f"Realtime connection failed: HTTP {exc.status}"
        except asyncio.CancelledError:
            return
        except Exception:
            reason = "Voice connection closed. Restart voice input."

        await self._emit(reason, error=True)
