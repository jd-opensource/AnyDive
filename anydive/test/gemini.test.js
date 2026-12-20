const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { setImmediate: flush } = require("node:timers/promises");
const { Gemini } = require("../app/gemini");
const {
  defaults,
  saveConfig,
  credentials,
  readKey,
} = require("../app/providers");

const image = "data:image/jpeg;base64,";
const blue = image + "Ymx1ZQ==",
  red = image + "cmVk";
const label = [{ action: "label", x: 500, y: 500, text: "Red" }];
const call = { id: "one", name: "desktop", args: { steps: label } };
class Socket extends EventEmitter {
  readyState = 0;
  sent = [];
  constructor(url, options) {
    super();
    this.url = url;
    this.headers = options.headers;
  }
  open() {
    this.readyState = 1;
    this.emit("open");
  }
  send(json) {
    assert.equal(this.readyState, 1);
    this.sent.push(JSON.parse(json));
  }
  message(event) {
    this.emit("message", Buffer.from(JSON.stringify(event)));
  }
  close() {
    this.readyState = 3;
    this.emit("close", 1000);
  }
}
function setup(t, provider = "gemini", options = {}) {
  const actions = [],
    answers = [],
    errors = [],
    status = [];
  let cancelled = 0;
  const bot = new Gemini(
    provider === "gemini" ? "google-test" : "sk-or-test",
    {
      provider,
      model: defaults[provider],
      preferences: "test preferences",
      frame: async () => blue,
      arm() {},
      cancel() {
        cancelled++;
      },
      status: (s) => status.push(s),
      done: (s) => answers.push(s),
      error: (s) => errors.push(s),
      act: async (steps) => {
        actions.push(steps);
        return "Executed";
      },
      ...options,
    },
    Socket,
  );
  t.after(() => bot.close());
  return { bot, actions, answers, errors, status, cancelled: () => cancelled };
}
async function start(bot) {
  const ready = bot.voiceReady();
  const ws = bot.ws;
  ws.open();
  if (!bot.direct) ws.message({ type: "session.created" });
  assert.equal(ws.sent.length, 1);
  ws.message(bot.direct ? { setupComplete: {} } : { type: "session.updated" });
  await ready;
  return ws;
}
test("Google setup blocks media until handshake and typed input starts no background capture", async (t) => {
  const { bot, answers } = setup(t);
  const asking = bot.ask("What color?");
  const ws = bot.ws;
  ws.open();
  bot.audio(Buffer.alloc(640));
  await flush();
  assert.equal(ws.sent.length, 1);
  assert.equal(ws.headers, undefined);
  assert.equal(new URL(ws.url).hostname, "generativelanguage.googleapis.com");
  const config = ws.sent[0].setup;
  assert.equal(config.model, "models/gemini-4-live");
  assert.equal(
    config.tools[0].functionDeclarations[0].behavior,
    "NON_BLOCKING",
  );
  assert.match(config.systemInstruction.parts[0].text, /test preferences/);
  assert.deepEqual(config.contextWindowCompression, { slidingWindow: {} });
  ws.message({ setupComplete: {} });
  await asking;
  assert.deepEqual(ws.sent[1].clientContent.turns[0].parts, [
    { inlineData: { mimeType: "image/jpeg", data: "Ymx1ZQ==" } },
    { text: "What color?" },
  ]);
  assert(!bot.screen.timer);
  ws.message({
    serverContent: {
      outputTranscription: { text: "Blue." },
      turnComplete: true,
    },
  });
  assert.deepEqual(answers, ["Blue."]);
});
test("Gemini pairs controls with the typed turn and final tool image", async (t) => {
  const frames = [blue, red],
    observed = [];
  const { bot, actions, errors } = setup(t, "gemini", {
    frame: async () => frames.shift(),
    observe: async (frame) => {
      observed.push(frame);
      return frame === blue ? "blue controls" : "red controls";
    },
  });
  const ws = await start(bot);
  await bot.ask("show me");
  assert.deepEqual(ws.sent.at(-1).clientContent.turns[0].parts, [
    { inlineData: { mimeType: "image/jpeg", data: "Ymx1ZQ==" } },
    { text: "blue controls\nshow me" },
  ]);
  const second = [{ ...label[0], x: 250, text: "Blue" }];
  ws.message({
    toolCall: {
      functionCalls: [call, { ...call, id: "two", args: { steps: second } }],
    },
  });
  await flush();
  assert.deepEqual(observed, [blue, red]);
  assert.deepEqual(actions, [label, second]);
  const results = ws.sent.at(-1).toolResponse.functionResponses;
  assert.deepEqual(
    results.map((r) => r.response.output),
    ["Executed", "Executed\nred controls"],
  );
  assert.equal(results.at(-1).parts[0].inlineData.data, "cmVk");
  assert.deepEqual(errors, []);
});

