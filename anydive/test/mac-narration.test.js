const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const {
  decodeWave,
  speechRate,
  chunks,
  synthesize,
  parseVoices,
  narrationLanguage,
  selectVoice,
  listVoices,
} = require("../app/mac-narration");
const { Narrator } = require("../app/narrator");

function wave() {
  const data = Buffer.alloc(44 + 4800);
  data.write("RIFF");
  data.writeUInt32LE(data.length - 8, 4);
  data.write("WAVEfmt ", 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(24000, 24);
  data.writeUInt32LE(48000, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write("data", 36);
  data.writeUInt32LE(4800, 40);
  data.writeInt16LE(16384, 44);
  data.writeInt16LE(-16384, 46);
  return data;
}
const installedVoices = [
  "Samantha          en_US    # Hello! My name is Samantha.",
  "Eddy (Chinese (China mainland)) zh_CN # 你好！",
  "Tingting          zh_CN    # 你好！我叫婷婷。",
  "Tingting (Enhanced) zh_CN   # 你好！",
  "Meijia            zh_TW    # 你好！",
  "Sinji             zh_HK    # 你好！",
].join("\n");
function fixture(voices = installedVoices) {
  const calls = [];
  const spawn = (file, args) => {
    const child = new EventEmitter();
    const call = { file, args, output: args[args.indexOf("-o") + 1], child };
    calls.push(call);
    child.stdin = new EventEmitter();
    child.kill = () => {
      call.killed = true;
      queueMicrotask(() => child.emit("close", 1));
    };
    if (args[1] === "?") {
      child.stdout = new EventEmitter();
      child.stdout.setEncoding = () => {};
      queueMicrotask(() => {
        child.stdout.emit("data", voices);
        child.emit("close", call.killed ? 1 : 0);
      });
      return child;
    }
    child.stdin.end = (text) => {
      call.text = text;
      fs.writeFileSync(call.output, wave(), { mode: 0o600 });
      queueMicrotask(() => child.emit("close", 0));
    };
    return child;
  };
  return { calls, spawn };
}

test("Mac system synthesis produces private PCM audio at the selected rate without putting words in argv", async () => {
  const f = fixture();
  const text = "你好 ' \" & [[slnc 3000]] test";
  const audio = await synthesize(
    text,
    1.5,
    new AbortController().signal,
    f.spawn,
    { name: "Tingting (Enhanced)", locale: "zh-CN" },
  );
  assert.equal(audio.sampleRate, 24000);
  assert.equal(audio.samples[0], 0.5);
  assert.equal(audio.samples[1], -0.5);
  assert.equal(f.calls[0].file, "/usr/bin/say");
  assert.equal(f.calls[0].args.at(-1), "263");
  assert.deepEqual(f.calls[0].args.slice(0, 2), ["-v", "Tingting (Enhanced)"]);
  assert(!f.calls[0].args.join(" ").includes("你好"));
  assert(!f.calls[0].text.includes("[["));
  assert.equal(fs.existsSync(f.calls[0].output), false);
});

test("invalid system audio and invalid speed preferences cannot reach playback", () => {
  assert.throws(() => decodeWave(Buffer.alloc(44)), /Invalid/);
  const invalid = wave();
  invalid.writeUInt32LE(900000, 40);
  assert.throws(() => decodeWave(invalid), /Invalid/);
  assert.equal(speechRate(undefined), 1.25);
  assert.equal(speechRate(NaN), 1.25);
  assert.equal(speechRate(99), 2);
  assert.equal(speechRate(-1), 0.75);
});

test("speaking during system narration aborts playback and all prefetched sentences", async () => {
  const f = fixture();
  let played;
  const started = new Promise((resolve) => {
    played = resolve;
  });
  let count = 0;
  const narrator = new Narrator(
    f.spawn,
    "darwin",
    (audio, signal) =>
      new Promise((resolve, reject) => {
        count++;
        played();
        signal.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        });
      }),
  );
  const reading = narrator.say("第一段。".repeat(60), 1.25);
  await started;
  assert.equal(narrator.speaking, true);
  assert.equal(narrator.blocksMicrophone, false);
  narrator.stop();
  await reading;
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(count, 1);
  assert.equal(narrator.speaking, false);
  assert(
    f.calls
      .filter((call) => call.args.includes("-o"))
      .every((call) => !fs.existsSync(call.output)),
  );
});

