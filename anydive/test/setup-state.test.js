const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const {
  saveConfig,
  savePermissionKey,
  credentials,
  readKey,
  defaults,
  modelSettings,
} = require("../app/providers");
const { connectionKeys, rememberedKey } = require("../app/key-selection");
const {
  voiceInput,
  inputMethod,
  inputMethodName,
  inputMethodReview,
} = require("../app/voice-input");
const { translate } = require("../app/i18n");
const { saveVoiceSettings } = require("../app/voice-settings");

function setup({
  page = "Connection",
  voice = "macos",
  failPermission = false,
  failKeySave = false,
  initialConfig = {},
  checkResult,
  voiceSavePending,
  startSpeech = async () => true,
} = {}) {
  const elements = new Map();
  const $ = (id) => {
    if (!elements.has(id))
      elements.set(id, {
        value: "",
        checked: false,
        hidden: false,
        disabled: false,
        textContent: "",
        classList: { toggle() {} },
        setAttribute() {},
        replaceChildren(...options) {
          this.options = options;
          this.value = options[0]?.value || "";
        },
        add(option) {
          this.options.push(option);
        },
        removeAttribute() {},
        append() {},
        scrollIntoView() {},
        focus() {},
      });
    return elements.get(id);
  };
  let config = structuredClone(initialConfig);
  const calls = [];
  const storage = {
    isEncryptionAvailable: () => true,
    encryptString: (s) => Buffer.from(s).reverse(),
    decryptString: (b) => Buffer.from(b).reverse().toString(),
  };
  const snapshot = () => ({
    provider: config.provider || "custom",
    models: {
      ...modelSettings(config, {}),
      custom: config.models?.custom || "vision-model",
    },
    defaults,
    credentials: credentials(config, {}),
    onboarded: !!config.onboarded,
    locale: config.interfaceLanguage || "en",
    platform: "darwin",
    languages: [{ id: "en", label: "English" }],
    language: "en",
    liveModels: {},
    voiceInput: config.voiceInput || voice,
    macSpeechOnline: config.macSpeechOnline === true,
    macSpeechLanguage: config.macSpeechLanguage || "zh-CN",
    speechModels: { realtime: [], transcription: [] },
    inputMethod: config.inputMethod,
    inputMethodSwitch: config.inputMethodSwitch,
    inputMethodReviews: config.inputMethodReviews?.darwin,
    voiceShortcuts: config.voiceShortcuts?.darwin,
    voiceHotkey: config.voiceHotkey,
    customBaseUrl: config.customBaseUrl || "https://api.example.com/v1",
    permissions: { input: "allow", screen: "ready", mic: "ready" },
  });
  const context = vm.createContext({
    $,
    voiceInput,
    inputMethod,
    inputMethodName,
    inputMethodReview,
    voiceShortcutFromEvent:
      require("../app/voice-input").voiceShortcutFromEvent,
    connectionKeys,
    rememberedKey,
    Intl,
    setTimeout,
    clearTimeout,
    Option: class {
      constructor(text, value) {
        this.text = text;
        this.value = value;
      }
    },
    window: { addEventListener() {} },
    document: { createElement: () => ({}) },
    input: { focus() {} },
    uiLanguage: "en",
    resizeBar() {},
    showMode() {},
    refresh() {},
    beginVoice() {},
    async startVoice(automatic, testing) {
      assert.equal(automatic, false);
      assert.equal(testing, true);
      calls.push("testVoice");
      return startSpeech();
    },
    fail: assert.fail,
    openAIBase: "https://api.openai.com/v1",
    realtimeCredential: () => null,
    normalizeBaseUrl: (value) => value,
    anydive: {
      send(name) {
        calls.push("send:" + name);
      },
      async invoke(name, value) {
        if (name === "settings") return new Promise(() => {});
        calls.push(name + (typeof value === "string" ? ":" + value : ""));
        if (name === "checkKey")
          return checkResult
            ? await checkResult
            : {
                state: "valid",
                checkedAt: new Date().toISOString(),
                httpStatus: 200,
              };
        if (name === "save") {
          config = JSON.parse(
            JSON.stringify(saveConfig(config, value, storage, {}, "darwin")),
          );
          return snapshot();
        }
        if (name === "saveVoice") {
          if (voiceSavePending) await voiceSavePending;
          config = JSON.parse(
            JSON.stringify(saveVoiceSettings(config, value, storage, "darwin")),
          );
          return snapshot();
        }
        if (name === "captureVoiceHotkey") return;
        if (name === "saveGeneral") {
          Object.assign(config, value);
          return snapshot();
        }
        if (name === "macSpeechInfo")
          return { supported: true, locale: value, onDeviceSupported: true };
        if (name === "gatewayModels") return { speech: false, models: [] };
        if (name === "savePermissionKey" || name === "saveKey") {
          if (failKeySave) throw Error("Key store locked");
          const saved = savePermissionKey(config, value, storage, {});
          config = JSON.parse(JSON.stringify(saved.config));
          return { credentials: credentials(config, {}), keyId: saved.keyId };
        }
        if (name === "interfaceLanguage") {
          config.interfaceLanguage = value;
          return;
        }
        if (name === "permissions") {
          if (failPermission && value === "input")
            throw Error("Restart required");
          return snapshot().permissions;
        }
        throw Error("Unexpected request: " + name);
      },
    },
  });
  context.tr = (text, values) => translate(context.uiLanguage, text, values);
  context.setUiLanguage = (locale) => {
    context.uiLanguage = locale;
  };
  context.applyLanguage = () => {};
  vm.runInContext(
    fs.readFileSync(require.resolve("../app/setup"), "utf8") +
      `
    globalThis.harness = {
      initialize(value, initialPage) {
        prefs = value; first = !value.onboarded; page = initialPage;
        choices = [{id: "vision-model"}]; customRoot = value.customBaseUrl; loadKeyProfiles();
      },
      save, desktopPermissions, loadProvider,
      speechTestEvent, stopSpeechTest,
      state: () => ({page, first, locale: prefs.locale, testingSpeech, preparingSpeechTest}),
    };
  `,
    context,
  );
  for (const [id, value] of Object.entries({
    provider: "custom",
    model: "vision-model",
    voiceInput: voice,
    voiceSource: voice,
    baseUrl: "https://api.example.com/v1",
    language: "en",
    interfaceLanguage: "en",
    speechModel: "test-speech",
    macSpeechLanguage: "zh-CN",
  }))
    $(id).value = value;
  $("model").hidden = false;
  $("setupError").hidden = true;
  context.harness.initialize(snapshot(), page);
  if (!Object.keys(initialConfig).length) {
    $("addKey").onclick();
    $("key").value = "test-secret";
  }
  return {
    $,
    calls,
    context,
    harness: context.harness,
    config: () => config,
    key: () => readKey("custom", config, storage, {}),
  };
}