test("Gemini audio keeps its initial control lookup local and skips idle video", async (t) => {
  const observed = [];
  const { bot, actions } = setup(t, "gemini", {
    observe: async (frame, share = true) => {
      observed.push([frame, share]);
      return share ? "updated controls" : "private controls";
    },
  });
  const ws = await start(bot);
  bot.audio(Buffer.alloc(640));
  await flush();
  assert.deepEqual(observed, []);
  ws.message({ voiceActivity: { type: "ACTIVITY_END" } });
  ws.message({ toolCall: { functionCalls: [call] } });
  await flush();
  assert.deepEqual(observed, [
    [blue, false],
    [blue, true],
  ]);
  assert.deepEqual(actions, [label]);
  assert(!JSON.stringify(ws.sent).includes("private controls"));
  assert.equal(
    ws.sent.at(-1).toolResponse.functionResponses[0].response.output,
    "Executed\nupdated controls",
  );
});

test("stale Gemini calls cannot act or finish a typed request during its control lookup", async (t) => {
  for (const provider of ["gemini", "routerlive"]) {
    const late = Promise.withResolvers();
    let reads = 0;
    const { bot, actions, answers } = setup(t, provider, {
      observe: () => (++reads === 1 ? late.promise : ""),
    });
    const ws = await start(bot);
    const work = bot.ask("look");
    await flush();
    assert.equal(reads, 1);
    const count = ws.sent.length;
    await bot.receive({ calls: [call] });
    await bot.receive({ done: true });
    assert.deepEqual(actions, []);
    assert.deepEqual(answers, []);
    assert.equal(ws.sent.length, count);
    late.resolve("current controls");
    await work;
    const content = bot.direct
      ? ws.sent.at(-1).clientContent.turns[0].parts
      : ws.sent.at(-2).item.content;
    assert.equal(content.at(-1).text, "current controls\nlook");
  }
});

test("Gemini Stop discards pending lookups before sending prompts or tool results", async (t) => {
  for (const postAction of [false, true]) {
    const late = Promise.withResolvers();
    let reads = 0;
    const { bot, actions, errors } = setup(t, "gemini", {
      observe: () => (++reads === (postAction ? 2 : 1) ? late.promise : ""),
    });
    const ws = await start(bot);
    const pending = bot.ask("look");
    if (postAction) {
      await pending;
      ws.message({ toolCall: { functionCalls: [call] } });
    }
    await flush();
    assert.equal(reads, postAction ? 2 : 1);
    const sent = ws.sent.length;
    bot.close();
    late.resolve("late controls");
    await pending;
    await flush();
    assert.equal(ws.sent.length, sent);
    assert.deepEqual(actions, postAction ? [label] : []);
    assert.deepEqual(errors, []);
  }
});

