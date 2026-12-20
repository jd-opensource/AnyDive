const names = {
  deepseek: "DeepSeek",
  chatgpt: "ChatGPT",
  api: "OpenAI",
  gemini: "Google Gemini",
  routerlive: "OpenRouter",
  openrouter: "OpenRouter",
  vercel: "Vercel AI Gateway",
  custom: "OpenAI-compatible API",
  ollama: "Ollama",
  studio: "MonstarX Studio",
  minicpm: "Local live",
};
const descriptions = {
  deepseek:
    "DeepSeek receives typed requests. Vision also sends main display images during tasks, including previews. No audio. Saved keys are encrypted using your system key store.",
  chatgpt:
    "Uses your Codex sign-in and ChatGPT plan limits. Selected screen images and voice clips go to ChatGPT.",
  api: "OpenAI bills Realtime separately from ChatGPT. While listening, audio streams to OpenAI along with selected screen images.",
  gemini:
    "While listening, Google receives mic audio and your primary screen at up to 1 frame/sec, even during silence. Free-tier data may be used to improve Google products.",
  routerlive:
    "While listening, OpenRouter and Google receive mic audio and your primary screen at up to 1 frame/sec, even during silence. Uses your OpenRouter key and credits. Realtime is in alpha.",
  vercel:
    "Gemini 4 Neon Fast uses Vercel’s higher-priced Fast tier. Vercel and the model provider receive prompts and screenshots on demand. Voice uses local Whisper.",
  custom:
    "Choose a model that accepts images and tool calls. Your server receives prompts and screenshots on demand. Whisper keeps microphone audio on this computer.",
  openrouter:
    "OpenRouter bills your API account. Your prompts, screen images and voice clips may go to third-party model providers.",
  ollama:
    "Choose a local vision model. Turn off Ollama cloud features. Whisper runs on this computer for voice commands.",
  studio:
    "Load a vision model in MonstarX Studio, then refresh. Whisper handles spoken commands locally. No API key needed.",
  minicpm:
    "While listening, MiniCPM receives your mic and a screen image every second, even in silence. It writes temporary files on this computer. Replies are read-only. Type built-in commands to act.",
};
const localProviders = ["studio", "minicpm", "ollama"];
let localSpeech = false;
let prefs,
  page,
  generation = 0,
  choices = [],
  remove = false,
  first = false,
  checking = false,
  saving = false;
let keyEditor = "",
  keyBeforeEdit = "",
  keyContext = "";
const tested = new Set();
const settingsPages = {
  Connection: "connectionPage",
  Voice: "voicePage",
  Permissions: "permissionPage",
  Options: "optionsPage",
};
const selected = () => $("provider").value;
const modelId = () =>
  $("model").hidden ? $("modelList").value : $("model").value.trim();
const systemSpeech = () =>
  voiceInput($("voiceInput").value, prefs?.platform) !== "provider";
const chatWhisper = () =>
  !systemSpeech() && selected() === "chatgpt" && $("localVoice").checked;
const cloudAvailable = () =>
  !systemSpeech() &&
  selected() === "custom" &&
  !!realtimeCredential(prefs?.platform, customRoot, prefs?.credentials.api);
const realtimeSpeech = () => cloudAvailable() && $("realtimeSpeech").checked;
const usesWhisper = () =>
  !systemSpeech() &&
  (chatWhisper() ||
    (!realtimeSpeech() &&
      ["studio", "ollama", "vercel", "custom"].includes(selected())));
const languageEntry = () =>
  prefs.languages.find(({ id }) => id === $("language").value);
const speechBlocked = () => usesWhisper() && languageEntry()?.whisper === false;
const canSpeak = () =>
  !systemSpeech() &&
  (realtimeSpeech() ||
    (selected() !== "deepseek" &&
      !speechBlocked() &&
      (chatWhisper()
        ? localSpeech && choices.some((m) => m.id === modelId())
        : choices.some((m) => m.id === modelId() && m.audio) ||
          selected() === "api" ||
          (["ollama", "vercel", "custom"].includes(selected()) &&
            localSpeech))));

let languageNames;
function loadLanguages() {
  languageNames = uiLanguage.startsWith("zh-")
    ? new Intl.DisplayNames(uiLanguage, { type: "language", fallback: "none" })
    : null;
  $("language").replaceChildren(
    new Option(tr("Automatic · Match my request"), "auto"),
    ...prefs.languages.map(({ id, label, native }) => {
      const name = languageNames?.of(id) || label;
      const text = !native || name === native ? name : name + " · " + native;
      return new Option(text, id);
    }),
  );
  $("language").value = prefs.language;
}

function updateLanguage() {
  const entry = languageEntry();
  $("languageHint").hidden = !entry && !usesWhisper();
  $("languageHint").textContent =
    selected() === "minicpm"
      ? tr(
          "MiniCPM handles spoken language itself. This setting applies to built-in text commands.",
        )
      : speechBlocked()
        ? tr(
            "Text only. Whisper can’t transcribe {language}. To speak, choose a connection that supports it.",
            { language: languageNames?.of(entry.id) || entry.label },
          )
        : usesWhisper()
          ? tr(
              "Use multilingual Whisper for speech. Older base.en installs only recognize English.",
            )
          : tr(
              "Applies to commands and replies. Voice support depends on the model.",
            );
  const examples = $("languageExamples");
  examples.hidden = !entry?.examples;
  examples.replaceChildren();
  if (entry?.examples) {
    examples.append(tr("Try "));
    for (const text of entry.examples.slice(0, 2)) {
      const example = document.createElement("bdi");
      example.lang = entry.id;
      example.textContent = "“" + text + "”";
      if (examples.childElementCount) examples.append(tr(" or "));
      examples.append(example);
    }
  }
}
const message = (e) =>
  e.message.replace(/^Error invoking remote method '[^']+': Error: /, "");
function warning(text = "") {
  $("setupError").hidden = !text;
  $("setupError").textContent = text;
  if (text) $("setupError").scrollIntoView({ block: "nearest" });
}
function displayModel(provider, id) {
  $("identity").hidden = !$("settings").hidden;
  if (prefs.platform === "win32") return;
  $("activeModel").title = $("activeModel").textContent =
    (provider === "custom" && prefs.customBaseUrl === openAIBase
      ? "OpenAI"
      : tr(names[provider])) +
    " · " +
    (id || tr("Automatic model"));
}
const combinedSettings = () =>
  prefs?.platform === "darwin" && ["Connection", "Voice"].includes(page);
const speechSettingsPage = () => page === "Voice" || combinedSettings();
function buttons() {
  const combined = combinedSettings();
  $("save").hidden = combined;
  $("connectionActions").hidden = $("voiceActions").hidden = !combined;
  $("saveConnection").disabled = $("saveVoiceSection").disabled =
    checking || saving;
  $("saveConnection").textContent = tr(
    prefs?.credentials[selected()] ? "Save and check" : "Save model settings",
  );
  $("tabVoice").hidden = prefs?.platform === "darwin";
  $("tabConnection").textContent = tr(
    prefs?.platform === "darwin" ? "Models & voice" : "Model service",
  );
  $("save").textContent = tr(
    {
      Connection: prefs?.credentials[selected()]
        ? "Save and check"
        : "Save model settings",
      Voice: "Save voice settings",
      Options: "Save general settings",
      Permissions: "Done",
    }[page] || "Save changes",
  );
  $("secondary").textContent = tr("Close");
  $("secondary").hidden = page === "Permissions";
  $("save").disabled = checking || saving;
  $("secondary").disabled = checking || saving;
  $("checkKey").disabled = checking || saving || keyCheckPending;
  for (const id of ["provider", "baseUrl", "model", "modelList", "remove"])
    $(id).disabled = saving;
  if (prefs) refreshKeyFields();
}

