const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { createRequire } = require("node:module");
const { EventEmitter } = require("node:events");

function desktop(
  mode = "macos",
  nativeResult = true,
  shortcut = "",
  speechReady = Promise.resolve({ onDevice: true }),
) {
  const calls = [];
  const blockedHotkeys = new Set();
  const switchTimers = [];
  let inputSource = { available: true, changed: false };
  let idleRequest;
  const driver = {
    press: (value) => calls.push("shortcut:" + value),
    typing: () => false,
  };
  const events = [],
    transcripts = [],
    speech = [];
  const writes = [];
  const ipcMain = new EventEmitter();
  const handlers = new Map();
  ipcMain.handle = (name, handler) => handlers.set(name, handler);
  const mainRequire = createRequire(require.resolve("../app/main"));
  const providers = mainRequire("./providers");
  const stubs = {
    "./mac-input-method": {
      activateInputMethod: (method) => {
        calls.push("input-method:" + method);
        return inputSource;
      },
    },
    "node:fs": {
      ...fs,
      writeFileSync: (path, data) => writes.push(JSON.parse(data)),
    },
    electron: {
      ipcMain,
      safeStorage: {
        isEncryptionAvailable: () => true,
        encryptString: (s) => Buffer.from(s).reverse(),
      },
      app: {
        requestSingleInstanceLock: () => false,
        getVersion: () => "0.1.0",
        quit() {},
        on() {},
      },
      shell: { openExternal: async (url) => calls.push("open-url:" + url) },
      screen: {
        getPrimaryDisplay: () => ({
          bounds: { x: 0, y: 0, width: 1200, height: 800 },
        }),
        getCursorScreenPoint: () => ({ x: 20, y: 20 }),
      },
      globalShortcut: {
        unregister: (key) => calls.push("release:" + key),
        isRegistered: () => false,
        register: (key) => {
          calls.push("register:" + key);
          return !blockedHotkeys.has(key);
        },
      },
      systemPreferences: {
        askForMediaAccess: assert.fail,
        getMediaAccessStatus: () => "granted",
        isTrustedAccessibilityClient: () => true,
      },
    },
    "./native": driver,
    "./input-idle": {
      waitForInputIdle: (options) =>
        new Promise((resolve, reject) => {
          idleRequest = { ...options, resolve };
          options.signal.addEventListener(
            "abort",
            () => reject(options.signal.reason),
            { once: true },
          );
        }),
    },
    "./linux": { linux: () => ({}) },
    "./controls/platform": { platformAccess: () => ({ close() {} }) },
    "./controls/review": { reviewing: () => false },
    "./providers": {
      ...providers,
      availableKey: () => "custom",
      readKey: assert.fail,
      visionKeys: () => ({ clear() {} }),
    },
    "./mac-dictation": {
      startMacDictation: () => {
        calls.push("native");
        return nativeResult;
      },
    },
    "./silero": {
      Silero: {
        create: async () => ({
          score: async () => 0.9,
          close: () => calls.push("vad:close"),
        }),
      },
    },
    "./mac-speech": {
      macSpeechRomanize: (text) =>
        text === "邵文琪" ? ["shao", "wen", "qi"] : [],
      MacSpeech: class {
        constructor() {
          this.ready = speechReady;
          speech.push(this);
        }
        begin(id) {
          calls.push("speech:begin:" + id);
        }
        audio() {
          calls.push("speech:audio");
        }
        setContext(terms) {
          this.context = terms;
          calls.push("speech:context:" + terms.length);
          return terms.length;
        }
        cancel() {
          calls.push("speech:cancel");
        }
        close() {
          calls.push("speech:close");
        }
      },
    },
  };
  const context = vm.createContext({
    require: (id) => (Object.hasOwn(stubs, id) ? stubs[id] : mainRequire(id)),
    process: { platform: "darwin", argv: [], env: {}, on() {} },
    __dirname: require("node:path").dirname(require.resolve("../app/main")),
    Buffer,
    AbortController,
    AbortSignal,
    performance,
    console,
    setTimeout: (fn, ms) => {
      if (ms === 150) switchTimers.push(fn);
      return 1;
    },
    clearTimeout() {},
    clearInterval() {},
  });
  vm.runInContext(
    fs.readFileSync(require.resolve("../app/main"), "utf8") +
      `
    globalThis.harness = {
      initialize(window, client, selected, shortcut) {
        bar = window; live = client; config = {voiceInput: selected, inputMethod: "wechat", voiceShortcuts: {darwin: {wechat: shortcut, macos: shortcut}}};
        busy = true;
      },
      stop, endTask, askUser, submit, act, connect, holdForInput,
      hotkey: () => voiceHotkey.value,
      questions, narrator, narrationPlayback,
      nativeIdle() { busy = false; live = null; },
      callbacks() { return dictation?.cb; },
      setBusy() { busy = true; },
      setConfig(prefs) { Object.assign(config, prefs); },
      drain: () => dictation?.serial,
      state: () => ({busy, voice, epoch}),
    };
  `,
    context,
  );
  let focused = true;
  const contents = {
    mainFrame: {},
    isFocused: () => focused,
    send: (_, name, data) => {
      calls.push("ui:" + name);
      events.push([name, data]);
    },
  };
  const bar = {
    webContents: contents,
    isDestroyed: () => false,
    isFocused: () => focused,
    isVisible: () => true,
    show: () => calls.push("show"),
    focus: () => calls.push("focus"),
    blur: () => {
      calls.push("blur");
      focused = false;
    },
  };
  context.harness.initialize(
    bar,
    {
      interrupt: () => calls.push("interrupt"),
      close: () => calls.push("close"),
      ask: async (input) => transcripts.push(input),
    },
    mode,
    shortcut,
  );
  const sender = { sender: contents, senderFrame: contents.mainFrame };
  return {
    inputSource: (value) => {
      inputSource = value;
    },
    finishSwitch: () => {
      for (const fn of switchTimers.splice(0)) fn();
    },
    calls,
    driver,
    idle: () => idleRequest,
    blockedHotkeys,
    events,
    transcripts,
    speech,
    writes,
    sender,
    invoke: (name, draft, event = sender) => handlers.get(name)(event, draft),
    testVoice: (event = sender) => handlers.get("testVoice")(event),
    permissionSeen: (event = sender) =>
      handlers.get("permissionReminderSeen")(event),
    harness: context.harness,
    focus: (value) => {
      focused = value;
    },
    request: (action, token, event = sender) =>
      handlers.get("dictation")(event, action, token),
    commit: (token, text, event = sender) =>
      handlers.get("dictation")(event, "commit", token, text),
    providerVoice: (event = sender) => handlers.get("voice")(event, false),
    audio: (bytes, event = sender) => ipcMain.emit("audio", event, bytes),
    playbackState: (value, event = sender) =>
      ipcMain.emit("narrationState", event, value),
  };
}

