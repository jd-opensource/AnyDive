const test = require("node:test");
const assert = require("node:assert/strict");
const { setTimeout: delay } = require("node:timers/promises");
const { voiceInput, CompositionGuard } = require("../app/voice-input");
const { startMacDictation } = require("../app/mac-dictation");

function inputEvents() {
  const listeners = new Map();
  const input = {
    addEventListener: (name, callback) => listeners.set(name, callback),
  };
  return {
    guard: new CompositionGuard(input),
    emit: (name, data = {}) => listeners.get(name)?.(data),
  };
}

test("system voice preferences remain portable and never select an unknown service", () => {
  assert.equal(voiceInput(undefined, "darwin"), "macos");
  assert.equal(voiceInput("macos", "darwin"), "macos");
  for (const platform of ["linux", "win32"])
    assert.equal(voiceInput("macos", platform), "input-method");
  assert.equal(voiceInput("input-method", "darwin"), "input-method");
  assert.equal(voiceInput("constructor", "darwin"), "macos");
});

test("Return commits an IME candidate without submitting the command", async () => {
  const { guard, emit } = inputEvents();
  emit("compositionstart");
  assert.equal(guard.allowsSubmit(), false);
  emit("keydown", { key: "Enter", isComposing: true });
  emit("compositionend");
  assert.equal(guard.allowsSubmit(), false);
  await delay(5);
  assert.equal(guard.allowsSubmit(), false);
  emit("keyup", { key: "Enter" });
  await delay(5);
  emit("keydown", { key: "Enter", isComposing: false });
  assert.equal(guard.allowsSubmit(), true);
});

test("composition ending before Return still cannot submit in the same turn", async () => {
  const { guard, emit } = inputEvents();
  emit("compositionstart");
  emit("compositionend");
  emit("keydown", { key: "Enter", isComposing: false, keyCode: 229 });
  assert.equal(guard.allowsSubmit(), false);
  emit("keyup", { key: "Enter" });
  await delay(5);
  assert.equal(guard.allowsSubmit(), true);
});

test("ordinary typing and committed dictation can be sent explicitly", () => {
  const { guard, emit } = inputEvents();
  emit("keydown", { key: "Enter", isComposing: false });
  assert.equal(guard.allowsSubmit(), true);
});

test("macOS invokes the enabled system-owned Dictation item independent of its title", () => {
  const calls = [];
  const dictation = {
    title: "开始听写…",
    action: "startDictation:",
    enabled: true,
    perform: () => calls.push("dictation"),
  };
  const menus = {
    root: [{ submenu: [{ action: "copy:", perform: assert.fail }, dictation] }],
    items: (menu) => menu,
  };
  assert.equal(startMacDictation(menus), true);
  assert.deepEqual(calls, ["dictation"]);
  dictation.enabled = false;
  assert.equal(startMacDictation(menus), false);
  assert.deepEqual(calls, ["dictation"]);
  assert.equal(startMacDictation({ root: null }), false);
});
