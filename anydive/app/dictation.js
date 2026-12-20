const WebSocket = require("ws");
const {
  speechSession,
  transcribeItem,
  speechError,
} = require("./speech-models");
function transcriptOf(r) {
  const msg = Array.isArray(r.output)
    ? r.output.filter((o) => o?.type !== "reasoning")
    : [];
  const part = msg?.[0]?.content?.[0];
  let transcript = "";
  if (
    r.status === "completed" &&
    msg?.length === 1 &&
    msg[0]?.type === "message" &&
    msg[0].role === "assistant" &&
    msg[0].content?.length === 1 &&
    ["text", "output_text"].includes(part?.type) &&
    typeof part.text === "string"
  ) {
    transcript =
      /^<transcript>([^<>]*)<\/transcript>$/u
        .exec(part.text.trim())?.[1]
        ?.trim() || "";
  }
  return transcript;
}
class Dictation {
  constructor(key, vad, callbacks, Socket = WebSocket) {
    this.key = key;
    this.session = speechSession(callbacks.model);
    this.tr = callbacks.translate || ((text) => text);
    this.vad = vad;
    this.cb = callbacks;
    this.Socket = Socket;
    this.serial = Promise.resolve();
    this.depth = 0;
    this.retry = this.sequence = 0;
    this.generation = 0;
    this.reset();
    this.connect();
  }
  reset() {
    clearTimeout(this.mergeTimer);
    for (const part of this.parts || []) clearTimeout(part.timer);
    this.parts = [];
    this.roll = [];
    this.on = this.quiet = this.frames = 0;
    this.active = false;
    this.group = null;
  }
  get committed() {
    return this.parts.some((p) => p.ended && !p.done);
  }
  disconnect() {
    clearTimeout(this.retryTimer);
    clearTimeout(this.drainTimer);
    this.seen = new Set();
    this.blocked = null;
    for (const p of this.parts) {
      clearTimeout(p.timer);
      if (!p.done)
        Object.assign(p, {
          sent: 0,
          submitted: false,
          item: null,
          response: null,
          draft: "",
        });
    }
    clearTimeout(this.connectTimer);
    const socket = this.socket;
    this.socket = null;
    this.ready = false;
    if (socket?.readyState < 2) socket.terminate();
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.disconnect();
    this.reset();
    return this.serial.then(() => this.vad.close()).catch(() => {});
  }
  invalidate(clearCaption = true) {
    this.generation++;
    const dirty = this.parts.length > 0;
    if (this.active || this.on) this.suppress = true;
    this.reset();
    if (clearCaption) this.cb.clear?.();
    if (dirty && !this.closed) this.connect();
  }
  connect() {
    if (this.closed) return;
    this.disconnect();
    let ws;
    try {
      ws = this.socket = new this.Socket(this.session.url, {
        headers: { Authorization: "Bearer " + this.key },
        handshakeTimeout: 6000,
        followRedirects: false,
        perMessageDeflate: false,
        maxPayload: 1024 * 1024,
      });
    } catch {
      return this.lost();
    }
    const current = () => !this.closed && this.socket === ws;
    const lost = () => {
      if (current()) this.lost();
    };
    this.connectTimer = setTimeout(lost, 9000);
    ws.on("open", () => {
      if (current()) this.write(this.session.update);
    });
    ws.on("message", (bytes) => {
      if (!current()) return;
      let event;
      try {
        event = JSON.parse(bytes.toString());
      } catch {
        return lost();
      }
      if (!event || typeof event.type !== "string") return lost();
      this.receive(event);
    });
    ws.on("error", lost);
    ws.on("close", lost);
  }
  lost() {
    this.disconnect();
    if (this.group) this.group.reconnects++;
    if (++this.retry > 3 || this.parts.some((p) => p.attempts > 3))
      return this.fail(
        this.tr(
          "Could not connect to OpenAI voice. Check your connection and API key.",
        ),
      );
    this.cb.status?.(this.tr("Reconnecting voice…"));
    this.retryTimer = setTimeout(() => this.connect(), 350 * this.retry);
  }
  fail(message) {
    if (this.closed) return;
    this.close();
    this.cb.error(message);
  }
  write(event) {
    try {
      if (this.socket?.readyState !== 1) throw Error();
      this.socket.send(JSON.stringify(event));
      return true;
    } catch {
      this.lost();
      return false;
    }
  }
  pump() {
    if (!this.ready || this.closed) return;
    for (const p of this.parts) {
      if (p.done || p.submitted) continue;
      const limit = p.ended
        ? p.pcm.length
        : Math.max(Math.min(45, p.pcm.length), p.pcm.length - 12);
      while (p.sent < limit) {
        if (this.socket?.bufferedAmount > 240000) {
          clearTimeout(this.drainTimer);
          this.drainTimer = setTimeout(() => this.pump(), 30);
          if (performance.now() - (this.blocked ??= performance.now()) > 7000)
            this.lost();
          return;
        }
        this.blocked = null;
        if (
          !this.write({
            type: "input_audio_buffer.append",
            audio: p.pcm[p.sent].toString("base64"),
          })
        )
          return;
        p.sent++;
      }
      if (p.ended) {
        p.submitted = true;
        p.attempts++;
        if (!this.write({ type: "input_audio_buffer.commit" })) return;
        p.timer = setTimeout(() => this.lost(), 15000);
      }
    }
  }
  receive(e) {
    if (this.closed) return;
    const prefix = "conversation.item.input_audio_transcription.";
    if (e.type === "error" || e.type === prefix + "failed")
      return this.fail(
        this.tr(
          speechError(e.error) ||
            "OpenAI voice failed. Check your API key, quota and model access.",
        ),
      );
    if (e.type === "session.updated") {
      clearTimeout(this.connectTimer);
      if (this.retry) this.cb.status?.(this.tr("Listening…"));
      this.ready = true;
      this.retry = 0;
      return this.pump();
    }
    const id = e.item_id;
    if (e.type === "input_audio_buffer.committed") {
      if (typeof id !== "string" || !id || this.seen.has(id)) return;
      const p = this.parts.find((x) => x.submitted && !x.item && !x.done);
      if (!p) return;
      p.item = id;
      this.seen.add(id);
      if (this.seen.size > 2048)
        this.seen.delete(this.seen.values().next().value);
      if (this.session.conversation) this.write(transcribeItem(id));
      return;
    }
    if (!this.session.conversation) {
      const p = this.parts.find((x) => x.item && x.item === id && !x.done);
      if (e.type === prefix + "delta" && typeof e.delta === "string") {
        const part =
          p || (!this.seen.has(id) && this.active && this.parts.at(-1));
        if (part && (p || !part.ended)) this.partial(part, e.delta);
      }
      if (p && e.type === prefix + "completed")
        this.complete(
          p,
          typeof e.transcript === "string" ? e.transcript.trim() : "",
        );
      return;
    }
    if (e.type === "response.output_text.delta") {
      const part = this.parts.find(
        (x) => x.response && x.response === e.response_id && !x.done,
      );
      if (part && typeof e.delta === "string") this.partial(part, e.delta);
      return;
    }
    const r = e.response;
    const p = this.parts.find(
      (x) => x.item && x.item === r?.metadata?.utterance && !x.done,
    );
    if (!p || typeof r.id !== "string" || !r.id) return;
    if (e.type === "response.created" && !p.response) p.response = r.id;
    if (e.type !== "response.done" || p.response !== r.id) return;
    if (r.status !== "completed")
      return this.fail(
        this.tr(
          speechError(r.status_details?.error) ||
            "No clear speech response. Please try again.",
        ),
      );
    this.complete(p, transcriptOf(r));
    if (this.ready)
      this.write({ type: "conversation.item.delete", item_id: p.item });
  }
  partial(p, delta) {
    p.draft = (p.draft + delta).slice(0, 8000);
    if (this.session.conversation && !p.draft.startsWith("<transcript>"))
      return;
    p.caption = this.session.conversation
      ? p.draft.slice(12).split("<")[0]
      : p.draft;
    this.show();
  }
  show() {
    const text = this.parts
      .map((p) => p.caption)
      .filter(Boolean)
      .join(" ")
      .trim();
    if (!text) return;
    this.group.firstCaption ??= performance.now();
    this.cb.caption(text.slice(-1200));
  }
  complete(p, text) {
    clearTimeout(p.timer);
    p.pcm = [];
    p.done = true;
    p.caption = text;
    this.group.final = performance.now();
    if (!text || text.length > 8000) this.group.unclear = true;
    if (this.active || this.parts.some((x) => !x.done)) return this.show();
    this.flush();
  }
  flush() {
    if (this.active || !this.parts.length || this.parts.some((p) => !p.done))
      return;
    const g = this.group;
    const text = this.parts
      .map((p) => p.caption)
      .join(" ")
      .trim();
    const control =
      /^(停|暂停|停一下|等一下|先别动|取消|取消任务|停止|停止任务|stop|cancel|cancel task|pause|wait|hold on)[.。!！?？]*$/i;
    const stop = this.parts.find((p) => control.test(p.caption));
    const wait = stop
      ? 0
      : (this.cb.mergeMs ?? 230) - (performance.now() - g.end);
    if (
      wait > 0 ||
      (!stop &&
        this.on === 1 &&
        this.cb.mergeMs !== 0 &&
        performance.now() - g.end < 1000)
    ) {
      this.show();
      clearTimeout(this.mergeTimer);
      this.mergeTimer = setTimeout(
        () => this.flush(),
        Math.max(35, Math.ceil(wait)),
      );
      return;
    }
    const metrics = {
      start: g.start,
      end: g.end,
      segments: this.parts.length,
      reconnects: g.reconnects,
      speechMs: g.end - g.start,
      endpointMs: g.endpointMs,
      onsetMs: g.onsetMs,
      firstCaptionMs: (g.firstCaption ?? g.final) - g.start,
      finalMs: Math.max(0, g.final - g.end),
      mergeMs: Math.max(0, performance.now() - g.final),
      totalMs: performance.now() - g.start,
    };
    const { roll, on, quiet } = this;
    this.reset();
    Object.assign(this, { roll, on, quiet });
    if (stop) this.cb.final(stop.caption, metrics);
    else if (!text || g.unclear)
      (this.cb.status || this.cb.caption)(
        this.tr("No clear transcript. Please repeat."),
      );
    else this.cb.final(text, metrics);
  }
  audio(data) {
    if (this.closed) return;
    if (data?.byteLength !== 960 || this.depth >= 25)
      return this.fail(
        this.tr("Audio processing fell behind. Microphone stopped."),
      );
    const chunk = Buffer.from(data);
    const generation = this.generation;
    this.depth++;
    this.serial = this.serial
      .then(async () => {
        if (this.closed || generation !== this.generation) return;
        const p = await this.vad.score(chunk);
        if (this.closed || generation !== this.generation) return;
        this.process(chunk, p);
      })
      .catch(() => this.fail(this.tr("Local speech detection failed.")))
      .finally(() => {
        this.depth--;
      });
  }
  process(chunk, p) {
    if (this.closed) return;
    const previousQuiet = this.quiet;
    if (p !== undefined) {
      this.on = p >= 0.6 ? this.on + 1 : 0;
      this.quiet = p < 0.35 ? this.quiet + 1 : 0;
      if (this.on === 1) this.candidate = performance.now();
      this.cb.level?.(p);
    }
    if (this.suppress) {
      if (this.quiet >= 13) {
        this.suppress = false;
        this.reset();
      }
      return;
    }
    if (!this.active) {
      this.roll.push(chunk);
      if (this.roll.length > 15) this.roll.shift();
      if (this.on < 2) return;
      clearTimeout(this.mergeTimer);
      const now = performance.now();
      const first = !this.group;
      this.group ??= {
        start: now,
        reconnects: 0,
        onsetMs: Math.max(0, now - (this.candidate ?? now)),
      };
      this.active = true;
      this.cb.begin({ first, time: now });
      if (this.closed || !this.active) return;
      this.frames = 0;
      this.newPart(this.roll);
      this.roll = [];
    } else this.parts.at(-1).pcm.push(chunk);
    const part = this.parts.at(-1);
    this.frames++;
    if (
      this.parts.length > 128 ||
      this.parts.reduce((n, x) => n + x.pcm.length, 0) > 6000
    )
      return this.fail(
        this.tr("Audio processing fell behind. Microphone stopped."),
      );
    const threshold = this.frames < 25 ? 13 : this.frames < 180 ? 9 : 15;
    if (this.quiet >= threshold) {
      part.ended = true;
      this.active = false;
      this.group.end = performance.now();
      this.group.endpointMs = this.quiet * 32;
    } else if (
      !this.quiet &&
      (this.session.conversation
        ? (part.pcm.length >= 65 && previousQuiet >= 2) ||
          part.pcm.length >= 150
        : part.pcm.length >= 900)
    ) {
      const tail = part.pcm.splice(
        -Math.min(12, previousQuiet >= 2 ? previousQuiet + 4 : 12),
      );
      part.ended = true;
      this.newPart(tail);
    }
    this.pump();
  }
  newPart(pcm) {
    this.parts.push({
      id: ++this.sequence,
      pcm,
      sent: 0,
      attempts: 0,
      caption: "",
      draft: "",
    });
  }
}
module.exports = { Dictation };