test("system Dictation pauses before focus, releases Escape, and opens no voice backend", async () => {
  const f = desktop();
  const prepared = f.request("prepare");
  assert.equal(prepared.mode, "macos");
  assert.equal(f.harness.state().busy, false);
  assert.equal(f.harness.state().voice, false);
  assert.ok(f.calls.indexOf("interrupt") < f.calls.indexOf("focus"));
  assert.ok(f.calls.includes("release:Escape"));
  assert.equal(f.calls.includes("close"), false);
  assert.equal(f.request("start", prepared.token), true);
  assert.equal(f.calls.at(-1), "native");
  assert.throws(() => f.request("start", prepared.token), /cancelled/);
});

test("external input methods and missing macOS menus remain text-only", () => {
  for (const mode of ["input-method", "macos"]) {
    const f = desktop(mode, false);
    const prepared = f.request("prepare");
    assert.equal(f.request("start", prepared.token), false);
    assert.equal(f.calls.includes("native"), mode === "macos");
  }
});

test("a cancelled or unfocused preparation cannot dictate into another app", () => {
  const f = desktop();
  const prepared = f.request("prepare");
  f.focus(false);
  assert.throws(() => f.request("start", prepared.token), /cancelled/);
  f.focus(true);
  f.harness.stop();
  assert.throws(() => f.request("start", prepared.token), /cancelled/);
  assert.equal(f.calls.includes("native"), false);
});

test("only the command bar main frame can start system Dictation", () => {
  const f = desktop();
  assert.throws(
    () =>
      f.request("prepare", undefined, {
        ...f.sender,
        senderFrame: {},
      }),
    /Unavailable/,
  );
  assert.throws(
    () =>
      f.request("prepare", undefined, {
        ...f.sender,
        sender: {},
      }),
    /Unavailable/,
  );
  assert.equal(f.calls.includes("interrupt"), false);
  assert.throws(() => desktop("provider").request("prepare"), /Choose/);
});

test("a configured input method shortcut is dispatched once after focus and cancellation checks", async () => {
  const f = desktop("input-method", false, "Ctrl+Shift+S");
  const prepared = f.request("prepare");
  assert.equal(await f.request("start", prepared.token), true);
  assert.equal(f.calls.at(-1), "shortcut:ctrl+shift+s");
  assert.ok(
    f.calls.indexOf("focus") < f.calls.indexOf("shortcut:ctrl+shift+s"),
  );
  assert.throws(() => f.request("start", prepared.token), /cancelled/);
  const other = desktop("input-method", false, "F2");
  const pending = other.request("prepare");
  other.focus(false);
  assert.throws(() => other.request("start", pending.token), /cancelled/);
  assert.equal(
    other.calls.some((call) => call.startsWith("shortcut:")),
    false,
  );
});