test("model save persists encrypted keys and stays on Model service", async () => {
  const f = setup();
  assert.equal(await f.harness.save(), true);
  assert.equal(f.calls[0], "saveKey");
  assert.ok(f.calls.indexOf("saveKey") < f.calls.indexOf("save"));
  assert.equal(f.calls.includes("permissions"), false);
  assert.equal(f.harness.state().page, "Connection");
  assert.equal(f.key(), "test-secret");
  assert.equal(f.config().onboarded, true);
  assert.equal(f.$("key").value, "");
  assert.equal(f.$("connectionStatus").textContent, "Model settings saved.");
});

test("input-method settings retain separate shortcut and review drafts while switching vendors", async () => {
  const f = setup({ page: "Voice", voice: "input-method" });
  f.$("inputMethodSwitch").checked = true;
  f.$("inputMethod").value = "wechat";
  f.$("inputMethod").onchange();
  f.$("voiceShortcut").value = "Ctrl+Shift+S";
  f.$("voiceShortcut").oninput();
  f.$("inputMethodReview").checked = true;
  f.$("inputMethodReview").onchange();
  f.$("inputMethod").value = "sogou";
  f.$("inputMethod").onchange();
  assert.equal(f.$("voiceShortcut").value, "");
  assert.equal(f.$("inputMethodReview").checked, false);
  f.$("voiceShortcut").value = "F2";
  f.$("voiceShortcut").oninput();
  f.$("inputMethod").value = "wechat";
  f.$("inputMethod").onchange();
  assert.equal(f.$("voiceShortcut").value, "Ctrl+Shift+S");
  assert.equal(f.$("inputMethodReview").checked, true);
  await f.harness.save(true);
  assert.equal(f.config().inputMethodSwitch, true);
  assert.equal(f.config().inputMethodReviews.darwin.wechat, true);
  assert.equal(f.config().voiceShortcuts.darwin.sogou, "f2");
});