function tabs(name) {
  const wasSpeechPage = speechSettingsPage();
  page = name;
  if (wasSpeechPage && !speechSettingsPage()) stopSpeechTest();
  $("guidePage").hidden = name !== "Guide";
  $("settingsTabs").hidden = $("settingsActions").hidden = name === "Guide";
  for (const [tab, element] of Object.entries(settingsPages)) {
    const shared = combinedSettings() && ["Connection", "Voice"].includes(tab);
    $(element).hidden = !shared && name !== tab;
    $("tab" + tab).setAttribute(
      "aria-pressed",
      String(shared ? tab === "Connection" : name === tab),
    );
  }
  $("settings").scrollTop = 0;
  warning();
  $("setupStatus").textContent = "";
  buttons();
  if (page === "Permissions") refreshPermissions();
  if (speechSettingsPage()) {
    syncVoiceSource();
    refreshVoice();
    if ($("voiceInput").value === "macos") void refreshMacSpeech();
  }
}
for (const tab of Object.keys(settingsPages))
  $("tab" + tab).onclick = () => {
    if (tab === "Permissions") return openPermissions();
    tabs(tab);
  };
function capabilities() {
  const tiers =
    selected() === "chatgpt" && choices.find((m) => m.id === modelId())?.tiers;
  $("speedOptions").hidden = !tiers?.length;
  $("speed").replaceChildren(
    new Option(tr("Use Codex settings"), ""),
    ...(tiers || []).map((t) => new Option(t.name, t.id)),
  );
  if (tiers && tiers.some((t) => t.id === prefs.speed))
    $("speed").value = prefs.speed;
  refreshVoice();
}
function chosenKey() {
  return connectionKeys(
    prefs.credentials[selected()],
    selected(),
    customRoot,
  ).find((entry) => entry.id === $("keyProfile").value);
}
function rememberedKeyId() {
  return rememberedKey(
    prefs.credentials[selected()],
    selected(),
    modelId(),
    customRoot,
  );
}
function keyDraftChanged() {
  const cred = prefs.credentials[selected()];
  const entry = chosenKey();
  return (
    !!cred &&
    !cred.env &&
    (!!$("key").value.trim() ||
      remove ||
      (!!entry &&
        (entry.id !== rememberedKeyId() ||
          (keyEditor === "edit" && $("keyName").value.trim() !== entry.name))))
  );
}
let permissionSave;
let keyCheckTicket = 0,
  keyCheckPending = false;