test("macOS uses the native menu first and a user-configured shortcut only as fallback", async () => {
  const native = desktop("macos", true, "F2");
  assert.equal(
    await native.request("start", native.request("prepare").token),
    true,
  );
  assert.equal(native.calls.includes("shortcut:f2"), false);
  const fallback = desktop("macos", false, "F2");
  assert.equal(
    await fallback.request("start", fallback.request("prepare").token),
    true,
  );
  assert.equal(fallback.calls.at(-1), "shortcut:f2");
});

test("the permission reminder acknowledgment survives restart and only the command bar can write it", () => {
  const f = desktop();
  f.harness.stop();
  assert.throws(
    () => f.permissionSeen({ ...f.sender, senderFrame: {} }),
    /Unavailable/,
  );
  assert.equal(f.writes.length, 0);
  f.permissionSeen();
  f.permissionSeen();
  assert.equal(f.writes.length, 1);
  const restarted = JSON.parse(JSON.stringify(f.writes[0]));
  const { needsPermissionReminder } = require("../app/permissions");
  assert.equal(
    needsPermissionReminder(restarted, "darwin", {
      input: "allow",
      screen: "allow",
    }),
    false,
  );
});

test("IME auto-submit requires the current focused session and consumes it once", async () => {
  const f = desktop("input-method");
  const token = f.request("prepare").token;
  f.request("start", token);
  f.focus(false);
  assert.equal(f.commit(token, "请总结这个页面"), false);
  f.focus(true);
  assert.equal(f.commit(token, "请总结这个页面"), true);
  assert.equal(f.commit(token, "请总结这个页面"), false);
  await new Promise(setImmediate);
  assert.deepEqual(f.transcripts, ["请总结这个页面"]);
  assert.deepEqual(
    f.events
      .filter(([name]) => name === "caption")
      .map(([, data]) => data.text),
    ["请总结这个页面"],
  );
});

test("native voice starts without opening a model or voice backend and keeps listening after focus transfer", async () => {
  const f = desktop();
  f.harness.nativeIdle();
  const session = await f.providerVoice();
  assert.equal(session.rate, 24000);
  assert.equal(session.capture, false);
  assert.equal(f.speech.length, 1);
  assert.ok(f.calls.includes("blur"));
  assert.equal(f.harness.state().voice, true);
  f.audio(Buffer.alloc(960));
  await f.harness.drain();
  f.audio(Buffer.alloc(960));
  await f.harness.drain();
  assert.ok(f.calls.includes("speech:audio"));
  f.speech[0].onEvent({ type: "partial", id: 1, text: "打开百" });
  f.speech[0].onEvent({ type: "partial", id: 1, text: "打开百度" });
  assert.deepEqual(
    f.events
      .filter(([name]) => name === "caption")
      .map(([, data]) => data.text),
    ["打开百", "打开百度"],
  );
  assert.equal(f.harness.state().busy, false);
  f.harness.setBusy();
  f.harness.callbacks().begin({ first: false });
  assert.equal(f.harness.state().busy, false);
  assert.equal(f.harness.state().voice, true);
  f.harness.stop();
  await new Promise(setImmediate);
  assert.equal(f.calls.filter((call) => call === "vad:close").length, 1);
});

test("native permission cancellation cannot revive a stopped microphone session", async () => {
  let resolve;
  const f = desktop(
    "macos",
    true,
    "",
    new Promise((done) => {
      resolve = done;
    }),
  );
  f.harness.nativeIdle();
  const start = f.providerVoice();
  assert.equal(await f.providerVoice(), undefined);
  await new Promise(setImmediate);
  f.harness.stop();
  resolve({ onDevice: true });
  assert.equal(await start, undefined);
  assert.equal(f.harness.state().voice, false);
  assert.equal(f.calls.includes("blur"), false);
});

test("native startup failure remains visible after renderer reset", async () => {
  const ready = Promise.reject(Error("Speech permission denied"));
  const f = desktop("macos", true, "", ready);
  f.harness.nativeIdle();
  assert.equal(await f.providerVoice(), undefined);
  assert.deepEqual(f.events.at(-1), ["status", "Speech permission denied"]);
  assert.equal(f.harness.state().voice, false);
});

test("an explicitly disarmed IME token cannot execute after focus returns", () => {
  const f = desktop("input-method");
  const prepared = f.request("prepare");
  f.request("start", prepared.token);
  assert.equal(f.request("cancel", prepared.token), true);
  assert.equal(f.commit(prepared.token, "迟到指令"), false);
});