test("the Permissions tab also saves a newly entered key", async () => {
  const f = setup();
  await f.$("tabPermissions").onclick();
  assert.ok(f.calls.includes("savePermissionKey"));
  assert.equal(f.calls.includes("save"), false);
  assert.equal(f.harness.state().page, "Permissions");
  assert.equal(f.key(), "test-secret");
});

test("Permissions opens before a key or model is configured, even while Save is disabled", async () => {
  for (const provider of ["api", "custom", "chatgpt", "studio"]) {
    const f = setup();
    f.$("provider").value = provider;
    f.$("key").value = "";
    f.$("model").value = "";
    f.$("save").disabled = true;
    vm.runInContext("choices = []", f.context);
    await f.$("tabPermissions").onclick();
    assert.equal(f.harness.state().page, "Permissions", provider);
    assert.equal(f.$("permissionPage").hidden, false);
    assert.equal(f.$("connectionPage").hidden, true);
    assert.equal(f.$("setupError").hidden, true);
    assert.equal(f.calls.includes("save"), false);
    await f.$("inputPerm").onclick();
    assert.ok(f.calls.includes("permissions:input"));
  }
});

test("Permissions preserves an entered key without requiring a model or valid voice settings", async () => {
  const f = setup();
  f.$("model").value = "";
  f.$("voiceHotkey").value = "invalid-hotkey";
  f.$("save").disabled = true;
  await f.$("tabPermissions").onclick();
  assert.equal(f.harness.state().page, "Permissions");
  assert.equal(f.key(), "test-secret");
  assert.equal(f.config().models, undefined);
  assert.equal(f.config().onboarded, undefined);
  assert.equal(f.$("key").value, "");
  assert.equal(f.$("model").value, "");
  assert.equal(f.$("voiceHotkey").value, "invalid-hotkey");
});

test("the tray permission entry saves edited credentials before requesting access", async () => {
  const f = setup();
  await f.harness.desktopPermissions(true);
  assert.ok(f.calls.includes("savePermissionKey"));
  assert.ok(
    f.calls.indexOf("savePermissionKey") <
      f.calls.indexOf("permissions:desktop"),
  );
  assert.ok(f.calls.includes("permissions:desktop"));
  assert.equal(f.key(), "test-secret");
  assert.equal(!!f.config().onboarded, false);
});

test("key store failures keep the permission page accessible and preserve the draft", async () => {
  const f = setup({ failKeySave: true });
  await f.$("tabPermissions").onclick();
  assert.equal(f.harness.state().page, "Permissions");
  assert.equal(f.$("key").value, "test-secret");
  assert.equal(f.$("permissionKeyStatus").hidden, false);
  assert.match(f.$("permissionKeyStatus").textContent, /could not be saved/);
  await f.$("inputPerm").onclick();
  assert.ok(f.calls.includes("permissions:input"));
  assert.equal(f.$("permissionKeyStatus").hidden, false);
});

test("an empty new-key draft does not block permissions or deselect the saved key", async () => {
  const f = setup();
  await f.harness.save(false, true);
  f.$("provider").value = "api";
  f.$("keyProfile").value = "";
  f.$("key").value = "";
  f.$("keyName").value = "Work";
  await f.$("tabPermissions").onclick();
  assert.equal(f.harness.state().page, "Permissions");
  assert.equal(f.calls.includes("savePermissionKey"), false);
  assert.equal(f.key(), "test-secret");
});

test("failed permission checks preserve saved keys and remain on Permissions", async () => {
  const f = setup({ failPermission: true });
  await f.$("tabPermissions").onclick();
  await f.$("inputPerm").onclick();
  assert.ok(f.calls.includes("permissions:input"));
  assert.equal(f.key(), "test-secret");
  assert.equal(f.harness.state().page, "Permissions");
  assert.equal(f.$("setupError").hidden, false);
});