test("live video suppresses duplicate frames and keeps streaming while a tool runs", async (t) => {
  let view = blue,
    release;
  const { bot, answers, errors } = setup(t, "gemini", {
    frame: async () => view,
    act: () => new Promise((resolve) => (release = resolve)),
  });
  const ws = await start(bot);
  bot.audio(Buffer.alloc(640));
  await flush();
  const videos = () => ws.sent.filter((s) => s.realtimeInput?.video);
  assert.equal(videos().length, 1);
  ws.message({ voiceActivity: { type: "ACTIVITY_END" } });
  ws.message({ toolCall: { functionCalls: [call] } });
  ws.message({ serverContent: { turnComplete: true } });
  bot.audio(Buffer.alloc(640));
  assert.equal(
    ws.sent.at(-1).realtimeInput.audio.mimeType,
    "audio/pcm;rate=16000",
  );
  assert.deepEqual(answers, []);
  view = red;
  const before = bot.screen.lastSent;
  await bot.screen.update();
  assert(performance.now() - before >= 900);
  assert.equal(videos().length, 2);
  assert.equal(videos()[1].realtimeInput.video.data, "cmVk");
  release("Applied");
  await flush();
  await bot.screen.reading;
  await flush();
  assert.equal(videos().length, 2);
  assert.equal(ws.sent.at(-1).toolResponse.functionResponses[0].id, call.id);
  assert.equal(
    ws.sent.at(-1).toolResponse.functionResponses[0].parts[0].inlineData.data,
    "cmVk",
  );
  ws.message({
    serverContent: {
      outputTranscription: { text: "Applied." },
      turnComplete: true,
    },
  });
  assert.deepEqual(answers, ["Applied."]);
  assert.deepEqual(errors, []);
});
test("OpenRouter uses a bearer key, 24 kHz and one tool reply per completed call", async (t) => {
  const { bot, answers, actions, errors } = setup(t, "routerlive");
  const ws = await start(bot);
  assert.equal(new URL(ws.url).hostname, "openrouter.ai");
  assert(!ws.url.includes("sk-or-"));
  assert.equal(ws.headers.Authorization, "Bearer sk-or-test");
  assert.equal(ws.sent[0].session.audio.input.format.rate, 24000);
  bot.audio(Buffer.alloc(960));
  await flush();
  assert.equal(ws.sent[1].type, "input_audio_buffer.append");
  assert.equal(ws.sent[2].item.content[0].image_url, blue);
  const item = {
    type: "function_call",
    name: "desktop",
    status: "completed",
    call_id: "a",
    arguments: JSON.stringify({ steps: label }),
  };
  const response = {
    type: "response.done",
    response: { status: "completed", output: [item] },
  };
  ws.message(response);
  assert.deepEqual(actions, [], "a frame alone must never cause input");
  ws.message({ type: "input_audio_buffer.speech_stopped" });
  ws.message({
    type: "conversation.item.input_audio_transcription.completed",
    transcript: "Label the screen",
  });
  ws.message({ type: "response.output_item.done", item });
  ws.message(response);
  ws.message(response);
  assert.deepEqual(actions, [label]);
  await flush();
  await bot.screen.reading;
  await flush();
  assert.equal(ws.sent.at(-2).item.call_id, "a");
  assert.equal(ws.sent.at(-1).type, "response.create");
  ws.message({
    type: "response.output_audio_transcript.delta",
    delta: "Done.",
  });
  ws.message({ type: "response.done", response: { status: "completed" } });
  assert.deepEqual(answers, ["Done."]);
  assert.deepEqual(errors, []);
});
test("an invalid later call prevents the entire group from running", async (t) => {
  const { bot, actions, errors } = setup(t);
  const ws = await start(bot);
  await bot.ask("test");
  ws.message({
    toolCall: {
      functionCalls: [
        call,
        { ...call, id: "two", args: { steps: [{ action: "unknown" }] } },
      ],
    },
  });
  await flush();
  assert.deepEqual(actions, []);
  assert.match(errors[0], /Unsupported action/);
  assert.equal(ws.readyState, 3);
});
test("tool cancellation aborts in-flight work and late tool feedback", async (t) => {
  let release;
  const { bot, cancelled, errors } = setup(t, "gemini", {
    act: () => new Promise((resolve) => (release = resolve)),
  });
  const ws = await start(bot);
  await bot.ask("test");
  ws.message({ toolCall: { functionCalls: [call] } });
  ws.message({ toolCallCancellation: { ids: ["one"] } });
  release("Late");
  await flush();
  assert.equal(cancelled(), 1);
  assert(!ws.sent.some((e) => e.toolResponse));
  assert.deepEqual(errors, []);
});
test("Stop discards in-flight frames, pending setup and later socket events", async (t) => {
  let release;
  const { bot, actions } = setup(t, "gemini", {
    frame: () => new Promise((resolve) => (release = resolve)),
  });
  const ws = await start(bot);
  bot.audio(Buffer.alloc(640));
  const sent = ws.sent.length;
  bot.close();
  release(blue);
  bot.audio(Buffer.alloc(640));
  ws.message({ voiceActivity: { type: "ACTIVITY_END" } });
  ws.message({ toolCall: { functionCalls: [call] } });
  await flush();
  assert.equal(ws.sent.length, sent);
  assert.deepEqual(actions, []);
  const other = setup(t).bot;
  const connecting = other.voiceReady();
  other.close();
  await connecting;
  assert(!other.ready);
});
test("Google refreshes only an idle session and ignores old socket messages", async (t) => {
  const { bot, actions } = setup(t);
  const ws = await start(bot);
  ws.message({
    sessionResumptionUpdate: { resumable: true, newHandle: "resume-test" },
  });
  ws.message({ goAway: { timeLeft: "10s" } });
  const next = bot.ws;
  assert.notEqual(next, ws);
  next.open();
  assert.equal(next.sent[0].setup.sessionResumption.handle, "resume-test");
  next.message({ setupComplete: {} });
  await bot.ask("test");
  ws.message({ toolCall: { functionCalls: [call] } });
  assert.deepEqual(actions, []);
});
test("connection errors never echo upstream data or API keys", async (t) => {
  const { bot } = setup(t);
  const p = bot.voiceReady();
  bot.ws.emit("error", Error(bot.ws.url));
  await assert.rejects(
    p,
    (e) => e.message.includes("failed") && !e.message.includes("google-test"),
  );
});
test("Google transcript fragments constrain the call like one transcript", async (t) => {
  const scroll = [
    { action: "scroll", dy: 600 },
    { action: "press", text: "space" },
  ];
  const click = [{ action: "click", x: 500, y: 500 }];
  for (const [fragments, steps, expected, error] of [
    [["Scroll", " up."], scroll, [[{ action: "scroll", dy: -600 }]]],
    [["Point at", " the Play", " button"], click, [], /marker/],
  ]) {
    const { bot, actions, errors } = setup(t, "gemini", {
      findLabel: async () => null,
    });
    const ws = await start(bot);
    bot.audio(Buffer.alloc(640));
    await flush();
    for (const text of fragments)
      ws.message({ serverContent: { inputTranscription: { text } } });
    ws.message({
      toolCall: {
        functionCalls: [{ id: "call", name: "desktop", args: { steps } }],
      },
    });
    await flush();
    await flush();
    assert.deepEqual(actions, expected, fragments.join(""));
    if (error)
      assert.match(
        JSON.stringify(ws.sent.at(-1)) + errors.join(" "),
        error,
        fragments.join(""),
      );
  }
});
test("Google pointing fragments read the frame's words once", async (t) => {
  let reads = 0;
  const word = (text, i, last) => ({
    text,
    confidence: 0.9,
    flags: last ? 3 : 1,
    rect: { left: 40 * i, right: 40 * i + 30, top: 30, bottom: 50 },
  });
  const { bot, actions } = setup(t, "gemini", {
    readWords: async (frame) => {
      assert.equal(frame, blue);
      reads++;
      return {
        words: [word("Play", 0, true)],
        width: 100,
        height: 200,
      };
    },
  });
  const ws = await start(bot);
  bot.audio(Buffer.alloc(640));
  await flush();
  await bot.screen.update(true);
  for (const text of ["Point at", " the Play", " button"])
    ws.message({ serverContent: { inputTranscription: { text } } });
  ws.message({ toolCall: { functionCalls: [call] } });
  await flush();
  await flush();
  assert.equal(reads, 1);
  assert.deepEqual(actions, [
    [{ action: "label", text: "Play button", x: 150, y: 200 }],
  ]);
  const ask = bot.ask("Point to the Play button.");
  await flush();
  bot.interrupt();
  await ask;
  const again = bot.ask("Point to the Play button.");
  await flush();
  if (bot.ws !== ws) {
    bot.ws.open();
    bot.ws.message({ setupComplete: {} });
  }
  await again;
  assert.equal(reads, 3);
  assert.equal(bot.ocr, undefined);
});
test("readLabel matches one target on a frame's words", async () => {
  const { readLabel } = require("../app/pointing");
  const words = [
    {
      text: "Play",
      confidence: 0.9,
      flags: 3,
      rect: { left: 0, right: 30, top: 30, bottom: 50 },
    },
  ];
  const read = async (frame, signal) => {
    assert.equal(frame, blue);
    assert.equal(signal, "signal");
    return { words, width: 100, height: 200 };
  };
  assert.deepEqual(await readLabel(blue, "the play button", "signal", read), {
    x: 150,
    y: 200,
  });
  assert.equal(await readLabel(blue, "pause", "signal", read), null);
  assert.equal(await readLabel(blue, "play", "signal", async () => null), null);
  assert.equal(await readLabel("", "play"), null);
});
test("OpenRouter uses its existing key and Google uses a separate key", () => {
  const storage = {
    isEncryptionAvailable: () => true,
    encryptString: (s) => Buffer.from(s),
    decryptString: (b) => b.toString(),
  };
  const prefs = {
    provider: "routerlive",
    model: defaults.routerlive,
    key: "sk-or-example",
    preferences: "",
  };
  const r = saveConfig({}, prefs, storage, {});
  const g = {
    ...prefs,
    provider: "gemini",
    model: defaults.gemini,
    key: "google-secret",
  };
  const both = saveConfig(r, g, storage, {});
  assert.equal(readKey("openrouter", both, storage, {}), prefs.key);
  assert.equal(readKey("routerlive", both, storage, {}), prefs.key);
  assert.equal(readKey("gemini", both, storage, {}), g.key);
  assert.equal(
    readKey("gemini", both, storage, { GEMINI_API_KEY: "direct" }),
    "direct",
  );
  assert(!JSON.stringify(credentials(both, {})).includes(g.key));
  assert.throws(
    () => saveConfig(r, { ...g, key: prefs.key }, storage, {}),
    /Google/,
  );
  assert.throws(
    () => saveConfig(r, { ...prefs, key: g.key }, storage, {}),
    /OpenRouter/,
  );
  assert.throws(
    () => saveConfig(r, { ...g, model: prefs.model }, storage, {}),
    /model/,
  );
});