test("Mac switches the selected IME before triggering its configured voice shortcut", async () => {
  const f = desktop("input-method", true, "ctrl+shift+s");
  const prepared = f.request("prepare");
  await f.request("start", prepared.token);
  assert.ok(
    f.calls.indexOf("input-method:wechat") <
      f.calls.indexOf("shortcut:ctrl+shift+s"),
  );
  f.harness.stop();
});

test("unavailable input methods and cancellation during keyboard switching send no voice shortcut", async () => {
  const missing = desktop("input-method", true, "ctrl+shift+s");
  missing.inputSource({ available: false });
  const first = missing.request("prepare");
  assert.throws(() => missing.request("start", first.token), /Enable/);
  assert.equal(missing.commit(first.token, "旧文字"), false);
  assert.equal(
    missing.calls.some((s) => s.startsWith("shortcut:")),
    false,
  );

  const f = desktop("input-method", true, "ctrl+shift+s");
  f.inputSource({ available: true, changed: true });
  const prepared = f.request("prepare");
  const started = f.request("start", prepared.token);
  f.request("cancel", prepared.token);
  f.finishSwitch();
  await assert.rejects(started, /cancelled/);
  assert.equal(
    f.calls.some((s) => s.startsWith("shortcut:")),
    false,
  );
});

test("an input method configured for review cannot auto-commit through IPC", () => {
  const f = desktop("input-method");
  f.harness.setConfig({ inputMethodReviews: { darwin: { wechat: true } } });
  const prepared = f.request("prepare");
  f.request("start", prepared.token);
  assert.equal(f.commit(prepared.token, "等待用户发送"), false);
});

test("speech test captures PCM and captions without transferring focus or executing commands", async () => {
  for (const source of ["macos"]) {
    const f = desktop(source);
    f.harness.nativeIdle();
    const session = await f.testVoice();
    assert.equal(session.rate, 24000);
    assert.equal(f.calls.includes("blur"), false);
    f.audio(Buffer.alloc(960));
    f.audio(Buffer.alloc(960));
    await f.harness.drain();
    assert.ok(f.calls.includes("speech:audio"));
    f.speech[0].onEvent({ type: "partial", id: 1, text: "打开" });
    f.harness.callbacks().final("打开计算器", {});
    await new Promise(setImmediate);
    assert.deepEqual(f.transcripts, []);
    assert.equal(
      f.events.some(([name]) => name === "caption"),
      false,
    );
    assert.deepEqual(
      f.events
        .filter(([name]) => name === "voiceTest")
        .map(([, v]) => v.text)
        .filter(Boolean),
      ["打开", "打开计算器"],
    );
    f.harness.stop();
    assert.equal(f.harness.state().voice, false);
    await new Promise(setImmediate);
    assert.equal(f.calls.filter((c) => c === "vad:close").length, 1);
  }
});

test("speech test rejects other frames and cannot race another native startup", async () => {
  let resolve;
  const f = desktop("macos", true, "", new Promise((done) => (resolve = done)));
  f.harness.nativeIdle();
  await assert.rejects(
    f.testVoice({ ...f.sender, senderFrame: {} }),
    /Unavailable/,
  );
  const pending = f.testVoice();
  assert.equal(await f.testVoice(), undefined);
  assert.equal(await f.providerVoice(), undefined);
  await new Promise(setImmediate);
  f.harness.stop();
  resolve({ onDevice: true });
  await pending;
  assert.equal(f.harness.state().voice, false);
  assert.equal(
    f.events.some(([name]) => name === "voiceTest"),
    false,
  );
});

test("a spoken answer resumes the pending question without restarting the model or executing a shortcut", async () => {
  const f = desktop("macos");
  f.harness.nativeIdle();
  await f.providerVoice();
  const waiting = f.harness.askUser({
    question: "保存到哪里？",
    options: ["桌面", "下载"],
  });
  assert.equal(f.harness.state().busy, false);
  assert(f.harness.questions.pending);
  const before = f.calls.filter((v) => v === "interrupt").length;
  f.harness.callbacks().begin({ first: true });
  assert.equal(f.calls.filter((v) => v === "interrupt").length, before);
  f.harness.callbacks().final("下载", {});
  assert.equal(await waiting, "下载");
  assert.equal(f.harness.questions.pending, null);
  assert.equal(f.harness.state().busy, true);
  assert.deepEqual(f.transcripts, []);
  f.harness.stop();
});