test("switching the interface to Chinese updates settings immediately and persists it", async () => {
  const f = setup();
  f.$("interfaceLanguage").value = "zh-Hans";
  await f.$("interfaceLanguage").onchange();
  assert.equal(f.config().interfaceLanguage, "zh-Hans");
  assert.equal(f.context.uiLanguage, "zh-Hans");
  assert.equal(f.harness.state().locale, "zh-Hans");
  assert.match(f.$("voiceInputDetail").textContent, /实时字幕.*自动提交/);
  assert.equal(f.$("language").value, "en");
  assert.equal(f.$("key").value, "test-secret");
  assert.equal(f.$("interfaceLanguage").disabled, false);
});

test("Apple online fallback needs an explicit saved choice and survives a checkpoint", async () => {
  const f = setup({ page: "Voice" });
  await f.harness.save(false, true);
  assert.equal(f.config().macSpeechOnline, false);
  f.$("macSpeechOnline").checked = true;
  await f.harness.save(false, true);
  assert.equal(f.config().macSpeechOnline, true);
  assert.equal(f.$("macSpeechOnline").checked, true);
  f.$("macSpeechOnline").checked = false;
  await f.harness.save(false, true);
  assert.equal(f.config().macSpeechOnline, false);
});

test("settings add, switch and remove two keys without replacing the other entry", async () => {
  const f = setup();
  f.$("keyName").value = "Personal";
  await f.harness.save(false, true);
  const first = f.$("keyProfile").value;
  f.$("addKey").onclick();
  f.$("key").value = "second-secret";
  f.$("keyName").value = "Work";
  await f.harness.save(false, true);
  const second = f.$("keyProfile").value;
  assert.notEqual(first, second);
  assert.equal(f.key(), "second-secret");
  f.$("keyProfile").value = first;
  f.$("keyProfile").onchange();
  await f.harness.save(false, true);
  assert.equal(f.key(), "test-secret");
  f.$("keyProfile").value = second;
  f.$("keyProfile").onchange();
  await f.$("remove").onclick();
  assert.equal(f.key(), "test-secret");
  assert.equal(f.config().keyProfiles.custom.length, 1);
  assert.equal(f.config().keyProfiles.custom[0].name, "Personal");
});

test("new key selection requires a key for providers that need authentication", async () => {
  const f = setup();
  f.$("provider").value = "api";
  f.$("key").value = "";
  await f.harness.save(false, true);
  assert.equal(f.calls.includes("save"), false);
  assert.match(f.$("setupError").textContent, /Enter a key/);
});

test("the key editor opens only on Add or Edit and cancel restores the previous selection", async () => {
  const f = setup({ initialConfig: {} });
  f.$("cancelKey").onclick();
  assert.equal(f.$("keyEditor").hidden, true);
  f.$("addKey").onclick();
  assert.equal(f.$("keyEditor").hidden, false);
  assert.equal(f.$("keyName").value, "");
  f.$("key").value = "first";
  await f.harness.save();
  const first = f.$("keyProfile").value;
  assert.equal(f.config().keyProfiles.custom[0].name, "Default");
  assert.equal(f.$("keyEditor").hidden, true);
  f.$("addKey").onclick();
  assert.equal(f.$("key").value, "");
  assert.equal(f.$("keyProfile").value, "");
  assert.equal(await f.harness.save(), false);
  assert.equal(f.key(), "first");
  f.$("cancelKey").onclick();
  assert.equal(f.$("keyProfile").value, first);
  assert.equal(f.$("keyEditor").hidden, true);
});

test("switching models restores their saved keys and switching providers hides the other provider keys", async () => {
  const f = setup();
  f.$("model").value = "model-a";
  await f.harness.save();
  const first = f.$("keyProfile").value;
  f.$("model").value = "model-b";
  f.$("model").oninput();
  assert.equal(f.$("keyProfile").value, first);
  f.$("addKey").onclick();
  f.$("key").value = "second";
  await f.harness.save();
  const second = f.$("keyProfile").value;
  f.$("model").value = "model-a";
  f.$("model").oninput();
  assert.equal(f.$("keyProfile").value, first);
  f.$("model").value = "model-b";
  f.$("model").oninput();
  assert.equal(f.$("keyProfile").value, second);
  f.$("provider").value = "api";
  await f.$("provider").onchange();
  assert.equal(f.$("keyProfile").value, "");
  assert.equal(f.$("keyProfile").options.length, 1);
  assert.equal(f.$("keyEditor").hidden, true);
  f.$("provider").value = "custom";
  await f.$("provider").onchange();
  assert.equal(f.$("keyProfile").value, second);
  await f.$("remove").onclick();
  assert.equal(f.$("keyProfile").value, "");
  assert.match(f.$("keyStatus").textContent, /deleted/);
  const restarted = setup({ initialConfig: f.config() });
  restarted.$("model").value = "model-b";
  restarted.$("model").oninput();
  assert.equal(restarted.$("keyProfile").value, "");
  restarted.$("model").value = "model-a";
  restarted.$("model").oninput();
  assert.equal(restarted.$("keyProfile").value, first);
});

