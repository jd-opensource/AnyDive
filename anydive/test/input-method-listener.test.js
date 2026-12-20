const test = require("node:test");
const assert = require("node:assert/strict");
const { InputMethodListener } = require("../app/voice-input");

function fixture(t) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const handlers = {},
    captions = [],
    finals = [],
    stopped = [];
  const review = [];
  const input = {
    value: "",
    ownerDocument: {},
    addEventListener: (name, fn) => {
      handlers[name] = fn;
    },
  };
  input.ownerDocument.activeElement = input;
  const listener = new InputMethodListener(input, {
    caption: (text) => captions.push(text),
    final: (text) => finals.push(text),
    stopped: (why) => stopped.push(why),
    review: (text) => review.push(text),
  });
  listener.start();
  return {
    input,
    listener,
    captions,
    finals,
    stopped,
    review,
    emit: (name, event = {}) => handlers[name]?.(event),
    text(value) {
      input.value = value;
      handlers.input();
    },
    tick: (ms) => t.mock.timers.tick(ms),
  };
}

test("IME marked text produces live replacement captions but never submits before commit", (t) => {
  const f = fixture(t);
  f.emit("compositionstart");
  f.emit("compositionupdate", { data: "打开白" });
  f.emit("compositionupdate", { data: "打开百度" });
  f.tick(10000);
  assert.deepEqual(f.captions, ["打开白", "打开百度"]);
  assert.deepEqual(f.finals, []);
  f.text("打开百度");
  f.emit("compositionend");
  f.tick(0);
  f.tick(1199);
  assert.deepEqual(f.finals, []);
  f.tick(1);
  assert.deepEqual(f.finals, ["打开百度"]);
  f.text("迟到的输入");
  f.tick(2000);
  assert.equal(f.finals.length, 1);
});

test("opening an IME menu before the first text has bounded focus grace", (t) => {
  const f = fixture(t);
  f.listener.start({ activationGraceMs: 15000 });
  f.input.ownerDocument.activeElement = null;
  f.emit("blur");
  f.tick(3000);
  assert.equal(f.listener.active, true);
  f.input.ownerDocument.activeElement = f.input;
  f.emit("focus");
  f.emit("compositionstart");
  f.text("搜狗听写");
  f.emit("compositionend");
  f.tick(0);
  f.tick(1200);
  assert.deepEqual(f.finals, ["搜狗听写"]);
  f.listener.start({ activationGraceMs: 15000 });
  f.input.ownerDocument.activeElement = null;
  f.emit("blur");
  f.tick(15000);
  assert.equal(f.listener.active, false);
  assert.deepEqual(f.stopped, ["activation"]);
});

test("focus grace never survives a composition or receives text in another field", (t) => {
  const f = fixture(t);
  f.listener.start({ activationGraceMs: 15000 });
  f.emit("compositionstart");
  f.emit("blur");
  assert.equal(f.listener.active, false);
  f.listener.start({ activationGraceMs: 15000 });
  f.input.ownerDocument.activeElement = null;
  f.text("后台插入");
  f.tick(2000);
  assert.deepEqual(f.finals, []);
  assert.equal(f.listener.active, false);
});

test("text-tool review accepts insertion and paste for captions without automatic execution", (t) => {
  const f = fixture(t);
  f.listener.start({ review: true });
  f.emit("beforeinput", { inputType: "insertFromPaste" });
  f.text("Typeless 已润色的指令");
  f.tick(1200);
  assert.deepEqual(f.captions, ["Typeless 已润色的指令"]);
  assert.deepEqual(f.review, ["Typeless 已润色的指令"]);
  assert.deepEqual(f.finals, []);
  f.listener.start({ review: true });
  f.emit("beforeinput", { inputType: "insertFromDrop" });
  f.text("拖动不应自动接收");
  f.tick(1200);
  assert.equal(f.review.length, 1);
});

test("IME revisions reset the endpoint and final-only IMEs still submit once", (t) => {
  const f = fixture(t);
  f.text("搜索今天");
  f.tick(1000);
  f.text("搜索明天的天气");
  f.tick(1000);
  assert.equal(f.finals.length, 0);
  f.tick(200);
  assert.deepEqual(f.finals, ["搜索明天的天气"]);
});

test("focus changes and manual editing cancel automatic execution while retaining text", (t) => {
  const f = fixture(t);
  for (const [name, event] of [
    ["blur", {}],
    ["keydown", { key: "x" }],
    ["beforeinput", { inputType: "insertFromPaste" }],
  ]) {
    f.listener.start();
    f.text("不能自动发送");
    f.emit(name, event);
    f.tick(2000);
    assert.equal(f.input.value, "不能自动发送");
    assert.equal(f.finals.length, 0);
  }
});

test("a restarted IME session cannot flush an earlier compositionend timer", (t) => {
  const f = fixture(t);
  f.emit("compositionstart");
  f.text("旧内容");
  f.emit("compositionend");
  f.listener.stop();
  f.input.value = "";
  f.listener.start();
  f.tick(4000);
  assert.equal(f.finals.length, 0);
  f.text("新内容");
  f.tick(1200);
  assert.deepEqual(f.finals, ["新内容"]);
});

test("IME candidate Return and trigger shortcuts do not cancel the listening session", (t) => {
  const f = fixture(t);
  f.emit("keydown", { key: "s", ctrlKey: true, shiftKey: true });
  f.emit("compositionstart");
  f.emit("keydown", { key: "Enter", isComposing: true, keyCode: 229 });
  f.text("候选词");
  f.emit("compositionend");
  f.tick(0);
  f.tick(1200);
  assert.deepEqual(f.finals, ["候选词"]);
});

test("an IME ending composition before its candidate Return still submits once", (t) => {
  const f = fixture(t);
  f.emit("compositionstart");
  f.text("确认后的候选词");
  f.emit("compositionend");
  f.emit("keydown", { key: "Enter", isComposing: false });
  f.tick(0);
  f.tick(1200);
  assert.deepEqual(f.finals, ["确认后的候选词"]);
});

test("input-event-only composition stays provisional until an actual commit", (t) => {
  const f = fixture(t);
  f.input.value = "打开白";
  f.emit("input", { inputType: "insertCompositionText", isComposing: true });
  f.tick(5000);
  f.input.value = "打开百度";
  f.emit("input", { inputType: "insertCompositionText" });
  f.tick(5000);
  assert.deepEqual(f.finals, []);
  assert.deepEqual(f.captions, ["打开白", "打开百度"]);
  f.emit("input", { inputType: "insertFromComposition", isComposing: false });
  f.tick(1200);
  assert.deepEqual(f.finals, ["打开百度"]);
});

test("whole-sentence pasted output becomes a caption for review and cancels a pending auto-send", (t) => {
  const f = fixture(t);
  f.text("旧的中间结果");
  f.tick(1000);
  f.input.value = "整句识别结果";
  // Some text insertion tools omit beforeinput.
  f.emit("input", { inputType: "insertFromPaste" });
  f.tick(1200);
  assert.deepEqual(f.finals, []);
  assert.deepEqual(f.review, ["整句识别结果"]);
  assert.equal(f.captions.at(-1), "整句识别结果");
});

test("key-injected text still has captions but requires explicit review", (t) => {
  const f = fixture(t);
  for (const key of ["h", "i"]) {
    f.emit("keydown", { key });
    f.text(f.input.value + key);
  }
  f.tick(1200);
  assert.deepEqual(f.captions, ["h", "hi"]);
  assert.deepEqual(f.finals, []);
  assert.deepEqual(f.review, ["hi"]);
});