test("Mac speaks only pending model questions, even when old result narration was enabled", async () => {
  const f = desktop("macos");
  f.harness.nativeIdle();
  f.harness.setConfig({ provider: "deepseek", speakReplies: true });
  await f.providerVoice();
  const spoken = [];
  f.harness.narrator.say = async (text) => spoken.push(text);
  const client = f.harness.connect("test-key");
  client.done("Opened the website");
  await new Promise(setImmediate);
  assert.deepEqual(spoken, []);
  assert.equal(f.harness.state().voice, true);
  const waiting = f.harness.askUser({
    question: "用哪个浏览器？",
    options: [],
  });
  await new Promise(setImmediate);
  assert.deepEqual(spoken, ["用哪个浏览器？"]);
  f.harness.callbacks().final("Safari", {});
  assert.equal(await waiting, "Safari");
  client.done("Done");
  assert.equal(spoken.length, 1);
  assert.equal(f.harness.state().voice, true);
  f.harness.stop();
});

test("a prompt answer cancels queued question narration, and questions can be muted", async () => {
  for (const muted of [false, true]) {
    const f = desktop("macos");
    f.harness.nativeIdle();
    f.harness.setConfig({ speakQuestions: !muted });
    await f.providerVoice();
    f.harness.narrator.say = assert.fail;
    const waiting = f.harness.askUser({ question: "A 还是 B？", options: [] });
    if (muted) await new Promise(setImmediate);
    f.harness.callbacks().begin({ first: true });
    f.harness.callbacks().final("B", {});
    assert.equal(await waiting, "B");
    assert.equal(f.harness.state().voice, true);
    f.harness.stop();
  }
});

test("Chinese and English names from a question become recognition hints for the next segment", async () => {
  const f = desktop("macos");
  f.harness.nativeIdle();
  f.harness.setConfig({ speakQuestions: false });
  await f.providerVoice();
  const speech = f.speech[0];
  const waiting = f.harness.askUser({
    question: "你指的是上海创智学院的邵文琪吗？",
    options: [],
  });
  for (const expected of ["邵文琪", "shao wen qi", "shaowenqi", "Wenqi Shao"])
    assert.ok(speech.context.includes(expected), expected);
  f.harness.callbacks().begin({ first: true });
  f.harness.callbacks().final("是的", {});
  assert.equal(await waiting, "是的");
  for (const expected of ["邵文琪", "shaowenqi"])
    assert.ok(speech.context.includes(expected), expected);
  f.harness.stop();
});

test("DeepSeek reads the factual Shanghai answer after spoken confirmation in an action-capable turn", async () => {
  for (const structured of [true, false]) {
    const f = desktop("macos");
    f.harness.nativeIdle();
    f.harness.setConfig({
      provider: "deepseek",
      autoVisionProvider: "DeepSeek",
    });
    await f.providerVoice();
    const spoken = [];
    f.harness.narrator.say = async (text) => spoken.push(text);
    const client = f.harness.connect("test-key");
    client.arm = () => {};
    client.observe = undefined;
    client.frame = async () => "current-screen";
    client.act = assert.fail;
    const question = "你指的是上海创智学院的邵文琪吗？";
    const answer =
      "邵文琪目前的任教城市是**上海**。当前搜索页面显示，她是上海创智学院全职导师，此前在上海人工智能实验室工作。";
    let requests = 0;
    client.request = async () =>
      Response.json({
        choices: [
          {
            message:
              ++requests === 1
                ? structured
                  ? {
                      role: "assistant",
                      content: null,
                      tool_calls: [
                        {
                          id: "confirm-person",
                          type: "function",
                          function: {
                            name: "ask_user",
                            arguments: JSON.stringify({
                              question,
                              options: ["是", "不是"],
                            }),
                          },
                        },
                      ],
                    }
                  : { role: "assistant", content: question }
                : { role: "assistant", content: answer },
          },
        ],
      });
    const running = client.ask("帮我查一下邵文琪的任教城市");
    for (let i = 0; i < 20 && !f.harness.questions.pending; i++)
      await new Promise(setImmediate);
    await new Promise(setImmediate);
    assert(f.harness.questions.pending);
    assert(spoken[0].startsWith(question));
    f.harness.callbacks().begin({ first: true });
    f.harness.callbacks().final("是的，就是她", {});
    await running;
    await new Promise(setImmediate);
    assert.equal(spoken.at(-1), answer);
    assert.equal(spoken.length, 2);
    assert.ok(f.speech[0].context.includes("shaowenqi"));
    assert.ok(f.speech[0].context.includes("Wenqi Shao"));
    assert.equal(f.harness.state().voice, true);
    f.harness.stop();
  }
});

test("DeepSeek narrates plain conversational answers even when the question was not pre-classified", async () => {
  const f = desktop("macos");
  f.harness.nativeIdle();
  f.harness.setConfig({ provider: "deepseek" });
  await f.providerVoice();
  const spoken = [];
  f.harness.narrator.say = async (text) => spoken.push(text);
  const client = f.harness.connect("test-key");
  client.arm = () => {};
  client.request = async () =>
    Response.json({
      choices: [
        {
          message: {
            content: JSON.stringify({ answer: "这段讲的是作者介绍。" }),
          },
        },
      ],
    });
  await client.ask("这段讲了啥");
  await new Promise(setImmediate);
  assert.deepEqual(spoken, ["这段讲的是作者介绍。"]);
  f.harness.stop();
});