test("a failed immediate deletion keeps the saved key and reports the failure", async () => {
  const seed = setup();
  await seed.harness.save();
  const f = setup({ initialConfig: seed.config(), failKeySave: true });
  const id = f.$("keyProfile").value;
  await f.$("remove").onclick();
  assert.equal(f.$("keyProfile").value, id);
  assert.equal(f.config().keyProfiles.custom.length, 1);
  assert.match(f.$("keyStatus").textContent, /Could not delete/);
  assert.equal(f.$("remove").disabled, false);
});

test("the first permission reminder opens access settings without requiring a model key", async () => {
  const f = setup();
  f.$("key").value = "";
  await f.$("permissionReminderOpen").onclick();
  assert.equal(f.calls.includes("save"), false);
  assert.ok(f.calls.includes("permissions:desktop"));
  assert.equal(f.harness.state().page, "Permissions");
});

test("voice saves without a model or key and preserves unrelated model drafts", async () => {
  const f = setup({ page: "Voice" });
  f.$("model").value = "";
  f.$("key").value = "unsaved-key";
  f.$("voiceHotkey").value = "unfinished shortcut";
  assert.equal(await f.harness.save(), true);
  assert.equal(f.calls.includes("save"), false);
  assert.equal(f.config().onboarded, undefined);
  assert.equal(f.config().voiceInput, "macos");
  assert.equal(f.$("key").value, "unsaved-key");
  assert.equal(f.$("voiceHotkey").value, "unfinished shortcut");
  assert.equal(f.harness.state().page, "Voice");
});

test("model saves preserve unsaved voice language and shortcut drafts", async () => {
  const f = setup();
  f.$("macSpeechLanguage").value = "en-US";
  f.$("voiceShortcut").value = "F2";
  f.$("voiceShortcut").oninput();
  assert.equal(await f.harness.save(), true);
  assert.equal(f.$("macSpeechLanguage").value, "en-US");
  f.$("tabVoice").onclick();
  assert.equal(f.$("voiceShortcut").value, "F2");
  assert.equal(f.config().macSpeechLanguage, undefined);
});

test("the combined Mac page tests speech without saving model drafts and stops on navigation", async (t) => {
  const f = setup();
  t.after(() => f.harness.stopSpeechTest());
  f.$("model").value = "";
  f.$("key").value = "unfinished-model-key";
  await f.$("testVoice").onclick();
  assert.equal(f.harness.state().page, "Connection");
  assert.equal(f.harness.state().testingSpeech, true);
  assert.ok(f.calls.includes("saveVoice"));
  assert.ok(f.calls.includes("testVoice"));
  assert.equal(f.calls.includes("save"), false);
  assert.equal(f.calls.includes("saveKey"), false);
  assert.equal(f.$("key").value, "unfinished-model-key");
  assert.equal(f.config().onboarded, undefined);
  f.harness.speechTestEvent({ type: "caption", text: "partial" });
  assert.equal(f.$("voiceTestCaption").textContent, "partial");
  f.harness.speechTestEvent({ type: "caption", text: "final", final: true });
  assert.match(f.$("voiceTestStatus").textContent, /does not run commands/);
  f.$("tabOptions").onclick();
  assert.ok(f.calls.includes("send:stop"));
  assert.equal(f.harness.state().testingSpeech, false);
  assert.equal(f.$("testVoice").textContent, "Test speech");
  f.harness.speechTestEvent({ type: "caption", text: "late" });
  f.$("tabConnection").onclick();
  f.harness.speechTestEvent({ type: "caption", text: "still late" });
  assert.equal(f.$("voiceTestCaption").textContent, "final");
});

