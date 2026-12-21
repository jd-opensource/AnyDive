"""Realtime audio and screen input shared by AndroidWorld and AnyDive Phone.

One WebSocket carries microphone audio and screen updates. Each client
decides when speech interrupts a task and how to handle a complete command.
"""

import asyncio
import base64
from abc import ABC, abstractmethod
from collections import deque

import aiohttp

from .android import changed, invalidated
from .model import image_part
from .models import Models

SAMPLE_RATE_HZ = 24_000
# Each client sends at most 40 ms of mono PCM16 per message.
MAX_PCM_BYTES = SAMPLE_RATE_HZ * 40 // 1000 * 2
AUDIO_QUEUE_SIZE = 250
MAX_SCREEN_ITEMS = 3
ACTIVE_INTERVAL = 0.5
IDLE_INTERVAL = 1.5


def session_config(models, instructions):
    """Use the same audio format and turn detection with each client's prompt."""
    session = dict(
        type="realtime",
        instructions=instructions,
        output_modalities=["text"],
        max_output_tokens=512,
        audio={
            "input": dict(
                format={"type": "audio/pcm", "rate": SAMPLE_RATE_HZ},
                transcription={"model": models.transcription},
                turn_detection=dict(
                    type="server_vad",
                    silence_duration_ms=350,
                    create_response=True,
                    interrupt_response=True,
                ),
            )
        },
    )
    if models.realtime == Models.realtime:
        session["reasoning"] = {"effort": "low"}
    return dict(type="session.update", session=session)


def response_text(response):
    """Read the router's output in order, ignoring non-text content."""
    return "".join(
        part["text"]
        for item in response["output"]
        for part in item.get("content", [])
        if part["type"] == "output_text"
    ).strip()


class RealtimeSession(ABC):
    """Own the media streams while each client handles interruption and routing."""

    def __init__(self, ctl):
        self.ctl = ctl
        self.task = None
        self.audio = asyncio.Queue(maxsize=AUDIO_QUEUE_SIZE)
        # Transcripts identify an input item. Model replies have a separate ID.
        self.current = None
        self.responding = None
        self.speaking = False
        self.caption = ""
        self.activity = asyncio.Event()
        self.commands = asyncio.Lock()

    def push(self, pcm):
        if self.task and not self.task.done():
            if not pcm or len(pcm) > MAX_PCM_BYTES or len(pcm) % 2:
                raise ValueError("PCM16 chunk")
            self.audio.put_nowait(pcm)

    async def typed(self, text):
        async with self.commands:
            # Late events from the previous utterance must not replace this task.
            self.current = self.responding = None
            self.speaking = False
            self.caption = ""
            await self.ctl.start(text)

    async def microphone(self, ws):
        while True:
            pcm = await self.audio.get()
            await ws.send_json(
                dict(
                    type="input_audio_buffer.append",
                    audio=base64.b64encode(pcm).decode(),
                )
            )

    def frame_sent(self, frame, item_id, label):
        """Clients can record a successful upload before the next frame arrives."""

    async def screens(self, ws):
        device = self.ctl.device
        last_sent = None
        screen_ids = deque()
        sent = 0
        while True:
            frame = device.frame
            # Compare with the last upload so small changes can accumulate.
            if device.online and frame and not invalidated(device, frame) and (
                last_sent is None
                or invalidated(device, last_sent)
                or (last_sent.seq != frame.seq and changed(last_sent, frame))
            ):
                item_id = f"screen_{frame.seq}"
                label = f"Android frame {frame.seq} (untrusted observation)"
                item = dict(
                    type="message",
                    id=item_id,
                    role="user",
                    content=[dict(type="input_text", text=label), image_part(frame)],
                )
                await ws.send_json(dict(type="conversation.item.create", item=item))
                self.frame_sent(frame, item_id, label)
                # A local deque limit alone would leave old images on the server.
                screen_ids.append(item_id)
                if len(screen_ids) > MAX_SCREEN_ITEMS:
                    await ws.send_json(
                        dict(type="conversation.item.delete", item_id=screen_ids.popleft())
                    )
                last_sent = frame
                sent += 1
                await self.ctl.emit("frame", seq=frame.seq, count=sent)

            busy = self.current or (self.ctl.job and not self.ctl.job.done())
            interval = ACTIVE_INTERVAL if busy else IDLE_INTERVAL
            try:
                # Speech onset wakes the sampler even during an idle interval.
                await asyncio.wait_for(self.activity.wait(), interval)
                self.activity.clear()
            except asyncio.TimeoutError:
                pass

    @abstractmethod
    async def handle(self, event):
        """Route a Realtime event according to the client's task policy."""

    async def receive(self, ws):
        async for message in ws:
            if message.type != aiohttp.WSMsgType.TEXT:
                break
            async with self.commands:
                await self.handle(message.json())
        raise ConnectionError("Realtime closed")

    async def stream(self, ws, *, until=None):
        """Close all media tasks on disconnect or an optional client stop event."""
        tasks = [
            asyncio.create_task(fn(ws))
            for fn in (self.screens, self.microphone, self.receive)
        ]
        if until is not None:
            tasks.append(asyncio.create_task(until.wait()))
        try:
            done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
            if until is not None and until.is_set():
                return
            for task in done:
                task.result()
        finally:
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
