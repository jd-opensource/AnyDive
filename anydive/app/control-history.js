const fs = require("node:fs");
const { redact } = require("./freefall/redact");
const { traceEntry } = require("./windows/trace");
const limit = 50;
function clean(value, key) {
  return redact(value ?? "", key)
    .replace(/data:[^\s"'<>]+/gi, "[data]")
    .replace(/https?:\/\/[^\s"'<>]+/gi, "[url]")
    .replace(
      /((?:password|passwd|api[_ -]?key|secret|token|密码|密钥|验证码)\s*(?:is|是|为|[:=：])?\s*)[^\s,;，。]+/gi,
      "$1[redacted]",
    )
    .slice(0, 2000);
}
function commands(value, key) {
  // Rejected batches can contain inline commands or literal backslash-newlines.
  // Never try to infer a safe trailing command from malformed text.
  return clean(value, key).replace(
    /(\\[rn]|\b)(type|paste)\b[^\r\n]*/gi,
    "$1$2 [redacted]",
  );
}
class ControlHistory {
  constructor(file, storage, enabled = true, { beta = false } = {}) {
    this.beta = beta;
    this.file = file;
    this.storage = storage;
    this.enabled = enabled;
    this.rows = [];
    this.durable = false;
    this.version = 0;
    this.ready = this.load();
  }
  async load() {
    const prior = this.rows;
    try {
      if (!(await this.storage.isAsyncEncryptionAvailable())) return;
      if (fs.existsSync(this.file) && prior === this.rows) {
        const { result } = await this.storage.decryptStringAsync(
          fs.readFileSync(this.file),
        );
        if (prior === this.rows) {
          const stored = JSON.parse(result);
          if (!Array.isArray(stored)) return;
          for (const row of stored) {
            if (row.state === "running") row.state = "interrupted";
            for (const event of row.events ?? []) {
              event.commands = commands(event.commands);
              event.discarded = commands(event.discarded);
            }
          }
          this.rows = [...this.rows, ...stored].slice(0, limit);
        }
      }
      this.durable = true;
      if (prior.length) this.changed();
    } catch {}
  }
  snapshot() {
    return { enabled: this.enabled, durable: this.durable, rows: this.rows };
  }
  changed() {
    if (!this.durable || this.timer) return;
    this.timer = setTimeout(() => this.flush(), 400);
    this.timer.unref?.();
  }
  async flush() {
    clearTimeout(this.timer);
    this.timer = null;
    if (!this.durable || !this.rows.length) return;
    try {
      // Measure each row only once. Beta has two events per frame and
      // additional geometry. Favor the current task over older sessions.
      const max = (this.beta ? 8 : 2) * 1024 * 1024;
      let used = 2;
      for (let i = 0; i < this.rows.length; i++) {
        used += Buffer.byteLength(JSON.stringify(this.rows[i])) + (i ? 1 : 0);
        if (i && used > max) {
          this.rows.length = i;
          break;
        }
      }
      const version = ++this.version;
      const blob = await this.storage.encryptStringAsync(
        JSON.stringify(this.rows),
      );
      if (version !== this.version) return;
      fs.writeFileSync(this.file + ".tmp", blob, { mode: 0o600 });
      fs.renameSync(this.file + ".tmp", this.file);
    } catch {
      this.durable = false;
    }
  }
  clear() {
    this.version++;
    clearTimeout(this.timer);
    this.timer = null;
    for (const name of [this.file, this.file + ".tmp"])
      if (fs.existsSync(name)) fs.unlinkSync(name);
    this.rows = [];
    this.current = null;
  }
  start(input, model, source = "text", key = "", voiceModel = "") {
    if (!this.enabled) return;
    this.finish("interrupted");
    const row = {
      time: Date.now(),
      source,
      model: clean(model, key),
      voiceModel: clean(voiceModel, key),
      input: clean(input, key),
      state: "running",
      events: [],
    };
    this.current = row;
    this.rows.unshift(row);
    this.rows.length = Math.min(this.rows.length, limit);
    this.changed();
    return row;
  }
  voice(row, text, metrics, key = "") {
    if (!row || !metrics) return;
    row.input = clean(text, key);
    row.voice = {
      segments: metrics.segments,
      reconnects: metrics.reconnects,
      retries: metrics.retries || [],
      total: Math.round(metrics.totalMs),
      caption: Math.round(metrics.firstCaptionMs),
    };
    this.changed();
  }
  event(row, raw, key = "") {
    if (!row || !this.enabled || !this.rows.includes(row)) return;
    const item = traceEntry(raw, key);
    const e = {
      ...item,
      time: Date.now(),
      commands: commands(item.commands, key),
      discarded: commands(item.discarded, key),
      detail: clean(item.detail, key),
      answer: clean(item.answer, key),
      tokens: Number(raw.tokens) || 0,
      estimated: !!raw.estimated,
    };
    if (raw.diagnostics) {
      // Development only. Retain the bounded text checkpoint and geometry,
      // never images, provider payloads or unmasked type/paste commands.
      const snapshot = JSON.stringify(raw.diagnostics, (field, value) =>
        typeof value !== "string"
          ? value
          : field === "commands" || field === "error"
            ? commands(value, key)
            : clean(value, key),
      );
      if (Buffer.byteLength(snapshot) <= 65536)
        e.diagnostics = JSON.parse(snapshot);
      else e.diagnostics = { truncated: true };
    }
    // Replace in-flight entries only within the same task and frame.
    const last = row.events.at(-1);
    if (last?.state === "running" && last.frame === e.frame) row.events.pop();
    row.events.push(e);
    if (row.events.length > (this.beta ? 512 : 80)) {
      // Preserve the first request and its outcome for first-frame diagnosis.
      if (this.beta) {
        row.events.splice(2, 1);
        row.preservedStart = true;
      } else row.events.shift();
      row.truncated = true;
    }
    this.changed();
  }
  pointer(effect, dip, target, actual) {
    if (!this.enabled || !["move", "click", "scroll"].includes(effect)) return;
    const event = this.current?.events.findLast((e) => e.state === "request");
    if (!event?.diagnostics) return;
    const points = (event.diagnostics.pointer ??= []);
    const pair = (p) => [p.x, p.y];
    points.push({
      ms: Date.now() - event.time,
      effect,
      dip: pair(dip),
      physical: pair(target),
      actual: pair(actual),
    });
    if (points.length > 96) points.shift();
    this.changed();
  }
  finish(state, result = "", row = this.current, key = "") {
    if (!row || row !== this.current) return;
    row.state = state;
    row.result = clean(result, key);
    row.elapsed = Date.now() - row.time;
    this.current = null;
    this.changed();
  }
}
module.exports = { ControlHistory, clean };
