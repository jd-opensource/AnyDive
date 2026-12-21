const test = require("node:test");
const assert = require("node:assert/strict");
const { NativeDictation } = require("../app/native-dictation");
const {
  MacSpeech,
  speechLocale,
  macSpeechInfo,
  appleSpeechReadiness,
  macDictationSettingsUrls,
  macSpeechRomanize,
  recognitionError,
} = require("../app/mac-speech");

function fixture(t, mergeMs = 0) {
  const captions = [],
    finals = [],
    errors = [],
    begins = [],
    sent = [];
  let probability = 0,
    disposed = 0;
  const speech = {
    begin: (id) => sent.push(["begin", id]),
    audio: (id, data) => sent.push(["audio", id, data]),
    end: (id) => sent.push(["end", id]),
    cancel: () => sent.push(["cancel"]),
    close: () => sent.push(["close"]),
  };
  const vad = { score: async () => probability, close: () => disposed++ };
  const adapter = new NativeDictation(speech, vad, {
    caption: (text) => captions.push(text),
    final: (text, metrics) => finals.push({ text, metrics }),
    begin: (value) => begins.push(value),
    error: (error) => errors.push(error),
    mergeMs,
  });
  t.after(() => adapter.close());
  return {
    adapter,
    speech,
    vad,
    captions,
    finals,
    errors,
    begins,
    sent,
    disposed: () => disposed,
    emit: (type, text, id = adapter.parts.at(-1)?.id) =>
      speech.onEvent({ type, text, id }),
    async feed(n, p) {
      probability = p;
      for (let i = 0; i < n; i++) {
        adapter.audio(Buffer.alloc(960));
        await adapter.serial;
      }
    },
  };
}

test("native partial captions replace revisions; only the final sentence submits once", async (t) => {
  const f = fixture(t);
  await f.feed(4, 0.9);
  f.emit("partial", "打开百");
  f.emit("partial", "打开百度");
  f.emit("partial", "打开白度");
  assert.deepEqual(f.captions, ["打开百", "打开百度", "打开白度"]);
  assert.equal(f.finals.length, 0);
  await f.feed(18, 0);
  assert.equal(f.adapter.committed, true);
  const id = f.adapter.parts[0].id;
  f.emit("final", "打开百度。", id);
  f.emit("final", "打开百度。", id);
  assert.equal(f.finals.length, 1);
  assert.equal(f.finals[0].text, "打开百度。");
  assert.equal(f.finals[0].metrics.source, "macos");
  assert.ok(Number.isFinite(f.finals[0].metrics.endpointMs));
  assert.deepEqual(f.errors, []);
  await f.feed(3, 0.9);
  assert.equal(f.begins.length, 2);
});

test("snapshot phases distinguish continued speech, final wait and answer settling without transcript", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = fixture(t);
  f.adapter.cb.settleMs = () => 1200;
  await f.feed(4, 0.9);
  f.emit("partial", "private spoken words");
  const recording = f.adapter.snapshot();
  assert.equal(recording.speechPhase, "recording");
  assert.equal(recording.hasCaption, true);
  await f.feed(18, 0);
  assert.equal(f.adapter.snapshot().speechPhase, "awaiting-final");
  assert.equal(f.adapter.snapshot().quietMs, 576);
  assert.equal(f.adapter.snapshot().audioFrames, 22);
  f.emit("final", "private final words");
  assert.equal(f.adapter.snapshot().speechPhase, "settling");
  t.mock.timers.tick(1300);
  assert.equal(f.finals.length, 0);
  await f.feed(22, 0);
  t.mock.timers.tick(1300);
  assert.equal(f.finals.length, 1);
  assert.equal(f.adapter.snapshot().speechPhase, "idle");
  assert.doesNotMatch(JSON.stringify(recording), /private/);
});