test("leaving and returning during the voice save cannot start an abandoned speech test", async (t) => {
  let finishSave;
  const f = setup({
    voiceSavePending: new Promise((resolve) => {
      finishSave = resolve;
    }),
  });
  t.after(() => f.harness.stopSpeechTest());
  const pending = f.$("testVoice").onclick();
  assert.equal(f.harness.state().preparingSpeechTest, true);
  f.$("tabOptions").onclick();
  f.$("tabConnection").onclick();
  finishSave();
  await pending;
  assert.equal(f.calls.includes("testVoice"), false);
  assert.equal(f.harness.state().testingSpeech, false);
  assert.equal(f.harness.state().preparingSpeechTest, false);
  assert.equal(f.$("testVoice").textContent, "Test speech");
});

test("leaving during microphone startup ignores the late start result", async (t) => {
  let finishStart;
  const f = setup({
    startSpeech: () =>
      new Promise((resolve) => {
        finishStart = resolve;
      }),
  });
  t.after(() => f.harness.stopSpeechTest());
  const pending = f.$("testVoice").onclick();
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(f.calls.includes("testVoice"));
  f.$("tabOptions").onclick();
  const status = f.$("voiceTestStatus").textContent;
  finishStart(true);
  await pending;
  assert.equal(f.harness.state().testingSpeech, false);
  assert.equal(f.harness.state().preparingSpeechTest, false);
  assert.equal(f.$("voiceTestStatus").textContent, status);
  assert.equal(f.$("testVoice").textContent, "Test speech");
});

test("speech test startup errors remain visible on the combined Mac page", async (t) => {
  const f = setup({
    startSpeech: async () => {
      throw Error("Microphone permission denied");
    },
  });
  t.after(() => f.harness.stopSpeechTest());
  await f.$("testVoice").onclick();
  assert.equal(
    f.$("voiceTestStatus").textContent,
    "Microphone permission denied",
  );
  assert.equal(f.harness.state().testingSpeech, false);
  assert.equal(f.harness.state().preparingSpeechTest, false);
  assert.equal(f.$("testVoice").textContent, "Test speech");
});

test("voice options use the saved model service despite an unsaved provider draft", () => {
  const f = setup({ page: "Voice", voice: "provider" });
  f.$("provider").value = "chatgpt";
  f.$("tabVoice").onclick();
  assert.equal(f.$("chatVoice").hidden, true);
  assert.match(f.$("voiceInputDetail").textContent, /OpenAI-compatible API/);
  assert.equal(f.$("voiceTestPanel").hidden, true);
});

test("keys can be saved, renamed, switched and deleted independently of model and voice drafts", async () => {
  const f = setup();
  f.$("model").value = "";
  f.$("voiceHotkey").value = "unfinished";
  await f.harness.save();
  const first = f.$("keyProfile").value;
  assert.equal(f.key(), "test-secret");
  f.$("editKey").onclick();
  f.$("keyName").value = "Renamed";
  await f.harness.save();
  assert.equal(f.config().keyProfiles.custom[0].name, "Renamed");
  f.$("addKey").onclick();
  f.$("key").value = "second";
  await f.harness.save();
  assert.equal(f.key(), "second");
  f.$("keyProfile").value = first;
  f.$("keyProfile").onchange();
  await f.harness.save();
  assert.equal(f.key(), "test-secret");
  await f.$("remove").onclick();
  assert.equal(f.config().keyProfiles.custom.length, 1);
  assert.equal(f.key(), "");
  assert.equal(f.config().onboarded, undefined);
  assert.equal(f.$("model").value, "");
  assert.equal(f.$("voiceHotkey").value, "unfinished");
  assert.equal(f.harness.state().page, "Connection");
});

test("custom keys appear only at their saved URL and can be deleted without changing the live connection", async () => {
  const url = "https://api.example.com/v1",
    old = "https://old.example.com/v1";
  const secret = (base, key) =>
    Buffer.from(base + "\n" + key)
      .reverse()
      .toString("base64");
  const f = setup({
    initialConfig: {
      provider: "custom",
      customBaseUrl: url,
      activeKeys: { custom: "current" },
      keyProfiles: {
        custom: [
          {
            id: "current",
            name: "Current",
            baseUrl: url,
            secret: secret(url, "current-secret"),
          },
          {
            id: "old",
            name: "Old",
            baseUrl: old,
            secret: secret(old, "old-secret"),
          },
        ],
      },
    },
  });
  assert.equal(
    f.$("keyProfile").options.some((o) => o.value === "old"),
    false,
  );
  f.$("key").value = f.$("model").value = "";
  f.$("baseUrl").value = old;
  f.$("baseUrl").oninput();
  assert.equal(f.$("keyProfile").value, "old");
  assert.equal(
    f.$("keyProfile").options.some((o) => o.value === "current"),
    false,
  );
  await f.$("remove").onclick();
  assert.equal(f.config().keyProfiles.custom.length, 1);
  assert.equal(f.config().customBaseUrl, url);
  assert.equal(f.key(), "current-secret");
  assert.equal(f.config().models, undefined);
});