test("Gemini streams an answer to the bar before waiting for the audio turn to end", async (t) => {
  const previews = [];
  const { bot, answers, status } = setup(t, "gemini", {
    preview: (s) => previews.push(s),
  });
  const ws = await start(bot);
  await bot.ask("How much flour?");
  ws.message({ serverContent: { outputTranscription: { text: "500" } } });
  ws.message({ serverContent: { outputTranscription: { text: " grams." } } });
  assert.deepEqual(previews, ["500"]);
  assert.equal(status.at(-1), "500 grams.");
  assert.deepEqual(answers, []);
  ws.message({ serverContent: { turnComplete: true } });
  assert.deepEqual(answers, ["500 grams."]);
  ws.message({ serverContent: { outputTranscription: { text: "late" } } });
  assert.deepEqual(previews, ["500"]);
});

test("a fresh tool ID cannot repeat a desktop input within a turn, but the next request can", async (t) => {
  const { bot, actions, answers } = setup(t);
  const ws = await start(bot);
  await bot.ask("Show the next paragraph");
  const scroll = async (id, step) => {
    ws.message({
      toolCall: {
        functionCalls: [{ id, name: "desktop", args: { steps: [step] } }],
      },
    });
    await flush();
    ws.message({ serverContent: { turnComplete: true } });
  };
  const step = { action: "scroll", dy: 600 };
  await scroll("a", step);
  await scroll("b", { dy: 600, action: "scroll" });
  assert.equal(actions.length, 1);
  assert.match(
    ws.sent.at(-1).toolResponse.functionResponses[0].response.output,
    /duplicate was skipped/,
  );
  await scroll("c", step);
  assert.equal(actions.length, 1);
  assert.match(answers.at(-1), /Paused/);
  await bot.ask("Scroll down again");
  await scroll("d", step);
  assert.equal(actions.length, 2);
});