test("a resumed utterance waits for both final segments and serializes Apple requests", async (t) => {
  const f = fixture(t);
  await f.feed(4, 0.9);
  const first = f.adapter.parts[0].id;
  await f.feed(18, 0);
  await f.feed(4, 0.9);
  const second = f.adapter.parts[1].id;
  assert.equal(f.sent.filter(([type]) => type === "begin").length, 1);
  f.emit("final", "打开浏览器", first);
  assert.equal(f.finals.length, 0);
  assert.equal(f.sent.filter(([type]) => type === "begin").length, 2);
  f.emit("partial", "搜索天气", second);
  assert.equal(f.captions.at(-1), "打开浏览器 搜索天气");
  await f.feed(18, 0);
  f.emit("final", "搜索明天天气", second);
  assert.equal(f.finals[0].text, "打开浏览器 搜索明天天气");
  assert.equal(f.finals[0].metrics.segments, 2);
  assert.deepEqual(
    f.begins.map((b) => b.first),
    [true, false],
  );
});

test("a spoken answer A followed by no B stays one answer across ASR endpoints", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = fixture(t);
  f.adapter.cb.settleMs = () => 1200;
  await f.feed(4, 0.9);
  f.emit("partial", "A");
  await f.feed(18, 0);
  f.emit("final", "选 A");
  assert.equal(f.adapter.pending, true);
  t.mock.timers.tick(500);
  assert.equal(f.finals.length, 0);
  await f.feed(4, 0.9);
  f.emit("partial", "不，改成");
  assert.equal(f.captions.at(-1), "选 A 不，改成");
  await f.feed(40, 0);
  f.emit("final", "不，改成 B");
  assert.deepEqual(
    f.finals.map((v) => v.text),
    ["选 A 不，改成 B"],
  );
  assert.equal(f.finals[0].metrics.segments, 2);
  assert.equal(f.adapter.pending, false);
});

test("an early recognizer final cannot answer a question while the user is still speaking", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = fixture(t);
  f.adapter.cb.settleMs = () => 1200;
  await f.feed(4, 0.9);
  f.emit("final", "A");
  t.mock.timers.tick(1300);
  assert.equal(f.finals.length, 0);
  await f.feed(40, 0);
  t.mock.timers.tick(1300);
  assert.deepEqual(
    f.finals.map((v) => v.text),
    ["A"],
  );
});

test("cancel discards stale finals and unfinished speech until a silence boundary", async (t) => {
  const f = fixture(t);
  await f.feed(3, 0.9);
  const old = f.adapter.parts[0].id;
  f.adapter.invalidate();
  f.emit("final", "不能执行", old);
  await f.feed(30, 0.9);
  assert.equal(f.adapter.parts.length, 0);
  await f.feed(18, 0);
  await f.feed(3, 0.9);
  assert.ok(f.adapter.parts[0].id > old);
  await f.feed(18, 0);
  f.emit("final", "新指令");
  assert.deepEqual(
    f.finals.map((x) => x.text),
    ["新指令"],
  );
});

test("closing during VAD inference does not send late PCM and releases VAD once", async (t) => {
  const f = fixture(t);
  let resolve;
  f.vad.score = () =>
    new Promise((done) => {
      resolve = done;
    });
  f.adapter.audio(Buffer.alloc(960));
  await Promise.resolve();
  const closing = f.adapter.close();
  resolve(0.99);
  await closing;
  f.adapter.close();
  assert.equal(f.disposed(), 1);
  assert.deepEqual(f.sent, [["close"]]);
});

test("a native final timeout stops listening without submitting provisional text", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = fixture(t);
  await f.feed(3, 0.9);
  f.emit("partial", "尚未确认");
  await f.feed(18, 0);
  t.mock.timers.tick(8001);
  assert.equal(f.finals.length, 0);
  assert.match(f.errors[0], /timed out/);
  assert.equal(f.adapter.closed, true);
});

test("invalid or backlogged audio fails closed", async (t) => {
  const f = fixture(t);
  f.adapter.audio(Buffer.alloc(20));
  assert.match(f.errors[0], /fell behind/);
  const g = fixture(t);
  for (let i = 0; i < 26; i++) g.adapter.audio(Buffer.alloc(960));
  assert.match(g.errors[0], /fell behind/);
  await g.adapter.serial;
  assert.equal(g.sent.filter(([type]) => type === "audio").length, 0);
});