function invalidateKeyCheck() {
  keyCheckTicket++;
  keyCheckPending = false;
  $("keyStatus").textContent = "";
  $("keyStatus").removeAttribute?.("data-state");
  $("checkKey").disabled = checking || saving;
}
const keyCheckMessages = {
  valid:
    "Key authentication passed. Model access and remaining quota are checked when used.",
  invalid: "Key rejected by the service. Replace it and save again.",
  forbidden:
    "The service denied this check. Check key permissions or regional restrictions; validity is unconfirmed.",
  quota: "The service reports insufficient credit. Check your account balance.",
  limited:
    "The service rate limit was reached. Try again later; validity is unconfirmed.",
  redirect:
    "The endpoint redirects elsewhere. Check the Base URL; the key was not forwarded.",
  unsupported:
    "This service has no supported read-only key check. The key is saved; validity is unconfirmed.",
  unavailable:
    "The service is temporarily unavailable. The key is saved; try again later.",
  unverified:
    "The service responded but did not confirm authentication. The key is saved; validity is unconfirmed.",
  timeout:
    "The check timed out. The key is saved; check your network and try again.",
  network:
    "Could not reach the service. The key is saved; check your network and try again.",
  missing: "No key selected. Add a key if this service requires one.",
};
async function checkSavedKey() {
  if (!prefs.credentials[selected()] || $("key").value.trim() || remove) return;
  const ticket = ++keyCheckTicket,
    provider = selected(),
    profile = $("keyProfile").value;
  keyCheckPending = true;
  $("keyStatus").textContent = tr("Key saved. Checking authentication…");
  $("keyStatus").setAttribute("data-state", "checking");
  if (page === "Connection")
    $("keyStatus").scrollIntoView({ block: "nearest" });
  buttons();
  try {
    const result = await anydive.invoke("checkKey", {
      provider,
      keyId: profile,
      baseUrl: provider === "custom" ? $("baseUrl").value : undefined,
    });
    if (
      ticket !== keyCheckTicket ||
      selected() !== provider ||
      $("keyProfile").value !== profile
    )
      return;
    $("keyStatus").textContent =
      tr(keyCheckMessages[result.state] || keyCheckMessages.unverified) +
      (result.httpStatus ? " (HTTP " + result.httpStatus + ")" : "") +
      " · " +
      new Date(result.checkedAt).toLocaleTimeString();
    $("keyStatus").setAttribute("data-state", result.state);
  } catch (error) {
    if (ticket === keyCheckTicket) {
      $("keyStatus").textContent = tr(
        "Could not check the saved key. Try again.",
      );
      $("keyStatus").setAttribute("data-state", "unverified");
    }
  } finally {
    if (ticket === keyCheckTicket) {
      keyCheckPending = false;
      buttons();
    }
  }
}
$("checkKey").onclick = checkSavedKey;
$("key").oninput = () => {
  invalidateKeyCheck();
  refreshKeyFields();
  buttons();
};
function openPermissions() {
  tabs("Permissions");
  return saveKeyDraft(true);
}
function saveKeyDraft(forPermissions = false) {
  if (permissionSave) return permissionSave;
  if (saving || (forPermissions && !keyDraftChanged())) return;
  const id = selected(),
    ticket = generation,
    deleting = remove;
  saving = true;
  buttons();
  permissionSave = anydive
    .invoke(forPermissions ? "savePermissionKey" : "saveKey", {
      provider: id,
      model: modelId(),
      baseUrl: id === "custom" ? $("baseUrl").value : undefined,
      key: $("key").value.trim(),
      keyId: $("keyProfile").value,
      keyName: keyEditor ? $("keyName").value : undefined,
      remove,
    })
    .then((saved) => {
      prefs.credentials = saved.credentials;
      prefs.autoListen = false;
      if (ticket === generation && selected() === id) {
        $("key").value = "";
        remove = false;
        keyEditor = "";
        loadKeyProfiles(saved.keyId);
      }
      const status = $(forPermissions ? "permissionKeyStatus" : "keyStatus");
      status.textContent = tr(
        deleting
          ? "Key deleted. This change is already saved."
          : "Key changes saved securely. You can finish model setup later.",
      );
      status.hidden = false;
      if (forPermissions) void checkSavedKey();
      return true;
    })
    .catch((error) => {
      const status = $(forPermissions ? "permissionKeyStatus" : "keyStatus");
      status.textContent = tr(
        deleting
          ? "Could not delete the key. It is still saved. {error}"
          : "Key changes could not be saved. They remain in Model service; save them before restarting. {error}",
        { error: tr(message(error)) },
      );
      status.hidden = false;
      return false;
    })
    .finally(() => {
      permissionSave = undefined;
      saving = false;
      buttons();
    });
  return permissionSave;
}
function loadKeyProfiles(preferred) {
  const cred = prefs.credentials[selected()];
  const profiles = connectionKeys(cred, selected(), customRoot);
  const remembered = rememberedKeyId();
  $("keyProfile").replaceChildren(
    new Option(
      tr(
        profiles.length ? "No key selected" : "No saved keys for this service",
      ),
      "",
    ),
    ...profiles.map(
      (entry) =>
        new Option(
          tr(entry.name) +
            (entry.id === remembered ? " · " + tr("Last used") : ""),
          entry.id,
        ),
    ),
  );
  const id = preferred ?? remembered;
  $("keyProfile").value = profiles.some((entry) => entry.id === id) ? id : "";
  keyContext = JSON.stringify([selected(), customRoot, modelId()]);
  if (!keyEditor) $("keyName").value = "";
  refreshKeyFields();
}
function refreshKeyFields() {
  const id = selected(),
    cred = prefs.credentials[id];
  if (!cred) return;
  const fromEnv =
    id === "custom"
      ? customRoot && customRoot === cred.envBaseUrl && "ANYDIVE_CUSTOM_API_KEY"
      : cred.env;
  $("keyEditor").hidden = !keyEditor || !!fromEnv;
  $("keyProfile").disabled = saving || !!fromEnv || !!keyEditor;
  $("addKey").disabled =
    saving || !!fromEnv || (id === "custom" && !customRoot);
  $("addKey").hidden = !!keyEditor;
  $("editKey").hidden = !chosenKey() || !!fromEnv || !!keyEditor;
  $("editKey").disabled = saving;
  $("cancelKey").disabled = saving;
  $("keyName").disabled = saving || !!fromEnv || remove;
  $("key").disabled =
    saving || !!fromEnv || remove || (id === "custom" && !customRoot);
  $("key").placeholder = fromEnv
    ? tr("Using {variable}", { variable: fromEnv })
    : chosenKey()
      ? tr("Leave blank to keep the saved key")
      : id === "custom"
        ? tr("Leave blank if no key is required")
        : tr("Paste an API key");
  $("remove").hidden = !chosenKey() || !!fromEnv || !!keyEditor;
  $("remove").disabled = saving;
  $("checkKey").hidden = (!chosenKey() && !fromEnv) || !!keyEditor || remove;
  $("keyProfileHint").textContent = fromEnv
    ? tr(
        "The environment key is active. Relaunch without that variable to switch saved keys.",
      )
    : tr(
        "Keys belong to this service. Each model remembers its last saved key.",
      );
}
$("keyProfile").onchange = () => {
  invalidateKeyCheck();
  $("keyStatus").textContent = "";
  remove = false;
  $("key").value = "";
  keyEditor = "";
  $("keyName").value = "";
  refreshKeyFields();
  warning();
};
function editKey(mode) {
  if (saving) return;
  invalidateKeyCheck();
  keyBeforeEdit = $("keyProfile").value;
  keyEditor = mode;
  if (mode === "add") $("keyProfile").value = "";
  $("key").value = "";
  $("keyName").value = mode === "edit" ? chosenKey()?.name || "" : "";
  refreshKeyFields();
  $("key").focus();
}
$("addKey").onclick = () => editKey("add");
$("editKey").onclick = () => editKey("edit");
$("cancelKey").onclick = () => {
  if (saving) return;
  keyEditor = "";
  $("key").value = "";
  invalidateKeyCheck();
  loadKeyProfiles(keyBeforeEdit);
};
function restoreModelKey() {
  const context = JSON.stringify([selected(), customRoot, modelId()]);
  if (keyContext === context) return;
  invalidateKeyCheck();
  // Keep a new credential draft while the user fills in its model.
  if (keyEditor) {
    keyContext = context;
    return;
  }
  $("key").value = "";
  remove = false;
  loadKeyProfiles();
}
let customRoot = "";
function updateCustomRoot() {
  const cred = prefs.credentials.custom;
  let root = "";
  let hint = tr("Use HTTPS or a local server. AnyDive adds /chat/completions.");
  try {
    root = normalizeBaseUrl($("baseUrl").value);
    if (prefs.platform === "win32")
      hint = realtimeCredential(prefs.platform, root, prefs.credentials.api)
        ? ""
        : tr("For cloud voice, save a key under OpenAI API · Realtime.");
  } catch (error) {
    if ($("baseUrl").value.trim()) hint = tr(error.message);
  }
  const rootChanged = customRoot !== root;
  if (rootChanged) {
    keyEditor = "";
    $("key").value = "";
    remove = false;
  }
  customRoot = root;
  if (rootChanged) loadKeyProfiles();
  const changed = !!prefs.customBaseUrl && root !== prefs.customBaseUrl;
  if (changed && root)
    hint = tr(
      "Keys stay bound to their saved URL. Choose or add a key for this URL; automatic listening is off.",
    );
  if (root === openAIBase) {
    const protocol =
      prefs.platform === "win32"
        ? "OpenAI Responses API"
        : tr(
            "OpenAI Responses API · Enable Vision in the command bar for desktop actions.",
          );
    hint = changed ? protocol + " " + hint : protocol;
  }
  $("baseHint").textContent = hint;
  refreshKeyFields();
}
$("baseUrl").oninput = () => {
  invalidateKeyCheck();
  warning();
  updateCustomRoot();
  refreshVoice();
};
$("realtimeSpeech").onchange = () => {
  if (realtimeSpeech()) $("autoListen").checked = false;
  refreshVoice();
};
function speechHint() {
  $("speechModelDetail").textContent = prefs.speechModels.realtime.includes(
    $("speechModel").value,
  )
    ? tr(
        "GPT Realtime sends captions in segments. Only the completed transcript controls your task.",
      )
    : tr(
        "Speech is transcribed separately from desktop control. Live captions depend on the selected model.",
      );
}
$("speechModel").onchange = speechHint;
let voiceShortcutDrafts = {};
let inputMethodReviewDrafts = {};
let macSpeechCheck = 0;
async function refreshMacSpeech() {
  if (prefs?.platform !== "darwin" || $("voiceInput").value !== "macos") return;
  const ticket = ++macSpeechCheck,
    locale = $("macSpeechLanguage").value;
  $("macSpeechState").textContent = tr("Checking speech support on this Mac…");
  try {
    const info = await anydive.invoke("macSpeechInfo", locale);
    if (ticket !== macSpeechCheck || locale !== $("macSpeechLanguage").value)
      return;
    const localeNames = new Intl.DisplayNames(uiLanguage, { type: "language" });
    $("macSpeechState").textContent = tr(
      !info.supported
        ? "This Mac does not support this recognition language. Choose another language."
        : !info.onDeviceSupported && !$("macSpeechOnline").checked
          ? "This language needs Apple online recognition on this Mac. Enable it below, or choose another speech source."
          : "Recognition language: {language}. Use Test speech to check the microphone and captions.",
      {
        language:
          localeNames.of(info.locale.replaceAll("_", "-")) || info.locale,
      },
    );
    if (Array.isArray(info.languages)) {
      const names = new Intl.DisplayNames(uiLanguage, { type: "language" });
      const items = [
        ...new Set(["zh-CN", "zh-TW", "zh-HK", "en-US", ...info.languages]),
      ];
      $("macSpeechLanguage").replaceChildren(
        ...items.map((id) => new Option(names.of(id) || id, id)),
        new Option(tr("Use Mac system language"), "auto"),
      );
      $("macSpeechLanguage").value = locale;
    }
  } catch (error) {
    if (ticket === macSpeechCheck)
      $("macSpeechState").textContent = tr(message(error));
  }
}
$("macSpeechLanguage").onchange = refreshMacSpeech;
$("macSpeechOnline").onchange = refreshMacSpeech;
let testingSpeech = false,
  preparingSpeechTest = false,
  speechTestToken,
  speechTestTimer,
  speechTestGeneration = 0,
  testIme;