test("a final scroll transcript corrects direction, then closes the turn without a second input", async (t) => {
  const { bot, actions, answers } = setup(t);
  const ws = await start(bot);
  bot.audio(Buffer.alloc(640));
  await flush();
  ws.message({ serverContent: { inputTranscription: { text: "Scroll up." } } });
  ws.message({ voiceActivity: { type: "ACTIVITY_END" } });
  assert.equal(actions.length, 0);
  const scroll = {
    name: "desktop",
    id: "scroll",
    args: {
      steps: [
        { action: "scroll", dy: 600 },
        { action: "press", text: "space" },
      ],
    },
  };
  ws.message({ toolCall: { functionCalls: [scroll] } });
  await flush();
  assert.deepEqual(actions, [[{ action: "scroll", dy: -600 }]]);
  assert.deepEqual(answers, ["Done"]);
  assert.equal(
    ws.sent.at(-1).toolResponse.functionResponses[0].scheduling,
    "SILENT",
  );
  ws.message({ toolCall: { functionCalls: [{ ...scroll, id: "later" }] } });
  assert.equal(actions.length, 1);
});

test("exact OpenRouter voice actions return a result without another response request", async (t) => {
  const { bot, actions } = setup(t, "routerlive");
  const ws = await start(bot);
  bot.audio(Buffer.alloc(960));
  await flush();
  ws.message({
    type: "conversation.item.input_audio_transcription.completed",
    transcript: "Press space.",
  });
  ws.message({
    type: "response.done",
    response: {
      status: "completed",
      output: [
        {
          type: "function_call",
          name: "desktop",
          status: "completed",
          call_id: "abc",
          arguments: JSON.stringify({
            steps: [{ action: "press", text: "enter" }],
          }),
        },
      ],
    },
  });
  await flush();
  assert.deepEqual(actions, [[{ action: "press", text: "space" }]]);
  assert.equal(ws.sent.at(-1).item.type, "function_call_output");
  assert(!ws.sent.some((e) => e.type === "response.create"));
});