test("native bridge keeps audio on device by default and maps Chinese locales", async (t) => {
  let opened,
    closed = 0;
  const events = [
    { type: "ready", onDevice: true },
    { type: "partial", id: 1, text: "中文" },
  ];
  const native = {
    open: (...args) => {
      opened = args;
    },
    close: () => closed++,
    read: (_, out) => {
      const e = events.shift();
      return e ? out.write(JSON.stringify(e)) : 0;
    },
  };
  const speech = new MacSpeech("zh-Hans", false, (s) => s, native);
  t.after(() => speech.close());
  const received = [];
  speech.onEvent = (e) => received.push(e);
  speech.drain();
  assert.equal((await speech.ready).onDevice, true);
  assert.equal(opened[1], "zh-CN");
  assert.equal(opened[2], true);
  assert.equal(received[0].text, "中文");
  speech.close();
  speech.close();
  assert.equal(closed, 1);
  assert.equal(speechLocale("zh-Hant"), "zh-TW");
  assert.equal(speechLocale("auto"), "");
});

test("native bridge bounds recognition hints and romanizes short Chinese names locally", async (t) => {
  const events = [{ type: "ready", onDevice: true }];
  let sent, romanized;
  const native = {
    open() {},
    close() {},
    read(_, out) {
      const event = events.shift();
      return event ? out.write(JSON.stringify(event)) : 0;
    },
    context(_, json) {
      sent = JSON.parse(json);
      return sent.length;
    },
    romanize(text, out) {
      romanized = text;
      return out.write(JSON.stringify(["shao", "wen", "qi"]));
    },
  };
  const speech = new MacSpeech("zh-Hans", false, (s) => s, native);
  speech.drain();
  await speech.ready;
  const count = speech.setContext([
    "邵文琪",
    "shaowenqi",
    "bad\nterm",
    "x",
    ...Array.from({ length: 120 }, (_, i) => `Term ${i}`),
  ]);
  assert.equal(count, 96);
  assert.equal(sent.length, 96);
  assert.equal(sent[0], "邵文琪");
  assert.equal(sent[1], "shaowenqi");
  assert.ok(!sent.includes("bad\nterm"));
  assert.ok(!sent.includes("x"));
  assert.deepEqual(macSpeechRomanize("邵文琪", native), ["shao", "wen", "qi"]);
  assert.equal(romanized, "邵文琪");
  speech.close();
  assert.equal(speech.setContext(["closed"]), 0);
});

test("native consent failure rejects startup without leaving a poller running", async () => {
  const speech = new MacSpeech("en", true, (s) => s, {
    open(_, locale, localOnly) {
      assert.equal(localOnly, false);
    },
    read: (_, out) =>
      out.write(JSON.stringify({ type: "error", code: "permission" })),
    close() {},
  });
  const rejected = assert.rejects(speech.ready, /Allow Speech Recognition/);
  speech.drain();
  await rejected;
  assert.equal(speech.closed, true);
});

test("online fallback accepts a ready event without on-device support", async (t) => {
  let opened;
  const events = [
    {
      type: "ready",
      locale: "zh-CN",
      onDevice: false,
      supportsOnDevice: false,
    },
  ];
  const speech = new MacSpeech("zh-CN", true, (s) => s, {
    open(...args) {
      opened = args;
    },
    close() {},
    read(_, out) {
      const event = events.shift();
      return event ? out.write(JSON.stringify(event)) : 0;
    },
  });
  t.after(() => speech.close());
  speech.drain();
  const ready = await speech.ready;
  assert.equal(opened[2], false);
  assert.equal(ready.onDevice, false);
  assert.equal(ready.supportsOnDevice, false);
});

test("cancel while waiting for native permission settles startup immediately", async () => {
  let closes = 0;
  const speech = new MacSpeech("zh", false, (s) => s, {
    open() {},
    close() {
      closes++;
    },
    read() {
      return 0;
    },
    cancel: assert.fail,
  });
  const rejected = assert.rejects(speech.ready, /Cancelled/);
  speech.cancel();
  await rejected;
  assert.equal(closes, 1);
  assert.equal(speech.closed, true);
});

