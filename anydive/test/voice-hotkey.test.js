const test = require("node:test");
const assert = require("node:assert/strict");
const { VoiceHotkey } = require("../app/voice-hotkey");
const {
  voiceShortcut,
  dictationShortcut,
  inputMethodReview,
} = require("../app/voice-input");
const { saveConfig } = require("../app/providers");

test("voice shortcut parsing accepts supported chords and rejects bare text and app conflicts", () => {
  assert.equal(voiceShortcut("Command + SHIFT + s"), "shift+meta+s");
  assert.equal(voiceShortcut("F12"), "f12");
  for (const shortcut of [
    "s",
    "Enter",
    "Fn+Fn",
    "Ctrl+Space",
    "Ctrl+Ctrl+S",
    "Meta+unknown",
    "__proto__+s",
  ])
    assert.throws(() => voiceShortcut(shortcut), /shortcut/);
});

test("Windows voice typing defaults to Win+H only on Windows and can be disabled", () => {
  const config = { voiceInput: "input-method", inputMethod: "windows" };
  assert.equal(dictationShortcut(config, "win32"), "meta+h");
  assert.equal(dictationShortcut(config, "darwin"), "");
  assert.equal(
    dictationShortcut(
      { ...config, voiceShortcuts: { win32: { windows: "" } } },
      "win32",
    ),
    "",
  );
});

test("review modes persist independently per input method and OS", () => {
  const form = {
    provider: "custom",
    model: "vision",
    baseUrl: "https://example.com/v1",
    preferences: "",
    inputMethodReviews: { wechat: true, sogou: false, typeless: false },
  };
  const mac = saveConfig({}, form, {}, {}, "darwin");
  const windows = saveConfig(
    mac,
    { ...form, inputMethodReviews: { wechat: false, sogou: true } },
    {},
    {},
    "win32",
  );
  assert.equal(
    inputMethodReview("wechat", windows.inputMethodReviews.darwin),
    true,
  );
  assert.equal(
    inputMethodReview("sogou", windows.inputMethodReviews.darwin),
    false,
  );
  assert.equal(
    inputMethodReview("sogou", windows.inputMethodReviews.win32),
    true,
  );
  assert.equal(
    inputMethodReview("wechat", windows.inputMethodReviews.win32),
    false,
  );
  assert.equal(
    inputMethodReview("typeless", windows.inputMethodReviews.darwin),
    true,
  );
});

test("changing the global hotkey keeps the old binding when another app owns the new one", () => {
  const registered = new Map();
  const invoke = () => {};
  const hotkey = new VoiceHotkey(
    {
      register(key, fn) {
        if (key === "Control+Shift+S") return false;
        registered.set(key, fn);
        return true;
      },
      unregister(key) {
        registered.delete(key);
      },
    },
    invoke,
  );
  hotkey.set("ctrl+alt+space");
  assert.equal(registered.get("Control+Alt+Space"), invoke);
  assert.throws(() => hotkey.set("ctrl+shift+s"), /in use/);
  assert.equal(hotkey.value, "ctrl+alt+space");
  assert.equal(registered.size, 1);
  hotkey.set("F2");
  assert.equal(registered.size, 1);
  assert.equal(registered.get("F2"), invoke);
  hotkey.set("");
  assert.equal(registered.size, 0);
});

test("input method mappings persist per OS and cannot recursively trigger AnyDive", () => {
  const form = {
    provider: "custom",
    model: "vision",
    baseUrl: "https://example.com/v1",
    preferences: "",
    voiceInput: "input-method",
    inputMethod: "wechat",
    voiceShortcuts: { wechat: "Ctrl+Shift+S", sogou: "F2" },
  };
  const mac = saveConfig({}, form, {}, {}, "darwin");
  const windows = saveConfig(
    mac,
    { ...form, voiceShortcuts: { wechat: "Alt+S" } },
    {},
    {},
    "win32",
  );
  assert.equal(dictationShortcut(windows, "darwin"), "ctrl+shift+s");
  assert.equal(dictationShortcut(windows, "win32"), "alt+s");
  assert.equal(
    dictationShortcut({ ...windows, inputMethod: "sogou" }, "darwin"),
    "f2",
  );
  assert.throws(
    () =>
      saveConfig(
        {},
        { ...form, voiceShortcuts: { wechat: "Ctrl+Alt+Space" } },
        {},
        {},
        "win32",
      ),
    /loop/,
  );
});

test("shortcut recording handles Option symbols and Chinese keyboards using physical codes", () => {
  const { voiceShortcutFromEvent } = require("../app/voice-input");
  assert.equal(
    voiceShortcutFromEvent({
      key: "®",
      code: "KeyR",
      altKey: true,
      metaKey: true,
    }),
    "alt+meta+r",
  );
  assert.equal(
    voiceShortcutFromEvent({
      key: "Process",
      code: "KeyS",
      ctrlKey: true,
      shiftKey: true,
    }),
    "ctrl+shift+s",
  );
  assert.equal(voiceShortcutFromEvent({ key: "F2", code: "F2" }), "f2");
  assert.equal(
    voiceShortcutFromEvent({ key: "Alt", code: "AltLeft", altKey: true }),
    undefined,
  );
  assert.throws(
    () => voiceShortcutFromEvent({ key: " ", code: "Space", ctrlKey: true }),
    /reserved/,
  );
  assert.throws(
    () => voiceShortcutFromEvent({ key: "a", code: "KeyA" }),
    /shortcut/,
  );
});

test("recording temporarily releases the active global shortcut and restores it afterwards", () => {
  const bindings = new Map(),
    invoke = () => {};
  const hotkey = new VoiceHotkey(
    {
      register: (key, fn) => {
        bindings.set(key, fn);
        return true;
      },
      unregister: (key) => bindings.delete(key),
    },
    invoke,
  );
  hotkey.set("ctrl+alt+space");
  hotkey.capture(true);
  assert.equal(bindings.size, 0);
  assert.equal(hotkey.value, "ctrl+alt+space");
  hotkey.capture(false);
  assert.equal(bindings.get("Control+Alt+Space"), invoke);
  hotkey.set("Cmd+Shift+R");
  assert.equal(bindings.size, 1);
  assert.equal(bindings.get("Shift+Super+R"), invoke);
});

test("inactive legacy Mac input-method mappings do not block the independent voice hotkey", () => {
  const config = saveConfig(
    {},
    {
      provider: "custom",
      model: "vision",
      baseUrl: "https://example.com/v1",
      preferences: "",
      voiceInput: "macos",
      voiceHotkey: "Cmd+Shift+R",
      voiceShortcuts: { wechat: "Cmd+Shift+R" },
    },
    {},
    {},
    "darwin",
  );
  assert.equal(config.voiceHotkey, "shift+meta+r");
  assert.equal(config.voiceInput, "macos");
});