function stopSpeechTest() {
  speechTestGeneration++;
  clearTimeout(speechTestTimer);
  testIme?.stop();
  if (speechTestToken !== undefined)
    void anydive.invoke("dictation", "cancel", speechTestToken).catch(() => {});
  speechTestToken = undefined;
  if (testingSpeech || preparingSpeechTest) anydive.send("stop", "settings");
  testingSpeech = preparingSpeechTest = false;
  $("testVoice").textContent = tr("Test speech");
  $("voiceTestInput").hidden = true;
}
function resetSpeechTest() {
  if (!preparingSpeechTest) {
    speechTestGeneration++;
    testingSpeech = false;
    testIme?.stop();
    speechTestToken = undefined;
    clearTimeout(speechTestTimer);
    $("testVoice").textContent = tr("Test speech");
    $("voiceTestInput").hidden = true;
  }
}
function speechTestEvent(event) {
  if (!testingSpeech && event.type !== "error") return;
  if (!speechSettingsPage() || $("settings").hidden) return;
  if (event.type === "error") {
    stopSpeechTest();
    $("voiceTestStatus").textContent = event.message;
  } else if (event.type === "caption") {
    $("voiceTestCaption").textContent = event.text;
    $("voiceTestStatus").textContent = tr(
      event.final
        ? "Speech recognized. This test does not run commands."
        : "Receiving speech…",
    );
  } else if (event.message) $("voiceTestStatus").textContent = event.message;
}
$("testVoice").onclick = async () => {
  if (testingSpeech || preparingSpeechTest) {
    stopSpeechTest();
    return;
  }
  const source = $("voiceSource").value;
  // Saving voice settings stops an earlier test. Track this attempt after
  // starting that save so navigation can cancel even while it is pending.
  const saved = save("Voice");
  const attempt = ++speechTestGeneration;
  preparingSpeechTest = true;
  $("testVoice").textContent = tr("Stop test");
  $("voiceTestCaption").textContent = "";
  $("voiceTestStatus").textContent = tr("Starting speech test…");
  try {
    if (
      !(await saved) ||
      attempt !== speechTestGeneration ||
      !speechSettingsPage() ||
      $("settings").hidden ||
      source !== $("voiceSource").value
    ) {
      if (attempt === speechTestGeneration) stopSpeechTest();
      return;
    }
    testingSpeech = true;
    if ($("voiceInput").value === "input-method") {
      const field = $("voiceTestInput");
      field.hidden = false;
      field.value = "";
      const prepared = await anydive.invoke("dictation", "prepare");
      if (attempt !== speechTestGeneration) {
        await anydive.invoke("dictation", "cancel", prepared.token);
        return;
      }
      speechTestToken = prepared.token;
      field.focus();
      testIme ||= new InputMethodListener(field, {
        caption: (text) => speechTestEvent({ type: "caption", text }),
        review: (text) => {
          speechTestEvent({ type: "caption", text, final: true });
        },
        final: (text) => {
          speechTestEvent({ type: "caption", text, final: true });
        },
        stopped: () => {},
      });
      testIme.start({ review: true, activationGraceMs: 15000 });
      const started = await anydive.invoke(
        "dictation",
        "start",
        prepared.token,
      );
      if (attempt !== speechTestGeneration) return;
      $("voiceTestStatus").textContent = tr(
        started
          ? "Speak into the test field. Confirm candidates with Enter; no command will run."
          : "Start voice input from your input method, then return to the test field before speaking. Confirm candidates with Enter; no command will run.",
      );
    } else {
      $("voiceTestInput").hidden = true;
      const started = await startVoice(false, true);
      if (attempt !== speechTestGeneration) return;
      if (!started) {
        stopSpeechTest();
        return;
      }
      $("voiceTestStatus").textContent = tr(
        "Microphone started. Say a sentence and check the captions below.",
      );
    }
    speechTestTimer = setTimeout(() => {
      stopSpeechTest();
      $("voiceTestStatus").textContent = tr(
        $("voiceTestCaption").textContent.trim()
          ? "Speech test finished. No commands were run."
          : "No transcript received. Check microphone access and the selected speech source.",
      );
    }, 30000);
  } catch (error) {
    if (attempt === speechTestGeneration)
      speechTestEvent({ type: "error", message: tr(message(error)) });
  } finally {
    if (attempt === speechTestGeneration) preparingSpeechTest = false;
  }
};
function syncVoiceSource() {
  const mode = $("voiceInput").value,
    method = inputMethod($("inputMethod").value);
  $("voiceSource").value = mode === "input-method" ? method : mode;
}
$("voiceSource").onchange = () => {
  stopSpeechTest();
  $("voiceTestCaption").textContent = "";
  $("voiceTestStatus").textContent = tr(
    "Try speaking here. This test shows captions and never runs commands.",
  );
  const source = $("voiceSource").value;
  if (["macos", "provider"].includes(source)) $("voiceInput").value = source;
  else {
    $("voiceInput").value = "input-method";
    $("inputMethod").value = source;
  }
  loadVoiceShortcut();
  refreshVoice();
  if (source === "macos") void refreshMacSpeech();
};
const voiceShortcutId = () =>
  $("voiceInput").value === "macos"
    ? "macos"
    : inputMethod($("inputMethod").value);
function loadVoiceShortcut() {
  $("voiceShortcut").value = voiceShortcutDrafts[voiceShortcutId()] || "";
  const method = inputMethod($("inputMethod").value);
  $("inputMethodReview").checked = inputMethodReview(
    method,
    inputMethodReviewDrafts,
  );
  $("inputMethodReview").disabled = method === "typeless";
}
$("inputMethodReview").onchange = () => {
  inputMethodReviewDrafts[inputMethod($("inputMethod").value)] =
    $("inputMethodReview").checked;
  refreshVoice();
};
$("voiceShortcut").oninput = () => {
  voiceShortcutDrafts[voiceShortcutId()] = $("voiceShortcut").value.trim();
};
$("voiceInput").onchange = () => {
  loadVoiceShortcut();
  if (systemSpeech()) $("autoListen").checked = false;
  if (selected() === "chatgpt") return checkChatSpeech().finally(buttons);
  refreshVoice();
  buttons();
};
$("inputMethod").onchange = () => {
  loadVoiceShortcut();
  refreshVoice();
};
$("speakReplies").onchange = () => refreshVoice();
$("speakQuestions").onchange = () => refreshVoice();
function refreshVoice() {
  const mac = prefs.platform === "darwin";
  $("speakResultsRow").hidden = mac;
  $("speakQuestionsRow").hidden = !mac;
  $("voiceOutputOptions").hidden = !mac || !$("speakQuestions").checked;
  const mode = $("voiceInput").value;
  $("voiceQuestionNote").hidden =
    prefs.platform !== "darwin" || mode !== "macos";
  const native = mode === "macos";
  const ime = mode === "input-method",
    external = mode !== "provider";
  const service = prefs.provider;
  const cloud =
    !external &&
    service === "custom" &&
    !!realtimeCredential(
      prefs.platform,
      prefs.customBaseUrl,
      prefs.credentials.api,
    );
  $("voiceTestPanel").hidden = !external;
  $("voiceTestInput").hidden = !ime || !testingSpeech;
  $("voiceShortcutRow").hidden = !ime;
  $("macSpeechRow").hidden = !native;
  $("inputMethodRow").hidden = !ime;
  $("inputMethodSwitchRow").hidden =
    prefs.platform !== "darwin" ||
    !["wechat", "sogou", "iflytek", "baidu"].includes($("inputMethod").value);
  $("inputMethodDetail").textContent = tr(
    "Start voice input from your input method. AnyDive shows the text it provides; audio is handled by that input method.",
  );
  $("voiceInputDetail").textContent = tr(
    native
      ? "Start with the microphone. Live captions appear as you speak; pauses submit the sentence. No voice API key needed."
      : ime
        ? $("inputMethodReview").checked
          ? "Review the transcript, then press Send. Start voice again for another instruction."
          : "Confirmed speech is sent after a 1.2-second pause. Editing or leaving the field pauses submission. Start voice again for another instruction."
        : service === "deepseek"
          ? "This model service has no voice input. Choose Mac built-in speech."
          : "Uses the saved model service: {provider}. Save voice settings, then use the microphone in the command bar.",
    { provider: tr(names[service]) },
  );
  $("chatVoice").hidden = external || service !== "chatgpt";
  $("cloudVoice").hidden = !cloud;
  $("speechModelRow").hidden = !cloud || !$("realtimeSpeech").checked;
  if (!$("speechModelRow").hidden) speechHint();
  $("cloudDetail").textContent = tr(
    "Start with the mic. Speaking pauses actions. Speech goes to OpenAI for separately billed transcription.",
  );
  $("voiceOptions").hidden =
    external ||
    service === "deepseek" ||
    !prefs.onboarded ||
    (cloud && $("realtimeSpeech").checked);
  $("autoListen").disabled = !prefs.onboarded;
  $("voiceNote").textContent = tr(
    "Starts the selected model service voice session when AnyDive opens. Audio and screen sharing follow that service's settings.",
  );
  $("micRow").hidden = ime;
  $("micDetail").textContent = tr("Allow voice commands. Optional for typing.");
  // Model-service drafts never select or reset the independent voice source.
  $("notice").textContent = tr(descriptions[selected()]);
  $("capability").textContent = tr(
    prefs.liveModels[selected()] || selected() === "minicpm"
      ? "Live audio + video"
      : "Text + screen",
  );
  if (selected() === "custom") {
    const official = customRoot === openAIBase;
    $("model").placeholder = official ? "gpt-6.1-sol" : "";
    $("keyLabel").textContent = official
      ? tr("{provider} API key", { provider: "OpenAI" })
      : tr("API key (optional)");
  }
  updateLanguage();
  buttons();
}