test("DeepSeek's plain scholarly-search question is shown and spoken verbatim, then resumes with the voice answer", async () => {
  const f = desktop("macos");
  f.harness.nativeIdle();
  f.harness.setConfig({
    provider: "deepseek",
    autoVisionProvider: "DeepSeek",
    speakReplies: true,
  });
  await f.providerVoice();
  const text =
    '如果你只是想把这位作者的论文按时间整理，我可以帮你：\n- 用谷歌学术主页的“Year”下拉框筛选某一年份区间（右侧 Author highlighter 旁），但那是筛选不是排序；\n- 或者换到搜索结果页搜索 `author:"Wenqi Shao"`，那里可以用日期筛选。\n\n你想用哪种方式？';
  const spoken = [],
    requests = [];
  f.harness.narrator.say = async (value) => spoken.push(value);
  const client = f.harness.connect("test-key");
  client.arm = () => {};
  client.observe = undefined;
  let frames = 0;
  client.frame = async () => "screen-" + ++frames;
  client.request = async (_, options) => {
    requests.push(JSON.parse(options.body));
    return Response.json({
      choices: [
        {
          message: {
            role: "assistant",
            content: requests.length === 1 ? text : "已完成。",
          },
        },
      ],
    });
  };
  const running = client.ask("把这位作者的论文按时间整理");
  for (let i = 0; i < 20 && !f.harness.questions.pending; i++)
    await new Promise(setImmediate);
  await new Promise(setImmediate);
  assert.equal(f.harness.questions.pending?.question, text);
  assert.equal(requests.length, 1, "Wait for a real answer before continuing");
  assert.deepEqual(spoken, [text]);
  assert.equal(
    f.events.findLast(([name, value]) => name === "question" && value)?.[1]
      .question,
    text,
  );
  f.harness.callbacks().final("去搜索结果页", {});
  await running;
  assert.equal(requests.length, 2);
  const messages = requests[1].messages;
  assert(
    messages.some(
      (message) => message.role === "assistant" && message.content === text,
    ),
  );
  assert(
    messages.some(
      (message) =>
        message.role === "user" && message.content === "去搜索结果页",
    ),
  );
  assert.match(JSON.stringify(messages), /把这位作者的论文按时间整理/);
  assert.equal(messages.at(-1).content.at(-1).image_url.url, "screen-2");
  assert.equal(f.harness.questions.pending, null);
  assert.deepEqual(spoken, [text], "Do not read the completion or screen data");
  assert.equal(f.harness.state().voice, true);
  f.harness.stop();
});

test("Mac capture continues after model failure and preview, while explicit stop closes it", async () => {
  for (const reason of ["task-error", "preview"]) {
    const f = desktop("macos");
    f.harness.nativeIdle();
    f.harness.setConfig({ provider: "deepseek", dryRun: true });
    await f.providerVoice();
    const client = f.harness.connect("test-key");
    if (reason === "task-error") client.error("DeepSeek HTTP 503");
    else await f.harness.act([{ action: "wait" }], false, true);
    assert.equal(f.harness.state().voice, true);
    assert.equal(f.harness.state().busy, false);
    assert.equal(f.calls.includes("speech:close"), false);
    assert.equal(
      f.events.some(([name]) => name === "reset"),
      false,
    );
    for (let i = 0; i < 4; i++) f.audio(Buffer.alloc(960));
    await f.harness.drain();
    assert(f.calls.includes("speech:audio"));
    f.harness.stop();
    assert.equal(f.harness.state().voice, false);
    assert.equal(f.calls.filter((value) => value === "speech:close").length, 1);
  }
});

test("native recognizer failures still close capture instead of appearing to listen", async () => {
  const f = desktop("macos");
  f.harness.nativeIdle();
  await f.providerVoice();
  f.speech[0].onEvent({ type: "error", message: "Recognition failed" });
  assert.equal(f.harness.state().voice, false);
  assert(f.calls.includes("speech:close"));
});

test("new speech cancels a mouse hold and interrupts its model turn while keeping capture", async () => {
  const f = desktop("macos");
  f.harness.nativeIdle();
  f.harness.setConfig({ provider: "deepseek" });
  await f.providerVoice();
  const client = f.harness.connect("test-key");
  client.speechStarted = () => false;
  const turn = new AbortController();
  client.turn = turn;
  const before = f.harness.state().epoch;
  const held = f.harness.holdForInput("Paused · Pointer moved");
  const rejected = assert.rejects(held, { name: "AbortError" });
  f.harness.callbacks().begin({ first: true });
  await rejected;
  assert.equal(turn.signal.aborted, true);
  assert(f.harness.state().epoch > before);
  assert.equal(f.harness.state().voice, true);
  assert.equal(f.calls.includes("speech:close"), false);
  f.idle().resolve();
  await new Promise(setImmediate);
  assert.equal(f.harness.state().busy, false);
  f.harness.stop();
});