test("voice discovery parses names with spaces and language labels without reading sample text", async () => {
  const f = fixture();
  const voices = await listVoices(new AbortController().signal, f.spawn);
  assert.equal(voices.length, 6);
  assert.deepEqual(voices[1], {
    name: "Eddy (Chinese (China mainland))",
    locale: "zh-CN",
  });
  assert.deepEqual(voices[3], { name: "Tingting (Enhanced)", locale: "zh-CN" });
  assert.deepEqual(f.calls[0].args, ["-v", "?"]);
  assert.equal(f.calls[0].text, undefined);
});

test("Chinese narration chooses an installed Mandarin voice even when macOS defaults to English", () => {
  const voices = parseVoices(installedVoices);
  assert.equal(
    narrationLanguage("这位作者的论文可以按 Year 筛选，你想选哪种？", "en-US"),
    "zh-CN",
  );
  assert.equal(selectVoice(voices, "zh-CN").name, "Tingting (Enhanced)");
  assert.equal(selectVoice(voices, "zh-TW").name, "Meijia");
  assert.equal(selectVoice(voices, "zh-HK").name, "Sinji");
  assert.equal(narrationLanguage("你想用哪種方式？", "zh-TW"), "zh-TW");
  assert.equal(narrationLanguage("你想用哪种方式？", "zh-Hans"), "zh-CN");
  assert.equal(narrationLanguage("你想用哪種方式？", "zh-Hant"), "zh-TW");
  assert.equal(narrationLanguage("你想用哪種方式？", "zh-Hant-HK"), "zh-HK");
  assert.equal(narrationLanguage("你想點樣做？", "yue"), "zh-HK");
  assert.equal(narrationLanguage("你好。", "zh"), "zh-CN");
  assert.equal(narrationLanguage("What next?", "yue"), "en-US");
  assert.equal(narrationLanguage("What next?", ""), "en-US");
  assert.equal(narrationLanguage("What next?", "en"), "en-US");
  assert.equal(selectVoice(voices, "zh-Hans").name, "Tingting (Enhanced)");
  assert.equal(selectVoice(voices, "zh-Hant").name, "Meijia");
  assert.equal(selectVoice(voices, "yue").name, "Sinji");
  assert.equal(
    narrationLanguage("Which papers should I open?", "zh-CN"),
    "en-US",
  );
  assert.equal(narrationLanguage("論文を開きますか？", "zh-CN"), "ja-JP");
  assert.equal(narrationLanguage("논문을 열까요？", "zh-CN"), "ko-KR");
  assert.equal(selectVoice(voices, "en-US").name, "Samantha");
  assert.equal(
    selectVoice(
      voices.filter((v) => ["en-US", "zh-HK"].includes(v.locale)),
      "zh-CN",
    ),
    undefined,
  );
});

test("long mixed replies keep one Chinese voice across chunks and refresh voice discovery", async () => {
  const f = fixture();
  const reports = [];
  const narrator = new Narrator(f.spawn, "darwin", async () => {});
  await narrator.say("你想用哪种方式？" + "English title. ".repeat(30), 1.25, {
    language: "en-US",
    onVoice: (value) => reports.push(value),
  });
  const synthesized = f.calls.filter((call) => call.args.includes("-o"));
  assert(synthesized.length > 1);
  assert(synthesized.every((call) => call.args[1] === "Tingting (Enhanced)"));
  assert.deepEqual(reports, [{ locale: "zh-CN", supported: true }]);
  await narrator.say("What next?", 1.25, { language: "zh-CN" });
  assert.equal(f.calls.filter((call) => call.args[1] === "?").length, 1);
  assert.equal(f.calls.at(-1).args[1], "Samantha");
  narrator.voicesAt = 0;
  await narrator.say("现在继续。", 1.25);
  assert.equal(f.calls.filter((call) => call.args[1] === "?").length, 2);
});