function populate(list, custom = false, saved = prefs.models[selected()]) {
  choices = list;
  const menu = $("modelList");
  const manual = selected() === "custom";
  $("modelLabel").htmlFor = manual ? "model" : "modelList";
  if (prefs.platform === "win32") {
    $("modelLabel").textContent = tr(manual ? "Vision model" : "Model");
    if (manual) $("model").setAttribute("aria-labelledby", "modelLabel");
    else $("model").removeAttribute("aria-labelledby");
  }
  menu.replaceChildren(
    ...list.map(
      (m) =>
        new Option(
          m.id +
            (m.audio && (!usesWhisper() || chatWhisper())
              ? tr(" · Voice")
              : ""),
          m.id,
        ),
    ),
  );
  if (custom) menu.add(new Option(tr("Custom model…"), "custom"));
  menu.hidden = manual;
  if (list.some((m) => m.id === saved)) menu.value = saved;
  else if (
    custom &&
    saved &&
    (selected() !== "ollama" || !list.length || saved !== prefs.models.ollama)
  )
    menu.value = "custom";
  $("model").value = saved || "";
  $("model").hidden = !manual && menu.value !== "custom";
  restoreModelKey();
  capabilities();
}
$("modelList").onchange = () => {
  $("model").hidden = $("modelList").value !== "custom";
  if (!$("model").hidden) $("model").focus();
  restoreModelKey();
  capabilities();
};
$("model").oninput = () => {
  restoreModelKey();
  capabilities();
};
$("language").onchange = refreshVoice;
let speechCheck = 0;
async function checkChatSpeech() {
  const ticket = ++speechCheck;
  const providerTicket = generation;
  localSpeech = false;
  $("localPanel").hidden = !chatWhisper();
  $("notice").textContent = chatWhisper()
    ? tr(
        "Audio stays on this computer. If Whisper stops, you can still type. ChatGPT plan limits apply to model requests.",
      )
    : tr(descriptions.chatgpt);
  refreshVoice();
  if (!chatWhisper()) return;
  $("localState").textContent = tr("Checking local Whisper…");
  const result = await anydive
    .invoke("gatewayModels", "chatgpt")
    .catch(() => ({ speech: false }));
  if (ticket !== speechCheck || providerTicket !== generation) return;
  localSpeech = result.speech;
  $("localState").textContent = localSpeech
    ? tr("Whisper ready")
    : tr("Text only · Start Whisper to use voice");
  refreshVoice();
}
$("localVoice").onchange = () => {
  $("autoListen").checked = false;
  refreshVoice();
};
async function loadProvider(login = false, detect = false, refresh = false) {
  invalidateKeyCheck();
  const ticket = ++generation;
  $("chooseSetup").disabled = login;
  const id = selected();
  const cred = prefs.credentials[id];
  $("controlOptions").hidden =
    id === "deepseek" || id === "minicpm" || prefs.hypr;
  $("getKey").hidden = !cred || !!cred.env || id === "custom";
  if (!refresh) {
    keyEditor = "";
    remove = false;
    $("key").value = "";
    $("autoListen").disabled = false;
    if (id === "custom") {
      $("baseUrl").value = prefs.customBaseUrl || cred.envBaseUrl;
      updateCustomRoot();
    }
    loadKeyProfiles();
  }
  warning();
  $("customBase").hidden = id !== "custom";
  $("api").hidden = !cred;
  $("plan").hidden = id !== "chatgpt";
  $("chatVoice").hidden = id !== "chatgpt";
  $("localPanel").hidden = !localProviders.includes(id) && !usesWhisper();
  localSpeech = false;
  $("notice").textContent = tr(
    id === "deepseek" && prefs.platform === "win32"
      ? "Desktop tasks include screenshots. No audio. Saved keys are encrypted using your system key store."
      : descriptions[id],
  );
  $("fallback").hidden = true;
  $("login").hidden = true;
  $("account").textContent = login
    ? tr("Finish signing in in your browser…")
    : tr("Checking ChatGPT…");
  if (cred)
    $("keyLabel").textContent =
      id === "custom"
        ? tr("API key (optional)")
        : tr("{provider} API key", { provider: names[id] });
  if (id === "deepseek") {
    populate([{ id: prefs.defaults.deepseek }]);
    return;
  }
  if (prefs.liveModels[id]) {
    populate(prefs.liveModels[id].map((id) => ({ id, audio: true })));
    return;
  }
  if (id === "api") {
    populate(
      [
        { id: "gpt-realtime-2.1", audio: true },
        { id: "gpt-realtime-2.1-mini", audio: true },
        { id: "gpt-realtime", audio: true },
      ],
      true,
    );
    return;
  }
  if (id === "vercel" || id === "custom") {
    $("localState").textContent = tr("Checking local Whisper…");
    if (id === "vercel" || !refresh) populate([]);
    else refreshVoice();
    if (id === "vercel")
      $("modelList").replaceChildren(
        new Option(tr("Loading vision models…"), ""),
      );
    if (prefs.platform === "win32" && id === "custom" && realtimeSpeech())
      return;
    const result = await anydive.invoke("gatewayModels", id);
    if (ticket !== generation) return;
    localSpeech = result.speech;
    $("localState").textContent = localSpeech
      ? tr("Whisper ready")
      : tr("Text only · Start Whisper to use voice");
    if (id === "custom") {
      refreshVoice();
      return;
    }
    if (!result.models.length) {
      warning(
        tr("Couldn’t load the gateway catalog. Check the model ID or refresh."),
      );
    }
    populate(
      result.models.length ? result.models : [{ id: prefs.models.vercel }],
      true,
    );
    return;
  }
  if (localProviders.includes(id)) {
    $("localState").textContent = tr("Checking local services…");
    const keepModel = refresh && id === "ollama";
    if (!keepModel) {
      populate([]);
      $("modelList").replaceChildren(new Option(tr("Looking for models…"), ""));
    }
    const result = await anydive.invoke("localModels", id);
    if (ticket !== generation) return;
    localSpeech = result.speech;
    const mini = id === "minicpm";
    const models =
      mini && !result.error ? [prefs.models.minicpm] : result.models;
    $("localState").textContent =
      tr(result.error) ||
      (mini
        ? tr("Live server ready · On this computer")
        : result.speech
          ? tr("Whisper ready")
          : tr("Text only · Start Whisper to use voice"));
    const picked = keepModel && modelId();
    populate(
      models.map((id) => ({ id, audio: mini || localSpeech })),
      id === "ollama",
      picked || undefined,
    );
    if (!models.length && id !== "ollama")
      $("modelList").replaceChildren(new Option(tr("No model connected"), ""));
    return;
  }
  populate([]);
  $("modelList").add(new Option(tr("Checking available models…"), ""));
  if (id === "chatgpt") checkChatSpeech();
  let list = [],
    reason = "";
  try {
    list =
      id === "chatgpt"
        ? await anydive.invoke("account", login)
        : await anydive.invoke("routerModels");
  } catch (e) {
    reason = tr(message(e));
  }
  if (ticket !== generation) return;
  if (id === "chatgpt") {
    $("chooseSetup").disabled = false;
    if (!list.length && detect) {
      $("provider").value = prefs.fallbackProvider;
      const loading = loadProvider();
      $("fallback").hidden = false;
      $("fallback").textContent = tr(
        "No usable ChatGPT session detected. Enter a key above or select ChatGPT to sign in.",
      );
      await loading;
      return;
    }
    $("account").textContent = list.length
      ? tr("Connected to ChatGPT")
      : reason || tr("Sign in to load your models.");
    $("login").hidden = !!list.length;
    if (!list.length) {
      $("modelList").replaceChildren(new Option(tr("No available models"), ""));
      return;
    }
  }
  if (id === "openrouter" && !list.length) {
    list = [{ id: prefs.defaults.openrouter, audio: true }];
    warning(
      tr("Could not load the OpenRouter catalog. Showing the default model."),
    );
  }
  populate(list);
}
$("rescan").onclick = () =>
  chatWhisper() ? checkChatSpeech() : loadProvider(false, false, true);