test("Mac takeover holds remaining actions and returns progress for a fresh model observation", async () => {
  for (const cancel of [false, true]) {
    const f = desktop("macos");
    f.harness.nativeIdle();
    f.harness.setConfig({
      provider: "deepseek",
      autoVisionProvider: "DeepSeek",
      dryRun: false,
    });
    await f.providerVoice();
    let dispatched = 0;
    f.driver.press = () => {
      dispatched++;
      f.driver.typing = () => true;
    };
    const progress = { completed: 0 };
    const task = f.harness.act(
      [
        { action: "press", text: "primary+l" },
        { action: "press", text: "enter" },
      ],
      false,
      true,
      undefined,
      undefined,
      progress,
    );
    for (let i = 0; i < 30 && !f.idle(); i++)
      await new Promise((resolve) => setTimeout(resolve, 10));
    assert(f.idle(), "Expected a held task after physical input");
    assert.equal(dispatched, 1);
    assert.equal(f.harness.state().voice, true);
    if (cancel) {
      const rejected = assert.rejects(task, { name: "AbortError" });
      await f.harness.submit("停止");
      await rejected;
      assert.equal(f.harness.state().voice, false);
    } else {
      f.driver.typing = () => false;
      f.idle().resolve();
      const receipt = JSON.parse(await task);
      assert.equal(receipt.completed, 1);
      assert.equal(receipt.interrupted, true);
      assert.equal(receipt.uncertainStep, null);
      assert.match(receipt.instruction, /fresh screenshot/);
      assert.equal(f.harness.state().voice, true);
      f.harness.stop();
    }
    assert.equal(
      dispatched,
      1,
      "Never replay or continue old coordinates after user input",
    );
  }
});
test("starting IME input preserves a pending question and cancelling rejects it", async () => {
  const f = desktop("input-method");
  const waiting = f.harness.askUser({ question: "选哪个？", options: [] });
  const before = f.calls.filter((v) => v === "interrupt").length;
  f.request("prepare");
  assert(f.harness.questions.pending);
  assert.equal(f.calls.filter((v) => v === "interrupt").length, before);
  f.harness.stop();
  await assert.rejects(waiting, { name: "AbortError" });
});

test("Mac microphone audio is not sent to recognition while the reply is playing", async () => {
  const f = desktop("macos");
  f.harness.nativeIdle();
  await f.providerVoice();
  f.harness.narrator.child = { exitCode: null, kill() {} };
  for (let i = 0; i < 10; i++) f.audio(Buffer.alloc(960));
  await f.harness.drain();
  assert.equal(f.calls.filter((v) => v === "speech:audio").length, 0);
  f.harness.narrator.child = null;
  for (let i = 0; i < 10; i++) f.audio(Buffer.alloc(960));
  await f.harness.drain();
  assert(f.calls.includes("speech:audio"));
  f.harness.stop();
});

test("Mac echo-controlled system narration hears an interruption and retains the first answer audio", async () => {
  const f = desktop("macos");
  f.harness.nativeIdle();
  f.harness.setConfig({ speakQuestions: false });
  await f.providerVoice();
  const answer = f.harness.askUser({
    question: "你想用哪种方式？",
    options: [],
  });
  const controller = new AbortController();
  f.harness.narrator.synthesis = controller;
  const playing = f.harness.narrationPlayback.play(
    { samples: new Float32Array(24000), sampleRate: 24000 },
    controller.signal,
  );
  const interrupted = assert.rejects(playing, { name: "AbortError" });
  f.playbackState({ id: 1, state: "playing", echoControlled: true });
  for (let i = 0; i < 10; i++) f.audio(Buffer.alloc(960));
  await f.harness.drain();
  await interrupted;
  assert.equal(controller.signal.aborted, true);
  assert.equal(f.harness.narrationPlayback.pending, null);
  assert(
    f.events.some(([name, value]) => name === "narrating" && value === false),
  );
  assert(f.calls.includes("speech:audio"));
  assert(f.harness.questions.pending);
  assert.equal(f.harness.state().voice, true);
  f.harness.callbacks().final("用第二种", {});
  assert.equal(await answer, "用第二种");
  f.harness.stop();
});