test("missing Chinese voice never falls back to English and can be retried after installing it", async () => {
  const f = fixture("Samantha en_US # Hello.");
  const narrator = new Narrator(f.spawn, "darwin", assert.fail);
  const reports = [];
  await assert.rejects(
    narrator.say("你好。", 1.25, { onVoice: (value) => reports.push(value) }),
    {
      code: "SPEECH_VOICE_MISSING",
      locale: "zh-CN",
    },
  );
  assert.deepEqual(reports, [{ locale: "zh-CN", supported: false }]);
  assert.equal(narrator.speaking, false);
  assert.equal(f.calls.length, 1);
  narrator.spawn = fixture().spawn;
  let played = false;
  narrator.playback = async () => {
    played = true;
  };
  await narrator.say("你好。", 1.25);
  assert(played);
});

test("interrupting while voices are being discovered cannot start stale playback", async () => {
  const f = fixture();
  const narrator = new Narrator(f.spawn, "darwin", assert.fail);
  const reading = narrator.say("请选 A 或 B。", 1.25);
  narrator.stop();
  await reading;
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].killed, true);
  assert.equal(narrator.speaking, false);
});

test("system narration starts with a short opening chunk and bounds later chunks", () => {
  const text =
    "邵文琪目前的任教城市是上海。" +
    "这段说明会分成多段朗读，后面还有补充内容。".repeat(15) +
    "最后一句。";
  const parts = chunks(text);
  assert(parts.length > 2);
  assert(parts[0].length <= 100);
  assert(parts.every((part) => part.length > 0 && part.length <= 180));
  assert.equal(parts.join(""), text);
  const long = "长".repeat(250) + "。尾巴。";
  const split = chunks(long);
  assert.equal(split[0].length, 100);
  assert(split.every((part) => part.length <= 180));
  assert.equal(split.join(""), long);
});

test("voice discovery stays cached and survives a transient refresh failure", async () => {
  const f = fixture();
  const narrator = new Narrator(f.spawn, "darwin", async () => {});
  await narrator.say("你好。", 1.25);
  assert.equal(f.calls.filter((call) => call.args[1] === "?").length, 1);
  narrator.voicesAt = Date.now() - 5 * 60 * 1000;
  await narrator.say("现在继续。", 1.25);
  assert.equal(f.calls.filter((call) => call.args[1] === "?").length, 1);
  narrator.voicesAt = Date.now() - 11 * 60 * 1000;
  const inner = narrator.spawn;
  narrator.spawn = (file, args) => {
    if (args[1] !== "?") return inner(file, args);
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stdout.setEncoding = () => {};
    child.kill = () => {};
    queueMicrotask(() => child.emit("error", Error("discovery failed")));
    return child;
  };
  await narrator.say("还能继续吗？", 1.25);
  assert.equal(narrator.voices.length, 6);
  assert(narrator.voicesAt > Date.now() - 5000);
});

test("a failed system synthesis is retried once", async () => {
  const f = fixture();
  let failures = 1;
  const narrator = new Narrator(
    (file, args) => {
      if (args.includes("-o") && failures > 0) {
        failures--;
        const child = new EventEmitter();
        child.stdin = new EventEmitter();
        child.stdin.end = () => queueMicrotask(() => child.emit("close", 1));
        child.kill = () => {};
        return child;
      }
      return f.spawn(file, args);
    },
    "darwin",
    async () => {},
  );
  await narrator.say("你好。", 1.25);
  assert.equal(failures, 0);
  assert.equal(f.calls.filter((call) => call.args.includes("-o")).length, 1);
});