test("the label reader can relocate a mark but cannot authorize a click", async (t) => {
  const { bot, actions, errors } = setup(t, "gemini", {
    findLabel: async (frame, target) => {
      assert.equal(frame, blue);
      assert.equal(target, "Play button");
      return { x: 400, y: 700 };
    },
  });
  const ws = await start(bot);
  await bot.ask("Point to the Play button.");
  ws.message({ toolCall: { functionCalls: [call] } });
  await flush();
  assert.deepEqual(actions, [
    [{ action: "label", text: "Play button", x: 400, y: 700 }],
  ]);
  await bot.ask("Point to the Play button.");
  ws.message({
    toolCall: {
      functionCalls: [
        {
          ...call,
          id: "two",
          args: { steps: [{ action: "click", x: 500, y: 500 }] },
        },
      ],
    },
  });
  await flush();
  assert.equal(actions.length, 1);
  assert.match(errors[0], /pointing request/);
});

test("Stop while checking a label prevents a late mark", async (t) => {
  let release, signal;
  const { bot, actions } = setup(t, "gemini", {
    findLabel: (image, text, abort) => {
      signal = abort;
      return new Promise((resolve) => {
        release = resolve;
      });
    },
  });
  const ws = await start(bot);
  await bot.ask("Point to the Play button.");
  ws.message({ toolCall: { functionCalls: [call] } });
  bot.close();
  assert(signal.aborted);
  release({ x: 345, y: 123 });
  await flush();
  assert.equal(actions.length, 0);
});

