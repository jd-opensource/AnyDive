const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const {
  CompositionGuard,
  InputMethodListener,
  voiceInput,
  inputMethodName,
  inputMethodReview,
} = require("../app/voice-input");

function bar(t, mode) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const nodes = new Map(),
    calls = [];
  let listener;
  const doc = {
    getElementById(id) {
      if (!nodes.has(id)) {
        const events = new Map();
        nodes.set(id, {
          value: "",
          textContent: "",
          placeholder: "Command",
          hidden: id === "settings",
          ownerDocument: doc,
          dataset: {},
          style: {},
          classList: { toggle() {} },
          children: [],
          replaceChildren() {
            this.children = [];
          },
          append(child) {
            this.children.push(child);
          },
          setAttribute() {},
          focus() {
            doc.activeElement = this;
          },
          addEventListener(name, fn) {
            const list = events.get(name) || [];
            list.push(fn);
            events.set(name, list);
          },
          emit(name, data = {}) {
            for (const fn of events.get(name) || []) fn(data);
          },
        });
      }
      return nodes.get(id);
    },
    querySelector: () => ({ dataset: {} }),
    createElement: () => ({}),
  };
  const context = vm.createContext({
    window: { addEventListener() {} },
    document: doc,
    CompositionGuard,
    InputMethodListener,
    voiceInput,
    inputMethodName,
    inputMethodReview,
    ResizeObserver: class {
      observe() {}
    },
    requestAnimationFrame: (fn) => fn(),
    setTimeout,
    clearTimeout,
    prefs: {
      voiceInput: mode,
      platform: "darwin",
      provider: "custom",
      onboarded: true,
      inputMethod: "wechat",
    },
    tr: (s) => s,
    showMode() {},
    anydive: {
      send: (...args) => calls.push(args),
      on: (_, callback) => {
        listener = callback;
      },
      async invoke(...args) {
        calls.push(args);
        if (args[0] === "voice") return undefined;
        if (args[1] === "prepare") {
          await listener("reset");
          return { mode, token: 9 };
        }
        if (args[1] === "commit") {
          await listener("caption", { text: args[3], final: true });
          return true;
        }
        return true;
      },
    },
  });
  vm.runInContext(
    fs.readFileSync(require.resolve("../app/voice-playback.js"), "utf8") +
      "\n" +
      fs.readFileSync(require.resolve("../app/bar.js"), "utf8"),
    context,
  );
  return {
    calls,
    node: (id) => doc.getElementById(id),
    ui: (...args) => listener(...args),
    start: () => vm.runInContext("beginVoice()", context),
  };
}

test("native/provider caption events replace drafts and retain the finalized sentence in the shared panel", async (t) => {
  const f = bar(t, "macos");
  await f.ui("caption", { text: "打开白", final: false });
  assert.equal(f.node("draft").textContent, "打开白");
  assert.equal(f.node("captions").hidden, false);
  await f.ui("caption", { text: "打开百度", final: false });
  assert.equal(f.node("draft").textContent, "打开百度");
  assert.equal(f.node("spoken").textContent, "");
  await f.ui("caption", { text: "打开百度。", final: true });
  assert.equal(f.node("draft").textContent, "");
  assert.equal(f.node("spoken").textContent, "打开百度。\n");
  await f.start();
  assert.ok(f.calls.some(([name]) => name === "voice"));
  assert.equal(
    f.calls.some(([name]) => name === "dictation"),
    false,
  );
});

test("real renderer IME composition uses the same panel and waits for the authenticated final commit", async (t) => {
  const f = bar(t, "input-method");
  await f.start();
  const input = f.node("prompt");
  input.emit("compositionstart");
  input.emit("compositionupdate", { data: "打开白" });
  assert.equal(f.node("draft").textContent, "打开白");
  input.emit("compositionupdate", { data: "打开百度" });
  assert.equal(f.node("draft").textContent, "打开百度");
  assert.equal(f.node("spoken").textContent, "");
  input.value = "打开百度。";
  input.emit("input");
  input.emit("compositionend");
  t.mock.timers.tick(0);
  t.mock.timers.tick(1200);
  await new Promise(setImmediate);
  assert.deepEqual(
    f.calls.find(([, action]) => action === "commit"),
    ["dictation", "commit", 9, "打开百度。"],
  );
  assert.equal(f.node("draft").textContent, "");
  assert.equal(f.node("spoken").textContent, "打开百度。\n");
  assert.equal(input.value, "");
});

test("renderer stop/reset removes pending input-method submissions and captions", async (t) => {
  const f = bar(t, "input-method");
  await f.start();
  f.node("prompt").value = "迟到指令";
  f.node("prompt").emit("input");
  await f.ui("reset");
  t.mock.timers.tick(2000);
  assert.equal(
    f.calls.some(([, action]) => action === "commit"),
    false,
  );
  assert.equal(f.node("draft").textContent, "");
  assert.equal(f.node("captions").hidden, true);
});

test("question card offers choices without sending or selecting a default answer", async (t) => {
  const f = bar(t, "macos");
  const before = f.calls.length;
  await f.ui("question", {
    question: "保存到哪里？",
    options: ["桌面", "下载"],
  });
  assert.equal(f.node("questionPanel").hidden, false);
  assert.equal(f.node("questionText").textContent, "保存到哪里？");
  assert.equal(f.node("stop").hidden, false);
  assert.equal(f.calls.length, before);
  const options = f.node("questionChoices").children;
  assert.equal(options.length, 2);
  options[1].onclick();
  assert.deepEqual(f.calls.at(-1), ["command", "下载"]);
  assert(options.every((option) => option.disabled));
  await f.ui("question", null);
  assert.equal(f.node("questionPanel").hidden, true);
});