$("localGuide").onclick = () =>
  anydive.invoke("localGuide").catch((e) => warning(message(e)));
$("login").onclick = () => loadProvider(true);
$("getKey").onclick = () =>
  anydive.invoke("getKey", selected()).catch((e) => warning(message(e)));
$("provider").onchange = () => loadProvider();
$("remove").onclick = async () => {
  if (saving || !chosenKey()) return;
  invalidateKeyCheck();
  remove = true;
  $("key").value = "";
  await saveKeyDraft();
  remove = false;
  refreshKeyFields();
};
function isReady(name, state) {
  return state === "ready" || (state === "test" && tested.has(name));
}
async function refreshPermissions() {
  const p = await anydive.invoke("permissions");
  prefs.permissions = p;
  const mac = prefs.platform === "darwin";
  $("macAccess").hidden = !mac;
  $("checkAll").hidden = mac;
  if (mac) {
    $("intro").textContent = tr(
      "Enable AnyDive in System Settings → Privacy & Security. Desktop permissions do not request microphone access. Reopen AnyDive if macOS asks.",
    );
    $("desktopPerm").disabled =
      checking ||
      (p.input === "ready" && ["ready", "restricted"].includes(p.screen));
    $("refreshAccess").disabled = checking;
  }
  $("inputName").textContent =
    prefs.platform === "darwin" ? tr("Accessibility") : tr("Desktop control");
  $("inputDetail").textContent = tr(p.detail);
  $("screenDetail").textContent = tr(
    p.screenDetail || "Read your screen to locate controls.",
  );
  for (const name of ["input", "screen", "mic"]) {
    const ready = isReady(name, p[name]);
    const button = $(name + "Perm");
    button.disabled = ready || checking || p[name] === "restricted";
    button.textContent = ready
      ? tr("✓ Ready")
      : p[name] === "settings"
        ? tr("Settings ↗")
        : p[name] === "restricted"
          ? tr("Restricted")
          : p[name] === "help"
            ? tr("Setup ↗")
            : p[name] === "allow"
              ? tr("Allow ↗")
              : tr("Test");
  }
}
async function checkPermission(name) {
  if (prefs.permissions[name] === "help") {
    await anydive.invoke("permissions", "help");
    return;
  }
  if (prefs.platform === "darwin") {
    await anydive.invoke("permissions", name);
    return;
  }
  if (name === "input") {
    await anydive.invoke("permissions", "input");
    return;
  }
  try {
    if (name === "screen" && (await anydive.invoke("testScreen"))) {
      tested.add(name);
      return;
    }
    const sample =
      name === "mic"
        ? await navigator.mediaDevices.getUserMedia({ audio: true })
        : await navigator.mediaDevices.getDisplayMedia({
            video: true,
            audio: false,
          });
    sample.getTracks().forEach((t) => t.stop());
    tested.add(name);
  } catch (e) {
    if (name === "mic" && prefs.platform === "win32")
      await anydive.invoke("permissions", name);
    throw Error(
      tr("{permission} access failed. {error}", {
        permission: tr(name === "mic" ? "Microphone" : "Screen"),
        error: message(e),
      }),
    );
  }
}
async function checkAccess(names) {
  if (permissionSave) await permissionSave;
  if (checking) return;
  checking = true;
  buttons();
  warning();
  $("checkAll").disabled = true;
  for (const tab of Object.keys(settingsPages)) $("tab" + tab).disabled = true;
  const errors = [];
  try {
    await refreshPermissions();
    for (const name of names) {
      if ($("settings").hidden) break;
      if (
        name !== "desktop" &&
        (isReady(name, prefs.permissions[name]) ||
          prefs.permissions[name] === "restricted")
      )
        continue;
      if (prefs.permissions[name] === "help" && names.length > 1) {
        errors.push(
          tr(
            name === "input"
              ? prefs.permissions.detail
              : prefs.permissions.screenDetail,
          ),
        );
        continue;
      }
      try {
        await checkPermission(name);
      } catch (e) {
        errors.push(tr(message(e)));
      }
    }
  } finally {
    checking = false;
    $("checkAll").disabled = false;
    for (const tab of Object.keys(settingsPages))
      $("tab" + tab).disabled = false;
    buttons();
    await refreshPermissions();
    if (errors.length) warning(errors.join(" "));
  }
}
for (const name of ["input", "screen", "mic"])
  $(name + "Perm").onclick = () => checkAccess([name]);
$("desktopPerm").onclick = () => checkAccess(["desktop"]);
$("refreshAccess").onclick = () => checkAccess([]);
$("checkAll").onclick = () =>
  checkAccess(
    systemSpeech() ? ["input", "screen"] : ["input", "screen", "mic"],
  );