test("a separate stop segment overrides earlier unsubmitted speech", async (t) => {
  const f = fixture(t);
  await f.feed(4, 0.9);
  const first = f.adapter.parts[0].id;
  await f.feed(18, 0);
  await f.feed(4, 0.9);
  const second = f.adapter.parts[1].id;
  f.emit("final", "打开浏览器", first);
  await f.feed(18, 0);
  f.emit("final", "取消。", second);
  assert.deepEqual(
    f.finals.map((x) => x.text),
    ["取消。"],
  );
});

test("PCM racing an early native final is retried on the next recognition part", async (t) => {
  const f = fixture(t, 1000);
  await f.feed(4, 0.9);
  const first = f.adapter.parts[0].id;
  const accepted = f.speech.audio;
  f.speech.audio = () => false;
  await f.feed(2, 0.9);
  const pending = f.adapter.parts[0].pcm.slice();
  assert.equal(pending.length, 2);
  f.emit("final", "打开浏览器", first);
  assert.equal(f.adapter.closed, undefined);
  assert.equal(f.finals.length, 0);
  f.speech.audio = accepted;
  await f.feed(1, 0.9);
  const sent = f.sent.filter(([type, id]) => type === "audio" && id !== first);
  assert.equal(sent.length, 3);
  assert.equal(sent[0][2], pending[0]);
  assert.equal(sent[1][2], pending[1]);
  assert.deepEqual(f.errors, []);
});

test("Apple errors report the native cause and useful recovery steps in Chinese", () => {
  const tr = (s) => require("../app/i18n").translate("zh-Hans", s);
  for (const [domain, code, expected] of [
    ["kLSRErrorDomain", 102, /本地识别.*在线识别/],
    ["kLSRErrorDomain", 201, /听写.*在线识别/],
    ["kAFAssistantErrorDomain", 1700, /语音识别/],
    ["kAFAssistantErrorDomain", 1101, /断开/],
    ["kAFAssistantErrorDomain", 1107, /断开/],
    ["kAFAssistantErrorDomain", 1100, /上一段/],
  ]) {
    const message = recognitionError(
      {
        code: "recognition",
        locale: "zh-CN",
        details: [
          { domain: "wrapper", code: 1 },
          { domain, code },
        ],
      },
      tr,
    );
    assert.match(message, expected);
    assert.ok(message.includes(domain + " " + code));
    assert.ok(message.includes("zh-CN"));
  }
});

test("speech capability lookup maps the language without opening a recognition session", () => {
  const info = macSpeechInfo("zh", {
    info(locale, buffer) {
      assert.equal(locale, "zh-CN");
      return buffer.write(
        JSON.stringify({
          supported: true,
          onDeviceSupported: false,
          languages: ["zh-CN"],
        }),
      );
    },
  });
  assert.equal(info.onDeviceSupported, false);
  assert.deepEqual(info.languages, ["zh-CN"]);
});

test("speech readiness distinguishes local-only and allowed online fallback", () => {
  const native = (value) => ({
    info(_, buffer) {
      return buffer.write(JSON.stringify(value));
    },
  });
  const localUnavailable = native({
    supported: true,
    onDeviceSupported: false,
    available: true,
    locale: "zh-CN",
  });
  assert.match(
    appleSpeechReadiness("zh-CN", false, localUnavailable).error,
    /On-device recognition/,
  );
  const online = appleSpeechReadiness("zh-CN", true, localUnavailable);
  assert.equal(online.error, "");
  assert.equal(online.info.locale, "zh-CN");
  assert.match(
    appleSpeechReadiness(
      "xx",
      false,
      native({
        supported: false,
        onDeviceSupported: false,
        available: false,
        locale: "xx",
      }),
    ).error,
    /does not support/,
  );
  assert.match(
    appleSpeechReadiness(
      "zh-CN",
      true,
      native({
        supported: true,
        onDeviceSupported: false,
        available: false,
        locale: "zh-CN",
      }),
    ).error,
    /unavailable/,
  );
});

test("macOS Dictation settings link prefers the modern Keyboard pane and keeps a legacy fallback", () => {
  assert.match(
    macDictationSettingsUrls[0],
    /^x-apple\.systempreferences:com\.apple\.Keyboard-Settings\.extension/,
  );
  assert.match(
    macDictationSettingsUrls[1],
    /^x-apple\.systempreferences:com\.apple\.preference\.keyboard/,
  );
});