test("saving an incomplete model still persists and checks the key; network failure never discards it", async () => {
  const f = setup({
    checkResult: Promise.resolve({
      state: "network",
      checkedAt: new Date().toISOString(),
    }),
  });
  f.$("model").value = "";
  assert.equal(await f.harness.save(), true);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.key(), "test-secret");
  assert.equal(f.config().onboarded, undefined);
  assert.ok(f.calls.includes("checkKey"));
  assert.match(f.$("keyStatus").textContent, /Could not reach/);
});

test("late validation results cannot label an edited or newly selected key as valid", async () => {
  let finish;
  const f = setup({
    checkResult: new Promise((resolve) => {
      finish = resolve;
    }),
  });
  f.$("model").value = "";
  await f.harness.save();
  assert.match(f.$("keyStatus").textContent, /Checking/);
  f.$("addKey").onclick();
  f.$("key").value = "new-key";
  f.$("key").oninput();
  finish({ state: "valid", checkedAt: new Date().toISOString() });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.$("keyStatus").textContent, "");
  assert.equal(f.key(), "test-secret");
  assert.equal(f.$("key").value, "new-key");
});

test("failed encrypted save preserves the key draft and does not start network validation", async () => {
  const f = setup({ failKeySave: true });
  assert.equal(await f.harness.save(), false);
  assert.equal(f.calls.includes("checkKey"), false);
  assert.equal(f.calls.includes("save"), false);
  assert.equal(f.$("key").value, "test-secret");
});

test("shortcut recorder captures Option chords, cancels cleanly and saves without a model", async () => {
  const f = setup({ page: "Options" });
  f.$("model").value = "";
  const key = (values) => ({
    preventDefault() {},
    stopPropagation() {},
    ...values,
  });
  f.$("voiceHotkey").value = "ctrl+alt+space";
  await f.$("voiceHotkey").onfocus();
  await f
    .$("voiceHotkey")
    .onkeydown(key({ key: "®", code: "KeyR", altKey: true, metaKey: true }));
  assert.equal(f.$("voiceHotkey").value, "alt+meta+r");
  assert.equal(await f.harness.save(), true);
  assert.equal(f.config().voiceHotkey, "alt+meta+r");
  await f.$("voiceHotkey").onclick();
  await f.$("voiceHotkey").onkeydown(key({ key: "Escape" }));
  assert.equal(f.$("voiceHotkey").value, "alt+meta+r");
  await f.$("voiceHotkey").onclick();
  await f.$("voiceHotkey").onkeydown(key({ key: "Backspace" }));
  assert.equal(await f.harness.save(), true);
  assert.equal(f.config().voiceHotkey, "");
});

test("Mac model and speech share one page with independent save actions", async () => {
  const f = setup({
    initialConfig: {
      provider: "custom",
      customBaseUrl: "https://api.example.com/v1",
      models: { custom: "original-model" },
      voiceInput: "macos",
      macSpeechOnline: false,
    },
  });
  f.$("tabConnection").onclick();
  assert.equal(f.$("connectionPage").hidden, false);
  assert.equal(f.$("voicePage").hidden, false);
  assert.equal(f.$("tabVoice").hidden, true);
  assert.equal(f.$("save").hidden, true);
  f.$("model").value = "unfinished-model-draft";
  f.$("macSpeechOnline").checked = true;
  assert.equal(await f.$("saveVoiceSection").onclick(), true);
  assert.equal(f.config().models.custom, "original-model");
  assert.equal(f.config().macSpeechOnline, true);
  f.$("macSpeechOnline").checked = false;
  assert.equal(await f.$("saveConnection").onclick(), true);
  assert.equal(f.config().models.custom, "unfinished-model-draft");
  assert.equal(f.config().macSpeechOnline, true);
  assert.equal(f.$("macSpeechOnline").checked, false);
});
