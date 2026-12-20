const test = require("node:test");
const { migrateVoicePreferences } = require("../app/voice-input");
const assert = require("node:assert/strict");

test("Mac retires third-party input-method voice while keeping Apple and model-service voice", () => {
  for (const method of ["wechat", "sogou", "system", "typeless"]) {
    const original = {
      voiceInput: "input-method",
      inputMethod: method,
      provider: "deepseek",
      models: { deepseek: "deepseek-flash" },
    };
    const migrated = migrateVoicePreferences(original, "darwin");
    assert.equal(migrated.voiceInput, "macos");
    assert.deepEqual(migrated.models, original.models);
    assert.equal(migrateVoicePreferences(original, "win32"), original);
  }
  for (const source of ["macos", "provider"]) {
    const original = { voiceInput: source };
    assert.equal(migrateVoicePreferences(original, "darwin"), original);
  }
});
const {
  saveVoiceSettings,
  macSpeechLanguage,
} = require("../app/voice-settings");

test("voice preferences survive a model-free restart without changing keys or model settings", () => {
  const config = {
    interfaceLanguage: "zh-Hans",
    provider: "api",
    models: { api: "saved-model" },
    keyProfiles: { api: [{ id: "saved", secret: "ciphertext" }] },
    preferences: "existing instructions",
  };
  const before = structuredClone(config);
  const saved = saveVoiceSettings(
    config,
    { voiceInput: "macos", macSpeechOnline: true },
    {},
    "darwin",
  );
  const restart = JSON.parse(JSON.stringify(saved));
  assert.equal(restart.macSpeechLanguage, "zh-CN");
  assert.equal(restart.macSpeechOnline, true);
  assert.deepEqual(restart.keyProfiles, config.keyProfiles);
  assert.deepEqual(restart.models, config.models);
  assert.equal(restart.preferences, config.preferences);
  assert.equal(restart.onboarded, undefined);
  assert.deepEqual(config, before);
});

test("question narration defaults on independently of legacy result reading and survives restart", () => {
  for (const speakReplies of [false, true]) {
    const config = { speakReplies, provider: "deepseek" };
    const first = saveVoiceSettings(config, {}, {}, "darwin");
    assert.equal(first.speakQuestions, true);
    const saved = saveVoiceSettings(
      first,
      { speakQuestions: false },
      {},
      "darwin",
    );
    const restarted = saveVoiceSettings(
      JSON.parse(JSON.stringify(saved)),
      {},
      {},
      "darwin",
    );
    assert.equal(restarted.speakQuestions, false);
    assert.equal(restarted.speakReplies, speakReplies);
    assert.equal(config.speakQuestions, undefined);
  }
  assert.equal(
    saveVoiceSettings({}, {}, {}, "win32").speakQuestions,
    undefined,
  );
});

test("language migration preserves explicit choices and defaults Chinese installations to Mandarin", () => {
  assert.equal(macSpeechLanguage({}), "zh-CN");
  assert.equal(
    macSpeechLanguage({ interfaceLanguage: "zh-Hans", language: "auto" }),
    "zh-CN",
  );
  assert.equal(macSpeechLanguage({ language: "zh-Hant" }), "zh-TW");
  assert.equal(macSpeechLanguage({ interfaceLanguage: "en" }), "auto");
  assert.equal(macSpeechLanguage({ macSpeechLanguage: "en-US" }), "en-US");
});

test("Mac reading speed defaults faster and persists independently of model settings", () => {
  const original = { provider: "deepseek", models: { deepseek: "saved" } };
  const first = saveVoiceSettings(original, {}, {}, "darwin");
  assert.equal(first.speechRate, 1.25);
  const changed = saveVoiceSettings(first, { speechRate: 1.75 }, {}, "darwin");
  const restarted = saveVoiceSettings(
    JSON.parse(JSON.stringify(changed)),
    {},
    {},
    "darwin",
  );
  assert.equal(restarted.speechRate, 1.75);
  assert.deepEqual(restarted.models, original.models);
});

test("voice changes retain other platforms and reject shortcut loops before saving", () => {
  const config = {
    voiceHotkey: "ctrl+alt+space",
    voiceShortcuts: { win32: { wechat: "f2" } },
    inputMethodReviews: { win32: { wechat: true } },
  };
  const saved = saveVoiceSettings(
    config,
    {
      voiceInput: "input-method",
      inputMethod: "wechat",
      voiceShortcuts: { wechat: "F3" },
      inputMethodReviews: { wechat: false },
    },
    {},
    "darwin",
  );
  assert.deepEqual(saved.voiceShortcuts.win32, config.voiceShortcuts.win32);
  assert.equal(saved.voiceShortcuts.darwin.wechat, "f3");
  assert.equal(saved.inputMethodReviews.win32.wechat, true);
  assert.throws(
    () =>
      saveVoiceSettings(
        config,
        { voiceShortcuts: { wechat: "Ctrl+Alt+Space" } },
        {},
        "win32",
      ),
    /triggering a loop/,
  );
  assert.throws(
    () =>
      saveVoiceSettings(config, { macSpeechLanguage: "../bad" }, {}, "darwin"),
    /recognition language/,
  );
});

test("input-method shortcuts cannot collide with the default AnyDive hotkey on old configurations", () => {
  assert.throws(
    () =>
      saveVoiceSettings(
        {},
        { voiceShortcuts: { wechat: "Ctrl+Alt+Space" } },
        {},
        "win32",
      ),
    /triggering a loop/,
  );
  assert.doesNotThrow(() =>
    saveVoiceSettings(
      { voiceHotkey: "" },
      { voiceShortcuts: { wechat: "Ctrl+Alt+Space" } },
      {},
      "darwin",
    ),
  );
});

test("legacy offline voice preferences migrate both speech directions to Mac while retaining model credentials", () => {
  const original = {
    voiceInput: "sherpa",
    voiceOutput: "sherpa",
    autoListen: true,
    provider: "deepseek",
    keyProfiles: { deepseek: [{ id: "saved", secret: "ciphertext" }] },
  };
  const next = migrateVoicePreferences(original, "darwin");
  assert.equal(next.voiceInput, "macos");
  assert.equal(next.voiceOutput, "system");
  assert.equal(next.autoListen, false);
  assert.deepEqual(next.keyProfiles, original.keyProfiles);
});