test("only unique, confident, whole lines can refine a label", () => {
  const { matchLabel } = require("../app/pointing");
  const word = {
    text: "Pause",
    confidence: 0.91,
    flags: 3,
    rect: { left: 5, right: 25, top: 30, bottom: 50 },
  };
  const find = (words) => matchLabel(words, "the pause button", 100, 200);
  assert.deepEqual(find([word]), { x: 150, y: 200 });
  assert.equal(find([word, word]), null);
  assert.equal(find([{ ...word, confidence: 0.3 }]), null);
  assert.equal(find([{ ...word, flags: 1, text: "Press" }, word]), null);
  assert.equal(find([{ ...word, text: "Paused" }]), null);
  const line = (...texts) =>
    texts.map((text, i) => ({
      ...word,
      text,
      flags: i === texts.length - 1 ? 3 : 1,
      rect: { left: 40 * i, right: 40 * i + 30, top: 30, bottom: 50 },
    }));
  const copy = line("Copy");
  const copyLink = line("Copy", "link");
  const link = (words) => matchLabel(words, "the copy link", 100, 200);
  assert.deepEqual(link(copyLink), { x: 350, y: 200 });
  assert.deepEqual(link(copy), { x: 150, y: 200 });
  assert.equal(link([...copy, ...copyLink]), null);
});

test("Freefall change filtering applies to scheduled samples only, never a tool image", async (t) => {
  const { ChangeGate } = require("../app/freefall/change");
  let view = blue;
  const { bot } = setup(t, "gemini", {
    frame: async () => view,
    changeGate: () => new ChangeGate(() => [10], 1.5, 60000),
  });
  const ws = await start(bot);
  bot.audio(Buffer.alloc(640));
  await flush();
  view = red;
  bot.screen.lastSent = -Infinity;
  await bot.screen.update(false, true);
  assert.equal(bot.screen.previous, blue);
  assert.equal(ws.sent.filter((s) => s.realtimeInput?.video).length, 1);
  assert.equal(await bot.screen.update(true), "cmVk");
  assert.equal(bot.screen.previous, red);
});

test("Gemini question tools pause actions and return an answer with a refreshed screen", async (t) => {
  const observed = [];
  let answer, notified;
  const requested = new Promise((resolve) => {
    notified = resolve;
  });
  const { bot, actions } = setup(t, "gemini", {
    observe: async (frame) => {
      observed.push(frame);
      return "Fresh controls";
    },
    askUser: async () => {
      notified();
      return new Promise((resolve) => {
        answer = resolve;
      });
    },
  });
  const asking = bot.ask("保存文件");
  const ws = bot.ws;
  ws.open();
  ws.message({ setupComplete: {} });
  await asking;
  const work = bot.execute(bot.turn, [
    {
      id: "q",
      name: "ask_user",
      args: { question: "保存到哪里？", options: [] },
    },
  ]);
  await requested;
  const before = observed.length;
  assert.deepEqual(actions, []);
  assert(bot.turn.pending.has("q"));
  answer("下载");
  await work;
  assert.equal(bot.turn.pending, null);
  assert.equal(observed.length, before + 1);
  assert.equal(bot.turn.observed, true);
  const result = ws.sent.find(
    (item) => item.toolResponse?.functionResponses?.[0]?.name === "ask_user",
  );
  assert.match(
    result.toolResponse.functionResponses[0].response.output,
    /下载/,
  );
  assert(result.toolResponse.functionResponses[0].parts[0].inlineData);
});