window.addEventListener("focus", () => {
  if (page === "Permissions" && !$("settings").hidden && !checking) {
    tested.clear();
    refreshPermissions();
  }
});
function closeSettings() {
  void stopHotkeyRecording();
  stopSpeechTest();
  generation++;
  $("settings").hidden = true;
  $("permissionReminder").hidden = true;
  $("command").hidden = false;
  $("identity").hidden = !prefs?.onboarded;
  $("key").value = "";
  resizeBar();
  input.focus();
}
async function desktopPermissions(request = false, saved) {
  if (checking) return;
  if ($("settings").hidden) await openSettings(saved, false, true);
  else await openPermissions();
  if (request) await checkAccess(["desktop"]);
}
async function openSettings(saved, reconnect = false, permissionsOnly = false) {
  anydive.send("stop", "settings");
  prefs = saved || (await anydive.invoke("settings"));
  tested.clear();
  first = !prefs.onboarded;
  $("permissionKeyStatus").hidden = true;
  $("keyStatus").textContent = "";
  $("connectionSaved").hidden = !(
    first && prefs.credentials[prefs.provider]?.saved
  );
  $("title").textContent = first
    ? tr("Welcome to AnyDive")
    : tr("AnyDive settings");
  $("subtitle").textContent = first
    ? tr(
        "Set up each section separately. You can test speech before adding a model key.",
      )
    : tr("Model service, voice input and permissions have separate settings.");
  $("command").hidden = $("identity").hidden = true;
  $("settings").hidden = false;
  $("shortcut").textContent = prefs.shortcut;
  showMode(prefs.dryRun);
  $("interfaceLanguage").value = prefs.locale;
  $("pointerMode").value = prefs.pointerMode;
  $("appVersion").textContent = "AnyDive " + prefs.version;
  $("provider").value = prefs.provider;
  $("voiceInput").value = voiceInput(prefs.voiceInput, prefs.platform);
  $("macSpeechOnline").checked = prefs.macSpeechOnline === true;
  $("inputMethod").value = inputMethod(prefs.inputMethod);
  if (prefs.platform === "darwin") {
    $("voiceSource").replaceChildren(
      new Option(tr("Mac built-in speech"), "macos"),
      new Option(tr("Model service voice"), "provider"),
    );
  } else {
    $("voiceSource").querySelector('[value="windows"]').hidden =
      prefs.platform !== "win32";
    $("voiceSource").querySelector('[value="macos"]').hidden = true;
  }
  $("macSpeechLanguage").value =
    prefs.macSpeechLanguage || (prefs.locale === "en" ? "auto" : "zh-CN");
  if (prefs.platform !== "win32" && $("inputMethod").value === "windows")
    $("inputMethod").value = "system";
  syncVoiceSource();
  $("inputMethodSwitch").checked = prefs.inputMethodSwitch !== false;
  inputMethodReviewDrafts = { ...prefs.inputMethodReviews };
  voiceShortcutDrafts = { ...prefs.voiceShortcuts };
  loadVoiceShortcut();
  $("voiceHotkey").value = prefs.voiceHotkey ?? "ctrl+alt+space";
  $("voiceHotkeyState").textContent = prefs.voiceHotkeyError
    ? tr(prefs.voiceHotkeyError)
    : "";
  $("localVoice").checked = !!prefs.localVoice;
  $("realtimeSpeech").checked = !!prefs.realtimeSpeech;
  $("speechModel").replaceChildren();
  for (const [group, label] of [
    ["transcription", "Transcription"],
    ["realtime", "GPT Realtime"],
  ]) {
    const section = document.createElement("optgroup");
    section.label = tr(label);
    for (const name of prefs.speechModels[group])
      section.append(new Option(name, name));
    $("speechModel").append(section);
  }
  $("speechModel").value = prefs.speechModel;
  $("speakReplies").checked = prefs.speakReplies === true;
  $("speakQuestions").checked = prefs.speakQuestions !== false;
  $("speechRate").value = String(prefs.speechRate ?? 1.25);
  $("voiceOutput").value = "system";
  $("voiceOutput").hidden = prefs.platform !== "darwin";
  loadLanguages();
  $("preferences").value = prefs.preferences;
  $("slow").checked = prefs.slow;
  $("shareControls").checked = prefs.shareControls === true;
  $("pilotPanel").hidden =
    !["darwin", "win32"].includes(prefs.platform) ||
    !["OpenAI", "Custom gateway"].includes(prefs.visionProvider);
  const gateway = prefs.visionProvider === "Custom gateway";
  const [officialTitle, gatewayTitle] =
    $("pilotPanel").querySelectorAll("summary span");
  officialTitle.hidden = gateway;
  gatewayTitle.hidden = !gateway;
  for (const key of ["Effort", "Tier"])
    $("pilot" + key).closest("label").hidden = gateway;
  for (const key of ["Effort", "Tier", "Speed", "Minutes", "Tokens"]) {
    $("pilot" + key).value = prefs.pilot[key.toLowerCase()];
  }
  const ms = (n) => (n === undefined ? "—" : Math.round(n) + " ms");
  $("pilotStats").textContent =
    prefs.performance
      .map(({ key, count, p50, p95, actions, tokens, last: r, lastVoice: v }) =>
        [
          key + " · " + count + tr(" turns"),
          "P50 " + ms(p50) + " · P95 " + ms(p95),
          tr("Actions per turn ") +
            (actions / count).toFixed(1) +
            tr(" · Total ") +
            tokens +
            " tokens",
          tr("Last turn ") +
            r.transport +
            " · " +
            r.source +
            " · " +
            Math.round(r.bytes / 1024) +
            " KB",
          tr("Startup ") +
            ms(r.startup) +
            tr(" · Client wait ") +
            ms(r.clientWait),
          tr("Capture ") +
            ms(r.capture) +
            tr(" · Frame age ") +
            ms(r.age) +
            tr(" · Encode ") +
            ms(r.encode),
          tr("Connect ") +
            ms(r.connect) +
            tr(" · Write ") +
            ms(r.write) +
            tr(" · First output ") +
            ms(r.first),
          ...(v
            ? [
                tr("Speech ") +
                  ms(v.speechMs) +
                  tr(" · Final transcript ") +
                  ms(v.finalMs),
                tr("Onset ") +
                  ms(v.onsetMs) +
                  tr(" · First caption ") +
                  ms(v.firstCaptionMs),
                tr("Endpoint ") +
                  ms(v.endpointMs) +
                  tr(" · Merge ") +
                  ms(v.mergeMs),
                tr("Segments ") +
                  v.segments +
                  tr(" · Reconnects ") +
                  v.reconnects,
                tr("Speech to submit ") +
                  ms(v.totalMs) +
                  tr(" · Frame offset ") +
                  ms(v.onsetFrameMs),
                tr("Last word to result ") + ms(v.afterSpeechMs),
              ]
            : []),
          ...(r.streamed
            ? [
                tr("First action ") +
                  ms(r.firstAction) +
                  tr(" · Streamed ") +
                  r.streamed,
              ]
            : []),
          tr("Action ready ") +
            ms(r.actionReady) +
            tr(" · Request ") +
            ms(r.response),
          tr("Execution ") +
            ms(r.execution) +
            tr(" · Turn ") +
            ms(r.total) +
            tr(" · Elapsed ") +
            ms(r.task),
          tr("Input ") +
            r.input +
            tr(" · Cached ") +
            r.cached +
            tr(" · Output ") +
            r.output,
          ...(r.cost === undefined
            ? []
            : [
                tr("Estimated standard cost $") +
                  r.cost.toFixed(5) +
                  tr(" (excludes cache write surcharges)"),
              ]),
        ].join("\n"),
      )
      .join("\n\n") || tr("Complete a vision task to see statistics.");
  $("autoListen").checked = prefs.autoListen;
  $("micRow").hidden = permissionsOnly;
  tabs(permissionsOnly ? "Permissions" : "Connection");
  resizeBar();
  if (permissionsOnly) {
    $("title").textContent = tr("Desktop permissions");
    $("subtitle").textContent = "AnyDive";
    $("settingsTabs").hidden =
      $("settingsActions").hidden =
      $("voiceOptions").hidden =
        true;
    return;
  }
  await loadProvider(false, first || reconnect);
}
let hotkeyRecording = false,
  hotkeyRecordingGeneration = 0,
  hotkeyRecordingTimer;