test("new speech clears residual renderer playback when TTS synthesis has already ended", async () => {
  const f = desktop("macos");
  f.harness.nativeIdle();
  await f.providerVoice();
  f.harness.narrator.synthesis = null;
  const controller = new AbortController();
  const playing = f.harness.narrationPlayback.play(
    { samples: new Float32Array(24000), sampleRate: 24000 },
    controller.signal,
  );
  const interrupted = assert.rejects(playing, { name: "AbortError" });
  assert(f.harness.narrationPlayback.pending);
  for (let i = 0; i < 4; i++) f.audio(Buffer.alloc(960));
  await f.harness.drain();
  await interrupted;
  assert.equal(f.harness.narrationPlayback.pending, null);
  assert(
    f.events.some(([name, value]) => name === "narrating" && value === false),
  );
  f.harness.stop();
});

test("informational answers appear before narration and ordinary action results stay silent", async () => {
  const f = desktop("macos");
  f.harness.nativeIdle();
  f.harness.setConfig({ provider: "deepseek", speechRate: 1.75 });
  await f.providerVoice();
  const spoken = [];
  f.harness.narrator.say = async (text, rate, options) => {
    assert(
      f.events.some(([name, value]) => name === "status" && value === text),
    );
    spoken.push({ text, rate });
    assert.equal(options.language, "zh-CN");
  };
  const client = f.harness.connect("test-key");
  client.done("这是根据当前页面的解释。", { kind: "answer" });
  await new Promise(setImmediate);
  assert.deepEqual(spoken, [{ text: "这是根据当前页面的解释。", rate: 1.75 }]);
  client.done("网页已打开。", { kind: "result" });
  await new Promise(setImmediate);
  assert.equal(spoken.length, 1);
  f.harness.stop();
});

test("missing Chinese narration voice explains the remedy without replacing the model answer", async () => {
  const f = desktop("macos");
  f.harness.nativeIdle();
  f.harness.setConfig({ provider: "deepseek" });
  await f.providerVoice();
  f.harness.narrator.say = async () => {
    throw Object.assign(Error("missing"), {
      code: "SPEECH_VOICE_MISSING",
      locale: "zh-CN",
    });
  };
  const client = f.harness.connect("test-key");
  const reply = "这位作者主要研究量化与模型压缩。";
  client.done(reply, { kind: "answer" });
  await new Promise(setImmediate);
  assert(
    f.events.some(
      ([name, value]) =>
        name === "status" &&
        value.startsWith(reply) &&
        /Chinese system voice|中文系统声音/.test(value),
    ),
  );
  assert.equal(f.harness.state().voice, true);
  f.harness.stop();
});

test("DeepSeek URL actions dispatch only in control mode and invalid later URLs block the batch", async () => {
  const f = desktop();
  f.harness.setConfig({ provider: "deepseek", dryRun: true });
  const steps = [{ action: "open_url", text: "https://scholar.google.com/" }];
  const preview = await f.harness.act(steps);
  assert.match(preview, /预览|Preview/);
  assert.equal(
    f.calls.some((c) => c.startsWith("open-url:")),
    false,
  );
  f.harness.setConfig({ dryRun: false });
  await assert.rejects(
    f.harness.act([...steps, { action: "open_url", text: "file:///secret" }]),
  );
  assert.equal(
    f.calls.some((c) => c.startsWith("open-url:")),
    false,
  );
  await f.harness.act(steps);
  assert.deepEqual(
    f.calls.filter((c) => c.startsWith("open-url:")),
    ["open-url:https://scholar.google.com/"],
  );
});

test("global shortcut changes register and persist independently of model credentials", () => {
  const f = desktop();
  f.harness.nativeIdle();
  let saved = f.invoke("saveGeneral", { voiceHotkey: "Cmd+Shift+R" });
  assert.equal(saved.voiceHotkey, "shift+meta+r");
  assert.equal(f.writes.at(-1).voiceHotkey, "shift+meta+r");
  assert.ok(f.calls.includes("register:Shift+Super+R"));
  f.invoke("captureVoiceHotkey", true);
  assert.equal(f.calls.at(-1), "release:Shift+Super+R");
  f.invoke("captureVoiceHotkey", false);
  assert.equal(f.calls.at(-1), "register:Shift+Super+R");
  f.blockedHotkeys.add("Control+Shift+S");
  assert.throws(
    () => f.invoke("saveGeneral", { voiceHotkey: "Ctrl+Shift+S" }),
    /in use/,
  );
  assert.equal(f.harness.hotkey(), "shift+meta+r");
  assert.equal(f.writes.at(-1).voiceHotkey, "shift+meta+r");
  saved = f.invoke("saveGeneral", { voiceHotkey: "" });
  assert.equal(saved.voiceHotkey, "");
  assert.equal(f.writes.at(-1).voiceHotkey, "");
  assert.throws(() =>
    f.invoke("captureVoiceHotkey", true, { sender: {}, senderFrame: {} }),
  );
});