async function stopHotkeyRecording() {
  if (!hotkeyRecording) return true;
  hotkeyRecording = false;
  hotkeyRecordingGeneration++;
  clearTimeout(hotkeyRecordingTimer);
  $("voiceHotkey").removeAttribute("data-recording");
  try {
    await anydive.invoke("captureVoiceHotkey", false);
    return true;
  } catch (error) {
    $("voiceHotkeyState").textContent = tr(message(error));
    return false;
  }
}
async function startHotkeyRecording() {
  if (hotkeyRecording || saving) return;
  hotkeyRecording = true;
  const token = ++hotkeyRecordingGeneration;
  try {
    await anydive.invoke("captureVoiceHotkey", true);
    if (!hotkeyRecording || token !== hotkeyRecordingGeneration) return;
    $("voiceHotkey").setAttribute("data-recording", "true");
    $("voiceHotkeyState").textContent = tr(
      "Press a shortcut now. Backspace clears it; Escape cancels.",
    );
    hotkeyRecordingTimer = setTimeout(() => {
      void stopHotkeyRecording();
      $("voiceHotkeyState").textContent = tr(
        "Recording ended. Click to try again.",
      );
    }, 30000);
  } catch (error) {
    hotkeyRecording = false;
    $("voiceHotkeyState").textContent = tr(message(error));
  }
}
$("voiceHotkey").onfocus = startHotkeyRecording;
$("voiceHotkey").onclick = startHotkeyRecording;
$("voiceHotkey").onblur = stopHotkeyRecording;
window.addEventListener("blur", () => {
  void stopHotkeyRecording();
});
$("voiceHotkey").onkeydown = async (event) => {
  if (event.key === "Tab") {
    await stopHotkeyRecording();
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  if (event.key === "Escape") {
    await stopHotkeyRecording();
    $("voiceHotkeyState").textContent = tr("Shortcut recording cancelled.");
    return;
  }
  if (!hotkeyRecording) return;
  try {
    const clear =
      ["Backspace", "Delete"].includes(event.key) &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.shiftKey &&
      !event.metaKey;
    const value = clear ? "" : voiceShortcutFromEvent(event);
    if (value === undefined) return;
    $("voiceHotkey").value = value;
    if (await stopHotkeyRecording())
      $("voiceHotkeyState").textContent = tr(
        "Shortcut recorded. Save to apply.",
      );
  } catch (error) {
    $("voiceHotkeyState").textContent = tr(message(error));
  }
};

$("back").onclick = closeSettings;
$("gear").onclick = () => openSettings();
function voiceValues() {
  return {
    voiceInput: $("voiceInput").value,
    macSpeechOnline: $("macSpeechOnline").checked,
    macSpeechLanguage: $("macSpeechLanguage").value,
    inputMethod: $("inputMethod").value,
    inputMethodSwitch: $("inputMethodSwitch").checked,
    inputMethodReviews: inputMethodReviewDrafts,
    voiceShortcuts: voiceShortcutDrafts,
    localVoice: $("localVoice").checked,
    realtimeSpeech: $("realtimeSpeech").checked,
    speechModel: $("speechModel").value,
    ...(prefs.platform === "darwin"
      ? {
          speakQuestions: $("speakQuestions").checked,
          speechRate: Number($("speechRate").value),
        }
      : { speakReplies: $("speakReplies").checked }),
    voiceOutput: $("voiceOutput").value,
    autoListen: $("autoListen").checked,
  };
}
async function save(target) {
  if (page === "Guide" || checking || saving) return false;
  if (page === "Permissions") {
    closeSettings();
    return true;
  }
  const section = ["Connection", "Voice"].includes(target) ? target : page,
    id = selected();
  if (["Connection", "Voice"].includes(section)) stopSpeechTest();
  if (section === "Options" && !(await stopHotkeyRecording())) return false;
  warning();
  $("setupStatus").textContent = "";
  if (
    section === "Connection" &&
    keyEditor === "add" &&
    !$("key").value.trim()
  ) {
    warning(tr("Enter a key or cancel adding."));
    return false;
  }
  const changedKey = section === "Connection" && keyDraftChanged();
  const removedKey = remove;
  if (changedKey) {
    if (!(await saveKeyDraft())) return false;
    // Keys are durable even when model setup is incomplete. Deletion must not
    // inadvertently configure another model or select a different saved key.
    if (removedKey || !modelId()) {
      $("setupStatus").textContent = tr(
        "Key changes saved securely. You can finish model setup later.",
      );
      if (!removedKey) void checkSavedKey();
      return true;
    }
  }
  try {
    saving = true;
    buttons();
    let saved;
    if (section === "Voice") {
      saved = await anydive.invoke("saveVoice", voiceValues());
      voiceShortcutDrafts = { ...saved.voiceShortcuts };
    } else if (section === "Options") {
      saved = await anydive.invoke("saveGeneral", {
        voiceHotkey: $("voiceHotkey").value.trim(),
        preferences: $("preferences").value,
        slow: $("slow").checked,
        shareControls:
          !$("controlOptions").hidden && $("shareControls").checked,
        pilot: {
          effort: $("pilotEffort").value,
          tier: $("pilotTier").value,
          speed: $("pilotSpeed").value,
          minutes: Number($("pilotMinutes").value),
          tokens: Number($("pilotTokens").value),
        },
      });
    } else {
      const cred = prefs.credentials[id];
      if (
        id !== "custom" &&
        cred &&
        !cred.env &&
        !chosenKey() &&
        !remove &&
        !$("key").value.trim()
      )
        throw Error(
          tr("Enter your {provider} API key or choose another connection.", {
            provider: names[id],
          }),
        );
      if (!modelId()) throw Error(tr("Choose a model first."));
      saved = await anydive.invoke("save", {
        provider: id,
        model: modelId(),
        baseUrl: id === "custom" ? $("baseUrl").value : undefined,
        key: cred ? $("key").value.trim() : "",
        keyId: cred ? $("keyProfile").value : undefined,
        keyName: cred && keyEditor ? $("keyName").value : undefined,
        remove,
        language: $("language").value,
        speed: $("speed").value,
      });
      $("key").value = "";
      keyEditor = "";
      remove = false;
      $("permissionKeyStatus").hidden = true;
    }
    prefs = saved;
    first = !prefs.onboarded;
    if (section === "Connection") {
      loadKeyProfiles();
      refreshVoice();
      void checkSavedKey();
    }
    if (section === "Voice") {
      loadVoiceShortcut();
    }
    if (section === "Options") {
      $("voiceHotkey").value = saved.voiceHotkey ?? "";
      $("voiceHotkeyState").textContent = tr(
        saved.voiceHotkey
          ? "Voice shortcut saved."
          : "Voice shortcut disabled.",
      );
    }
    applyLanguage(prefs);
    displayModel(prefs.provider, prefs.models[prefs.provider]);
    if (page === section || combinedSettings())
      $(
        combinedSettings()
          ? section === "Voice"
            ? "voiceStatus"
            : "connectionStatus"
          : "setupStatus",
      ).textContent = tr(
        {
          Connection: "Model settings saved.",
          Voice: "Voice settings saved.",
          Options: "General settings saved.",
        }[section],
      );
    return true;
  } catch (error) {
    if (changedKey) void checkSavedKey();
    if (page === section || combinedSettings()) warning(tr(message(error)));
    return false;
  } finally {
    saving = false;
    buttons();
  }
}
$("settings").onsubmit = (event) => {
  event.preventDefault();
  if (testingSpeech && document.activeElement === $("voiceTestInput")) return;
  return save(
    combinedSettings()
      ? document.activeElement?.closest?.("#voicePage")
        ? "Voice"
        : "Connection"
      : undefined,
  );
};
$("saveConnection").onclick = () => save("Connection");
$("saveVoiceSection").onclick = () => save("Voice");
$("secondary").onclick = closeSettings;

async function showPermissionReminder() {
  $("permissionReminder").hidden = false;
  resizeBar();
  await anydive.invoke("permissionReminderSeen");
  prefs.permissionReminder = false;
}
$("permissionReminderDismiss").onclick = () => {
  $("permissionReminder").hidden = true;
  resizeBar();
};
$("permissionReminderOpen").onclick = async () => {
  try {
    await openPermissions();
    $("permissionReminder").hidden = true;
    await checkAccess(["desktop"]);
  } catch (e) {
    warning(message(e));
  }
};
anydive
  .invoke("settings")
  .then(async (saved) => {
    prefs = saved;
    setUiLanguage(saved.locale);
    applyLanguage(saved);
    if (saved.startupAccess) {
      displayModel(saved.provider, saved.models[saved.provider]);
      await desktopPermissions(true, saved);
      return;
    }
    if (!saved.onboarded || saved.permissionReminder) {
      await openSettings(saved);
      if (saved.permissionReminder) await showPermissionReminder();
      return;
    }
    displayModel(saved.provider, saved.models[saved.provider]);
    if (saved.autoListen) await beginVoice(true);
    else if (saved.provider === "chatgpt") anydive.send("warm");
  })
  .catch(fail);

$("pointerMode").onchange = async () => {
  const select = $("pointerMode");
  select.disabled = true;
  try {
    await anydive.invoke("pointerMode", select.value);
    prefs.pointerMode = select.value;
  } catch (e) {
    select.value = prefs.pointerMode;
    warning(message(e));
  } finally {
    select.disabled = false;
  }
};
$("interfaceLanguage").onchange = async () => {
  const select = $("interfaceLanguage");
  select.disabled = true;
  try {
    await anydive.invoke("interfaceLanguage", select.value);
    prefs.locale = select.value;
    setUiLanguage(select.value);
    applyLanguage(prefs);
    const commandLanguage = $("language").value;
    loadLanguages();
    $("language").value = commandLanguage;
    refreshVoice();
    buttons();
    if (page === "Permissions") await refreshPermissions();
  } catch (e) {
    select.value = prefs.locale;
    warning(message(e));
  } finally {
    select.disabled = false;
  }
};

function showMode(preview) {
  $("dryRun").checked = preview;
  $("modeBadge").textContent = tr(preview ? "Preview" : "Control");
  $("modeBadge").classList.toggle("control", !preview);
}
$("modeBadge").onclick = async () => {
  await openSettings();
  tabs("Options");
  $("dryRun").focus();
};
$("dryRun").onchange = async () => {
  const toggle = $("dryRun");
  toggle.disabled = true;
  try {
    await anydive.invoke("dryRun", toggle.checked);
    prefs.dryRun = toggle.checked;
  } catch (e) {
    warning(message(e));
  } finally {
    showMode(prefs.dryRun);
    toggle.disabled = false;
  }
};
