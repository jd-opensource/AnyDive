const {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  screen,
  desktopCapturer,
  session,
  powerMonitor,
  systemPreferences,
  safeStorage,
  clipboard,
  ClipboardItem,
  nativeImage,
  shell,
  Menu,
  Tray,
} = require("electron");
const narrationPlayback =
  new (require("./narration-playback").NarrationPlayback)((value) =>
    ui("speechAudio", value),
  );
const narrator = new (require("./narrator").Narrator)(
  undefined,
  process.platform,
  (audio, signal) => narrationPlayback.play(audio, signal),
);
const speechContext = new (require("./speech-context").SpeechContext)({
  romanize(text) {
    if (!mac) return [];
    try {
      return require("./mac-speech").macSpeechRomanize?.(text) || [];
    } catch {
      return [];
    }
  },
});
function rememberSpeechTerms(text) {
  if (!mac) return;
  const terms = speechContext.add(text);
  dictation?.speech?.setContext?.(terms);
}
const fs = require("node:fs");
const {
  voiceInput,
  migrateVoicePreferences,
  inputMethod,
  inputMethodName,
  inputMethodReview,
  inputMethodReviews,
  voiceShortcuts,
  voiceShortcut,
  dictationShortcut,
} = require("./voice-input");
const { VoiceHotkey } = require("./voice-hotkey");
const { saveVoiceSettings, macSpeechLanguage } = require("./voice-settings");
const path = require("node:path");
const { applyEnvironment, useExistingStorage } = require("./compatibility");
applyEnvironment(process.env);
useExistingStorage(app);
let macWindow;
const { installed, refresh, launch } = require("./applications");
const { createText } = require("./documents");
const { openWebsite } = require("./web-address");
const { screenFrame } = require("./screen-frame");
const { setTimeout: delay } = require("node:timers/promises");
const {
  languageCatalog,
  languageCode,
  languageInstructions,
  whisperLanguage,
} = require("./languages");
const { plan, describe } = require("./freefall/plan");
const { redact } = require("./freefall/redact");
const { thumbnail, ChangeGate } = require("./freefall/change");
const sample = (frame) => thumbnail(nativeImage, frame);
const { LocalCommands, folders } = require("./commands");
const { DeepSeek, DeepSeekVision } = require("./deepseek");
const Live = require("./realtime");
const { Gemini } = require("./gemini");
const LocalVision = require("./local-vision");
const MiniCPM = require("./minicpm");
const { openAIBase, realtimeCredential } = require("./gateway-url");
const {
  Vercel,
  CustomGateway,
  WindowsGateway,
  OpenAIResponses,
  gatewayModels,
} = require("./vercel");
const { ready, discover, localSetup } = require("./local-services");
const { Subscription, Server } = require("./codex");
const { OpenRouter, catalog } = require("./openrouter");
const {
  availableKey,
  modelSettings,
  credentials,
  readKey,
  keyForCheck,
  encryptedKey,
  visionKeys,
  saveConfig,
  savePermissionKey,
  codexModels,
  liveModels,
  defaults,
} = require("./providers");
const {
  permissions,
  requestMicrophone,
  requestMacDesktop,
  needsPermissionReminder,
} = require("./permissions");
const { compact, BarBounds } = require("./bar-bounds");
const { Visibility, watchActiveWindow } = require("./visibility");
const { Guard, needsReview } = require("./controls/guard");
const { platformAccess } = require("./controls/platform");
const { pointTarget } = require("./controls/map");
const {
  approve,
  patchMatches,
  reviewing,
  reviewCount,
} = require("./controls/review");
const {
  pointerMode,
  usesSmartMovement,
  Reobserve,
  Takeover,
  actionGuard,
  inputReason,
  clickPause,
  watchClicks,
  watchPhysicalMotion,
  movementPause,
  watchMovement,
  alignWindowsPointer,
} = require("./input-guard");
const {
  voicePreferences,
  speechModel,
  speechModels,
} = require("./speech-models");
const { language, translate } = require("./i18n");
let locale = "en";
const tr = (text, values) => translate(locale, text, values);
let visibility;
const provider = () => config.provider || availableKey(config) || "chatgpt";
let auth;
async function account(login) {
  auth?.close("Sign-in cancelled.");
  const client = (auth = new Server());
  try {
    const list = async () =>
      codexModels((await client.request("model/list")).data);
    if (await client.account()) return await list();
    if (!login) return [];
    const { authUrl, loginId } = await client.request("account/login/start", {
      type: "chatgpt",
    });
    const url = new URL(authUrl);
    if (url.origin !== "https://auth.openai.com")
      throw Error("Unexpected sign-in location.");
    await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(Error("Sign-in timed out. Try again.")),
        180000,
      );
      client.onError = (message) => {
        clearTimeout(timer);
        reject(Error(message));
      };
      client.onEvent = ({ method, params }) => {
        if (method !== "account/login/completed" || params.loginId !== loginId)
          return;
        clearTimeout(timer);
        if (params.success) resolve(true);
        else reject(Error("Sign-in was cancelled."));
      };
      shell.openExternal(authUrl).catch((e) => {
        clearTimeout(timer);
        reject(e);
      });
    });
    return await list();
  } finally {
    client.close();
    if (auth === client) auth = null;
  }
}
ipcMain.handle("account", (_, login) => account(login));
const { Capture } = require("./pilot/capture");
const { options: pilotOptions, summary } = require("./pilot/session");
const { destructive } = require("./pilot/dsl");
const shortcuts = new LocalCommands();
const linux = process.platform === "linux";
const driver = linux ? require("./linux").linux() : require("./native");
if (driver.hypr) app.commandLine.appendSwitch("ozone-platform", "x11");
const mac = process.platform === "darwin";
const windows = process.platform === "win32";
const supportsPilot = mac || windows;
const {
  WindowScope,
  WindowCapture,
  validateScope,
} = require("./windows/scope");
const scope = windows ? new WindowScope(screen, desktopCapturer) : null;
const scoped = () => !!scope?.target;
const {
  requestedApp,
  shortcutTarget,
  activateApp,
} = require("./windows/launch");
let bar,
  overlay,
  tray,
  live,
  dictation,
  voice = false,
  busy = false,
  epoch = 0,
  previous,
  escapeTime = 0,
  escapeTimer,
  idleTimer,
  clearMarks,
  stopActiveWatch;
let config = { interfaceLanguage: "zh-Hans" },
  configPath,
  shortcut,
  preparedDictation,
  listeningDictation,
  nativeVoiceStart;
const ui = (name, data) =>
  bar && !bar.isDestroyed() && bar.webContents.send("ui", name, data);
const status = (text) => ui("status", text);
let voiceHotkeyError = "";
const voiceHotkey = new VoiceHotkey(globalShortcut, () => {
  if (reviewing()) return;
  show();
  ui("dictate");
});
const primary = () => screen.getPrimaryDisplay();
const officialOpenAI = () =>
  provider() === "custom" && config.customBaseUrl === openAIBase;
const keys = visionKeys(safeStorage);
const windowsGateway = () =>
  windows && provider() === "custom" && !officialOpenAI();
function speechSource(prefs) {
  return prefs.provider === "custom"
    ? realtimeCredential(
        process.platform,
        prefs.customBaseUrl,
        credentials(prefs).api,
      )
    : null;
}
function configuredSpeech(prefs) {
  const voice = voicePreferences(prefs);
  if (windows && !prefs.speechModel && !prefs.qwen)
    voice.speechModel = speechModel(prefs.models?.api);
  return voice;
}
function preloadKey() {
  if (usingPilot() && officialOpenAI()) void keys.read(config).catch(() => {});
}
const visionProvider = () =>
  officialOpenAI()
    ? "OpenAI"
    : windowsGateway()
      ? "Custom gateway"
      : provider() === "deepseek"
        ? "DeepSeek"
        : null;
// On Windows the target determines what a visual task captures.
// Other platforms retain their per-provider opt-in.
const visionEnabled = () => {
  const recipient = visionProvider();
  return !!recipient && (windows || config.autoVisionProvider === recipient);
};
const visualInput = () => scoped() || visionEnabled();
const autonomous = () => pointerMode(config.pointerMode) === "autonomous";
// Unlike epoch (explicit cancellation), a new display revision only invalidates
// the coordinates of a frame. The next model turn keeps the original task.
let displayRevision = 0;
const usingPilot = () =>
  supportsPilot && provider() === "custom" && visionEnabled();
function visionSettings() {
  const enabled = visionEnabled();
  return {
    visionProvider: visionProvider(),
    visionEnabled: enabled,
    autoInput: enabled,
  };
}
if (!windows)
  ipcMain.handle("vision", async (event, enable) => {
    const recipient = visionProvider();
    if (
      !bar ||
      bar.isDestroyed() ||
      event.sender !== bar.webContents ||
      event.senderFrame !== bar.webContents.mainFrame ||
      !recipient ||
      typeof enable !== "boolean" ||
      busy ||
      reviewing()
    )
      throw Error("Unavailable");
    stop();
    const next = {
      ...config,
      autoVisionProvider: enable ? recipient : null,
    };
    fs.writeFileSync(configPath, JSON.stringify(next), { mode: 0o600 });
    config = next;
    preloadKey();
    return visionSettings();
  });
function checkBar(event) {
  if (
    !bar ||
    bar.isDestroyed() ||
    event.sender !== bar.webContents ||
    event.senderFrame !== bar.webContents.mainFrame ||
    busy ||
    voice ||
    reviewing()
  )
    throw Error("Unavailable");
}
if (windows) {
  ipcMain.handle("windows:apps", (event) => {
    checkBar(event);
    return [...new Set(installed.names.values())]
      .flatMap(
        (entry) =>
          entry?.names.filter((name) => installed.find(name) === entry) || [],
      )
      .sort((a, b) => a.localeCompare(b));
  });
  ipcMain.handle("windows:list", (event) => {
    checkBar(event);
    return scope.list();
  });
  ipcMain.handle("windows:select", (event, id) => {
    checkBar(event);
    stop();
    return scope.select(id);
  });
}
const apiKey = () => readKey(provider(), config, safeStorage);
const guard = new Guard({
  access: platformAccess(),
  bounds: () => {
    if (
      driver.hypr ||
      (mac && !systemPreferences.isTrustedAccessibilityClient(false))
    )
      return null;
    const display = primary();
    if (mac) return display.bounds;
    if (linux && display.scaleFactor !== 1) return null;
    return linux
      ? display.bounds
      : screen.dipToScreenRect(null, display.bounds);
  },
  showLabel: mark,
  sample,
  read: () => media("frame"),
  approve: (proposal) => approve(proposal, tr, locale),
  patchMatches,
});
function openGuide(name) {
  const root = app.isPackaged ? process.resourcesPath : app.getAppPath();
  return shell.openPath(path.join(root, "docs", name));
}
const permissionState = () =>
  permissions(process.platform, systemPreferences, driver.hypr);
ipcMain.handle("pointerMode", (_, mode) => {
  if (mode !== pointerMode(mode)) throw Error("Unknown pointer tolerance.");
  const next = { ...config, pointerMode: mode };
  fs.writeFileSync(configPath, JSON.stringify(next), { mode: 0o600 });
  config = next;
});
const previewing = () => config.dryRun !== false;
ipcMain.handle("interfaceLanguage", (_, value) => {
  if (value !== "en" && value !== "zh-Hans")
    throw Error("Unsupported interface language.");
  const next = { ...config, interfaceLanguage: value };
  fs.writeFileSync(configPath, JSON.stringify(next), { mode: 0o600 });
  config = next;
  if (locale !== value) {
    locale = value;
    updateTrayMenu();
  }
});
ipcMain.handle("dryRun", (event, enabled) => {
  if (
    typeof enabled !== "boolean" ||
    !bar ||
    bar.isDestroyed() ||
    event.sender !== bar.webContents ||
    event.senderFrame !== bar.webContents.mainFrame
  )
    throw Error("Invalid preview preference.");
  stop();
  const next = { ...config, dryRun: enabled };
  fs.writeFileSync(configPath, JSON.stringify(next), { mode: 0o600 });
  config = next;
});
let startupAccess = mac && process.argv.includes("--request-desktop-access");
function settings() {
  const speech = configuredSpeech(config);
  return {
    version: app.getVersion(),
    selectedWindow: scope?.target?.name || "",
    dryRun: previewing(),
    ...visionSettings(),
    pilot: pilotOptions(config.pilot),
    performance: summary(),
    provider: provider(),
    locale,
    fallbackProvider: availableKey(config) || "gemini",
    defaults,
    models: modelSettings(config),
    liveModels,
    credentials: credentials(config),
    speechModels,
    ...speech,
    voiceInput: voiceInput(config.voiceInput, process.platform),
    macSpeechOnline: config.macSpeechOnline === true,
    macSpeechLanguage: macSpeechLanguage(config),
    inputMethod: inputMethod(config.inputMethod),
    inputMethodSwitch: config.inputMethodSwitch !== false,
    inputMethodReviews: inputMethodReviews(
      config.inputMethodReviews?.[process.platform],
    ),
    voiceShortcuts: voiceShortcuts(
      config.voiceShortcuts?.[process.platform],
      process.platform,
    ),
    voiceHotkey: config.voiceHotkey ?? "ctrl+alt+space",
    voiceHotkeyError,
    speakReplies: config.speakReplies === true,
    speakQuestions: config.speakQuestions !== false,
    speechRate: require("./mac-narration").speechRate(config.speechRate),
    voiceOutput: "system",
    customBaseUrl: config.customBaseUrl || "",
    language: languageCode(config.language),
    languages: languageCatalog(),
    preferences: config.preferences || "",
    slow: !!config.slow,
    shareControls: config.shareControls === true,
    pointerMode: pointerMode(config.pointerMode),
    speed: config.speed || "",
    shortcut,
    autoListen:
      voiceInput(config.voiceInput, process.platform) === "provider" &&
      !!config.autoListen &&
      !(speechSource(config) && speech.realtimeSpeech),
    localVoice: !!config.localVoice,
    onboarded: !!config.onboarded,
    platform: process.platform,
    hypr: !!driver.hypr,
    permissions: permissionState(),
    startupAccess,
    permissionReminder: needsPermissionReminder(
      config,
      process.platform,
      permissionState(),
    ),
  };
}
ipcMain.handle("gatewayModels", async (_, id) => {
  const [models, speech] = await Promise.all([
    id === "vercel" ? gatewayModels().catch(() => []) : [],
    ready("whisper").then(
      () => true,
      () => false,
    ),
  ]);
  return { models, speech };
});
let routerList;
ipcMain.handle("routerModels", async () => {
  routerList = await catalog();
  return routerList;
});
const openMicrophone = () =>
  shell.openExternal(
    "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone",
  );
ipcMain.handle("permissions", async (event, action) => {
  if (
    action &&
    (!bar ||
      bar.isDestroyed() ||
      event.sender !== bar.webContents ||
      event.senderFrame !== bar.webContents.mainFrame)
  )
    throw Error("Invalid permission request.");
  if (mac && ["input", "screen", "desktop"].includes(action)) {
    await requestMacDesktop(
      action,
      systemPreferences,
      driver.requestScreen,
      (url) => shell.openExternal(url),
    );
  }
  if (action === "mic" && mac)
    await requestMicrophone(systemPreferences, openMicrophone);
  if (action === "mic" && process.platform === "win32")
    shell.openExternal("ms-settings:privacy-microphone");
  if (action === "help" && linux) openGuide("linux.md");
  const state = permissionState();
  return state;
});
ipcMain.handle("testScreen", async () => {
  if (driver.hypr) {
    const output = await driver.monitor();
    if (!(await driver.screenshot(output.name)).length)
      throw Error("No screen image from grim.");
    return true;
  }
  return false;
});
const layout = new BarBounds();
let showingSettings = false,
  barMode;
function position(height) {
  const bounds = layout.last ? bar.getBounds() : null;
  const area = bounds
    ? screen.getDisplayMatching(bounds).workArea
    : primary().workArea;
  bar.setBounds(layout.place(area, bounds, height, showingSettings, barMode));
}
function show() {
  if (!bar || bar.isDestroyed()) return;
  if (visibility) visibility.parked = false;
  if (!busy || !autonomous()) dictation?.invalidate();
  if (busy && live?.pilot && !autonomous()) {
    live.interrupt();
    finish(tr("Paused · Add instructions or resume"));
  }
  if (!bar.isFocused()) {
    const active = driver.active?.();
    if (!mac || active) previous = active;
  }
  bar.show();
  bar.focus();
  ui("focus");
}
async function release() {
  if (!bar || bar.isDestroyed() || !bar.isFocused()) return;
  if (driver.hypr) {
    await driver.release();
    return;
  }
  if (linux) {
    bar.hide();
    bar.showInactive();
    return;
  }
  bar.blur();
  if (!scoped() && previous) {
    driver.focus?.(previous);
    if (mac) {
      for (let attempt = 0; attempt < 12; attempt++) {
        if (driver.active() === previous) return;
        await delay(25);
      }
      throw Error(
        tr("Could not return to the target app. Select it and try again."),
      );
    }
  }
  if (windows) clearStaleBarFocus();
}
function clearStaleBarFocus() {
  // On Windows Chromium can retain local focus after the foreground HWND
  // changes. Clear that stale focus before arming the takeover checks.
  if (bar.isFocused() && bar.isVisible()) {
    bar.hide();
    bar.showInactive();
  }
}
async function activateScope(token) {
  await scope.activate();
  if (token === epoch) clearStaleBarFocus();
}
function watchEscape() {
  if (!globalShortcut.isRegistered("Escape"))
    globalShortcut.register("Escape", () => {
      const now = Date.now();
      if (now - escapeTime < 1000) {
        stop("");
        bar.hide();
      } else {
        if (live?.pilot || dictation) {
          dictation?.invalidate();
          live?.interrupt();
          finish(tr("Paused · Esc again to close"));
        } else stop("");
        watchEscape();
        clearTimeout(escapeTimer);
        escapeTimer = setTimeout(() => {
          if (!busy && !voice) globalShortcut.unregister("Escape");
        }, 1050);
        status(tr("Paused · Esc again to close"));
      }
      escapeTime = now;
    });
}
const questions = new (require("./questions").Questions)((value, state) => {
  ui(
    "question",
    value ? { ...value, voiceReply: !(voice && !dictation) } : null,
  );
});
async function askUser(value, signal) {
  rememberSpeechTerms(require("./questions").spoken(value));
  guard.reset();
  const answer = questions.ask(value, signal);
  finish("");
  clearTimeout(idleTimer);
  watchEscape();
  if (config.speakQuestions !== false)
    readReply(require("./questions").spoken(value));
  return answer;
}
let speechQuietUntil = 0,
  readingSequence = 0;
function readReply(message, answer = false) {
  const pendingQuestion = questions.pending;
  if (!pendingQuestion && !answer) return;
  if (dictation?.active || dictation?.committed || dictation?.pending) {
    stopReading();
    return;
  }
  // Keep the capture preroll and in-flight VAD frames: the user may already
  // be starting an answer while the first sentence is being synthesized.
  const reading = ++readingSequence;
  const expectedEpoch = epoch;
  ui("narrating", true);
  void Promise.resolve()
    .then(() => {
      if (
        reading !== readingSequence ||
        expectedEpoch !== epoch ||
        questions.pending !== pendingQuestion
      ) {
        return;
      }
      const rate = require("./mac-narration").speechRate(config.speechRate);
      haltReading();
      return narrator.say(message, rate, {
        language: macSpeechLanguage(config),
      });
    })
    .catch((error) => {
      if (reading !== readingSequence) return;
      const missing = error?.code === "SPEECH_VOICE_MISSING";
      const note = missing
        ? /^zh(?:-|$)/.test(error.locale)
          ? "No Chinese system voice is installed. Add a Chinese voice in the speech settings under System Settings → Accessibility, then try again."
          : "No matching system voice is installed. Add a voice for this language in the speech settings under System Settings → Accessibility, then try again."
        : "Could not read the reply aloud. You can read it on screen.";
      status(`${message}\n\n${tr(note)}`);
    })
    .finally(() => {
      if (reading !== readingSequence) return;
      if (narrator.directOutput) speechQuietUntil = performance.now() + 350;
      ui("narrating", false);
    });
}
function haltReading() {
  const playing =
    narrator.blocksMicrophone || narrationPlayback.blocksMicrophone;
  narrator.stop();
  narrationPlayback.stop();
  if (playing) speechQuietUntil = performance.now() + 350;
}
function stopReading() {
  readingSequence++;
  haltReading();
  ui("narrating", false);
}
function cancel() {
  cancelInputHold();
  questions.cancel();
  stopReading();
  preparedDictation = undefined;
  listeningDictation = undefined;
  guard.reset();
  disarm();
  epoch++;
  ui("cancel");
  if (overlay && !overlay.isDestroyed()) {
    overlay.hide();
    overlay.webContents.send("clear");
  }
}
function stop(message = "") {
  dictation?.close();
  dictation = null;
  keys.clear();
  shortcuts.reset();
  clearTimeout(idleTimer);
  clearTimeout(escapeTimer);
  cancel();
  live?.close();
  live = null;
  voice = busy = false;
  visibility?.restore();
  tray?.setToolTip("AnyDive");
  globalShortcut.unregister("Escape");
  ui("reset");
  status(message);
}
function endTask(message) {
  // Apple capture has its own lifetime. Finishing a model turn must not
  // discard the microphone or any next sentence that is already arriving.
  if (
    !mac ||
    !voice ||
    voiceInput(config.voiceInput, process.platform) !== "macos" ||
    !dictation ||
    dictation.closed
  )
    return stop(message);
  const previousClient = live;
  live = null;
  cancel();
  previousClient?.close();
  keys.clear();
  shortcuts.reset();
  finish(message);
  watchEscape();
}
function updateTrayMenu() {
  if (!tray) return;
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: tr("Show AnyDive"), click: show },
      ...(mac
        ? [
            {
              label: tr("Desktop permissions…"),
              click: () => {
                show();
                ui("desktopPermissions");
              },
            },
          ]
        : []),
      { label: tr("Stop"), click: () => stop("") },
      { type: "separator" },
      { label: tr("Quit AnyDive"), click: () => app.quit() },
    ]),
  );
}
function listeningTip() {
  return voiceInput(config.voiceInput, process.platform) === "provider" &&
    (liveModels[provider()] || provider() === "minicpm")
    ? tr("AnyDive · Sharing screen and microphone")
    : tr("AnyDive · Listening");
}
function finish(message) {
  cancelInputHold();
  if (guard.unverified)
    message = tr("No visible change. Check the result before continuing.");
  guard.reset();
  visibility?.restore();
  tray?.setToolTip(voice ? listeningTip() : "AnyDive");
  disarm();
  busy = false;
  status(message);
  ui("busy", false);
  if (!voice) {
    globalShortcut.unregister("Escape");
    ui("release");
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      live?.close();
      live = null;
    }, 90000);
  }
}
const cursor = () =>
  driver.hypr ? driver.cursor() : screen.getCursorScreenPoint();
const takeover = () => inputReason(driver, !autonomous() && bar.isFocused());
let monitor, waitingInput, inputHold;
function cancelInputHold() {
  const held = inputHold;
  inputHold = null;
  held?.controller.abort();
}
function holdForInput(reason, signal) {
  if (inputHold) return inputHold.promise;
  const token = epoch;
  const controller = new AbortController();
  const combined = signal
    ? AbortSignal.any([signal, controller.signal])
    : controller.signal;
  const held = (inputHold = { controller });
  displayRevision++;
  disarm();
  busy = false;
  ui("busy", false);
  status(tr("Paused for your input · Continuing after the pointer settles"));
  held.promise = require("./input-idle")
    .waitForInputIdle({
      signal: combined,
      sample: async () => ({
        point: await cursor(),
        activity: driver.inputActivity?.() ?? driver.clickCount?.() ?? 0,
        held:
          driver.inputHeld?.() || driver.typing?.() || driver.physicalClick?.(),
        blocked:
          showingSettings ||
          bar.isFocused() ||
          reviewing() ||
          !!questions.pending ||
          !!dictation?.pending,
      }),
    })
    .then(() => {
      combined.throwIfAborted();
      if (token !== epoch) throw Error("Cancelled");
      if (inputHold !== held) throw Error("Cancelled");
      inputHold = null;
      displayRevision++;
      busy = true;
      ui("busy", true);
      status(tr("Continuing · Checking the current screen"));
    })
    .finally(() => {
      if (inputHold === held) inputHold = null;
    });
  return held.promise;
}
function disarm() {
  clearInterval(monitor);
  monitor = null;
  const input = waitingInput;
  waitingInput = null;
  return input;
}
function arm() {
  disarm();
  if (inputHold) return;
  const mode = pointerMode(config.pointerMode);
  const moved = watchMovement(mode);
  // Carry the same click baseline into execution, even if the reply
  // arrives before the first timer tick.
  const clicks = watchClicks(driver);
  const physicalMotion = mac ? watchPhysicalMotion(driver) : undefined;
  waitingInput = {
    motion: usesSmartMovement(mode) ? moved : undefined,
    clicks,
  };
  if (usesSmartMovement(mode) && !driver.hypr) moved(cursor());
  const armed = performance.now();
  let reading = false;
  const id = (monitor = setInterval(
    async () => {
      if (reading) return;
      reading = true;
      let current;
      try {
        current = await cursor();
      } catch (e) {
        if (id === monitor) stop(e.message);
        return;
      } finally {
        reading = false;
      }
      if (id !== monitor) return;
      if (bar.isDestroyed()) return disarm();
      if (scoped()) {
        try {
          scope.check();
        } catch (e) {
          stop(tr(e.message));
          return;
        }
      }
      // Keep the original first input check clear of the submit keystroke.
      const reason =
        (clicks?.changed() && clickPause) ||
        (performance.now() - armed >= 40 && takeover()) ||
        (moved(current) &&
          (!physicalMotion || physicalMotion.changed()) &&
          movementPause);
      if (reason) {
        if (mac && visualInput() && !previewing()) {
          const heldEpoch = epoch;
          void holdForInput(reason).catch((error) => {
            if (heldEpoch === epoch && error.name !== "AbortError")
              endTask(error.message);
          });
          return;
        }
        dictation?.invalidate();
        live?.interrupt();
        finish(tr(reason));
      }
    },
    driver.hypr ? 140 : usesSmartMovement(mode) ? 24 : 45,
  ));
}
let requestId = 0;
const requests = new Map();
ipcMain.on("result", (_, id, value, error) => requests.get(id)?.(value, error));
async function media(kind, arg) {
  if (scoped()) {
    if (kind !== "frame") throw Error("Unavailable in window mode.");
    const image = await scope.image();
    return "data:image/jpeg;base64," + image.toJPEG(88).toString("base64");
  }
  if (mac && (!voice || officialOpenAI()) && kind === "frame") {
    if (systemPreferences.getMediaAccessStatus("screen") !== "granted")
      throw Error("Allow screen recording for AnyDive in System Settings.");
    return screenFrame(desktopCapturer, primary());
  }
  if (driver.hypr && kind !== "record") {
    const output = await driver.monitor();
    let img = nativeImage.createFromBuffer(
      await driver.screenshot(output.name),
    );
    if (img.isEmpty()) throw Error("No screen image from grim.");
    const { width, height } = img.getSize();
    if (kind === "crop") {
      const x = Math.floor((width * arg.x) / 1000),
        y = Math.floor((height * arg.y) / 1000);
      return img
        .crop({
          x,
          y,
          width: Math.max(1, Math.floor((width * arg.w) / 1000)),
          height: Math.max(1, Math.floor((height * arg.h) / 1000)),
        })
        .toDataURL();
    }
    if (Math.max(width, height) > 1440)
      img = img.resize(width >= height ? { width: 1440 } : { height: 1440 });
    return "data:image/jpeg;base64," + img.toJPEG(78).toString("base64");
  }
  return new Promise((resolve, reject) => {
    const id = ++requestId;
    const timer = setTimeout(
      () => requests.get(id)?.(null, "Screen capture timed out."),
      25000,
    );
    requests.set(id, (value, error) => {
      clearTimeout(timer);
      requests.delete(id);
      if (error) reject(Error(error));
      else resolve(value);
    });
    ui("media", { id, kind, arg });
  });
}
function mark(s, bounds = scope?.target?.bounds || primary().bounds) {
  if (!overlay || overlay.isDestroyed()) return;
  if (s.action === "clear") {
    overlay.hide();
    overlay.webContents.send("clear");
    return;
  }
  if (
    !overlay.isVisible() ||
    overlay.getBounds().x !== bounds.x ||
    overlay.getBounds().y !== bounds.y ||
    overlay.getBounds().width !== bounds.width ||
    overlay.getBounds().height !== bounds.height
  ) {
    overlay.webContents.send("clear");
    overlay.setBounds(bounds);
  }
  overlay.showInactive();
  overlay.webContents.send("mark", s);
  clearTimeout(clearMarks);
  clearMarks = setTimeout(() => {
    if (!overlay.isDestroyed()) {
      overlay.hide();
      overlay.webContents.send("clear");
    }
  }, 7000);
}
async function openInForeground(name, token) {
  const entry = installed.find(name);
  const target = shortcutTarget(entry, shell);
  if (!target) return;
  if (executing === token || reviewing())
    throw Error("Paused · Another action is pending.");
  const start = screen.getCursorScreenPoint();
  const inspect = actionGuard({
    mode: pointerMode(config.pointerMode),
    point: cursor,
    checkContext() {
      if (token !== epoch) throw Error("Cancelled");
    },
    // The bar owns focus until Windows transfers it to the requested app.
    taken: () => inputReason(driver, false),
  });
  const check = () => inspect(start);
  status(tr("Open") + " · " + name);
  const win = await activateApp(entry, target, shell, scope.api, check);
  await check();
  clearStaleBarFocus();
  win.check();
  return win;
}
function setLaunchTarget(pilot, win, name, submitted) {
  win.check();
  const bounds = screen.screenToDipRect(null, win.bounds);
  const display = screen.getDisplayMatching(bounds);
  const index = pilot.env.capture
    .displays()
    .findIndex((d) => d.id === display.id);
  if (index < 0) throw Error("Display not available.");
  pilot.screen = index + 1;
  pilot.env.firstWindow = win;
  pilot.log.push({ opened: name, foreground: true });
  pilot.env.trace({
    frame: "open",
    state: "executed",
    completed: 1,
    requested: 1,
    elapsed: Math.round(performance.now() - submitted),
    model: tr("Local"),
    commands: "open " + name,
  });
}
async function openProgram(name, document) {
  if (folders.includes(name)) {
    const error = await shell.openPath(app.getPath(name));
    if (error) throw Error("Could not open the " + name + " folder.");
    return;
  }
  await launch(installed.require(name), document, shell);
}
let executing;
async function act(
  steps,
  localOnly = false,
  fromProvider = false,
  metrics,
  revision,
  progressRecord,
) {
  if (executing === epoch || reviewing())
    throw Error("Paused · Another action is pending.");
  const token = (executing = epoch);
  const progress = progressRecord || { completed: 0 };
  if (metrics) metrics.execution = progress;
  try {
    if (inputHold) await inputHold.promise;
    if (token !== epoch) throw Error("Cancelled");
    if (revision !== undefined && revision !== displayRevision)
      throw new Reobserve();
    if (scoped()) validateScope(steps);
    const batch = plan(steps, {
      local: localOnly,
      visual: visualInput() && !localOnly,
      autoInput: visualInput(),
      dryRun: previewing(),
      tr,
    });
    if (batch.marks) {
      if (fromProvider) endTask(batch.message);
      for (const marker of batch.marks) mark(marker);
      return batch.message;
    }
    if (steps.some((s) => s.action === "create_text")) {
      const started = performance.now();
      disarm();
      const { response } = await dialog.showMessageBox(
        ...(bar.isVisible() ? [bar] : []),
        {
          type: "question",
          message: tr("Review desktop actions"),
          detail: steps
            .map((s, i) => i + 1 + ". " + describe(s, tr))
            .join("\n"),
          buttons: [tr("Cancel"), tr("Allow once")],
          cancelId: 0,
          defaultId: 0,
        },
      );
      if (metrics) metrics.review += performance.now() - started;
      if (token !== epoch || response !== 1) throw Error("Action cancelled");
      await release();
      if (token !== epoch) throw Error("Cancelled");
    }
    const result = await execute(
      steps,
      batch.direct,
      metrics,
      revision,
      progress,
    );
    return result;
  } catch (error) {
    if (
      mac &&
      fromProvider &&
      visualInput() &&
      !previewing() &&
      error instanceof Takeover &&
      token === epoch
    ) {
      await holdForInput(error.message);
      if (token !== epoch) throw Error("Cancelled");
      return JSON.stringify({
        interrupted: true,
        completed: progress.completed,
        uncertainStep:
          progress.completed > progress.current
            ? null
            : (progress.current ?? null),
        charactersEnteredInCurrentStep: progress.partial || 0,
        instruction:
          "The user temporarily took control. Remaining steps were skipped. Inspect a fresh screenshot and continue the original task from completed actions. Do not replay completed input; ask the user if an interrupted action's effect is unclear.",
      });
    }
    if (error instanceof Reobserve && revision !== undefined && token === epoch)
      return (
        error.message +
        " Completed steps: " +
        progress.completed +
        "/" +
        steps.length +
        (progress.partial
          ? ", characters entered in next step: " + progress.partial
          : "")
      );
    throw error;
  } finally {
    if (executing === token) executing = undefined;
  }
}
async function execute(steps, localOnly, metrics, revision, progress) {
  const { motion, clicks = watchClicks(driver) } = disarm() ?? {};
  if (!localOnly) shortcuts.reset();
  const token = epoch;
  const bounds = scoped()
    ? scope.check()
    : driver.hypr
      ? await driver.monitor()
      : primary().bounds;
  const mode = pointerMode(config.pointerMode);
  let document;
  let postedFrom,
    last = motion?.origin ?? (await cursor()),
    result = "";
  const move = (p) =>
    driver.move(mac || driver.hypr ? p : screen.dipToScreenPoint(p));
  const inspect = actionGuard({
    mode,
    motion,
    clicks,
    physicalMotion: mac ? watchPhysicalMotion(driver) : undefined,
    point: cursor,
    move,
    alignPhysical: windows
      ? (target, settled) =>
          alignWindowsPointer(target, screen, driver, mode, settled)
      : undefined,
    checkContext() {
      if (token !== epoch) throw Error("Cancelled");
      if (scoped()) scope.check();
      if (revision !== undefined && revision !== displayRevision)
        throw new Reobserve();
    },
    taken: takeover,
  });
  const check = async (reviewed = false, align = false) => {
    if (reviewed) {
      clicks?.acknowledge();
      last = await cursor();
    }
    const current = await inspect(last, { align, postedFrom });
    postedFrom = undefined;
    return current;
  };
  const wait = async (ms) => {
    if (!usesSmartMovement(mode) || driver.hypr) return delay(ms);
    const end = performance.now() + ms;
    do {
      await delay(Math.min(24, end - performance.now()));
      await check();
    } while (performance.now() < end);
  };
  for (const [index, step] of steps.entries()) {
    progress.completed = index;
    progress.current = index;
    progress.partial = 0;
    let s = step;
    const a = s.action;
    if (token !== epoch) throw Error("Cancelled");
    if (revision !== undefined && revision !== displayRevision)
      throw new Reobserve();
    const pointerInput = a.includes("click") || a === "scroll";
    if (
      ![
        "label",
        "line",
        "box",
        "open",
        "open_url",
        "create_text",
        "record",
      ].includes(a)
    )
      await check();
    status(tr(a.replaceAll("_", " ") + "…"));
    if (windows) ui("action", a);
    if (!localOnly && a === "click" && s.x == null && s.text) {
      s = await guard.namedClick(s.text);
      await check();
    }
    if (!localOnly && a.includes("click") && s.x == null) {
      const x = ((last.x - bounds.x) * 1000) / bounds.width,
        y = ((last.y - bounds.y) * 1000) / bounds.height;
      if (!(x >= 0 && y >= 0 && x < 1000 && y < 1000))
        throw Error("Pointer outside the primary display.");
      s = { ...s, x, y };
    }
    if (
      visualInput() &&
      (s.deletion || (a === "press" && destructive(s.text)))
    ) {
      if (!(await approveDeletion(s.deletion || s.text, clicks?.acknowledge)))
        throw Error("Deletion cancelled");
      last = await cursor();
      await check();
    }
    const before = localOnly ? {} : await guard.before(s, check);
    if (token !== epoch) throw Error("Cancelled");
    const verify = async () => {
      if (localOnly) return;
      if (token !== epoch) throw Error("Cancelled");
      const feedback = await guard.after(s, index < steps.length - 1);
      if (feedback) result = [result, feedback].filter(Boolean).join(" ");
    };
    if (before.pressed) {
      progress.completed = index + 1;
      await delay(55);
      await verify();
      if (guard.unverified) break;
      continue;
    }
    if (["label", "box", "line"].includes(a)) {
      mark(s);
      progress.completed = index + 1;
      continue;
    }
    if (a === "copy_region") {
      const data = await media("crop", s);
      await check();
      const prefix = "data:image/png;base64,";
      if (!data.startsWith(prefix)) throw Error("Expected a PNG screenshot");
      const image = new Blob(
        [Buffer.from(data.slice(prefix.length), "base64")],
        {
          type: "image/png",
        },
      );
      await clipboard.write([new ClipboardItem({ "image/png": image })]);
      progress.completed = index + 1;
      result = localOnly ? tr("Screenshot copied") : "Screenshot copied";
      continue;
    }
    if (a === "record") {
      const data = await media("record", s.seconds);
      if (token !== epoch) return;
      const file = path.join(
        app.getPath("videos"),
        "AnyDive-" + Date.now() + ".webm",
      );
      await fs.promises.writeFile(file, Buffer.from(data));
      progress.completed = index + 1;
      result = localOnly
        ? tr("Saved {file}", { file })
        : "Saved " + path.basename(file);
      continue;
    }
    if (a === "create_text") {
      document = await createText(app.getPath("userData"), s.text);
      progress.completed = index + 1;
      result = [
        result,
        tr("Saved {file}", {
          file: metrics ? document : path.basename(document),
        }),
      ]
        .filter(Boolean)
        .join("\n");
      continue;
    }
    if (a === "open" || a === "open_url") {
      if (a === "open_url") await openWebsite(s.text, shell);
      else await openProgram(s.text, s.document ? document : undefined);
      progress.completed = index + 1;
      if (token !== epoch) throw Error("Cancelled");
      if (
        !localOnly &&
        (guard.observation ||
          (index + 1 < steps.length && steps[index + 1].action !== "open"))
      )
        await delay(220);
      result = [
        result,
        tr(
          a === "open_url"
            ? "Requested website open in the default browser"
            : "Requested open",
        ) +
          " · " +
          s.text,
      ]
        .filter(Boolean)
        .join("\n");
      await verify();
      if (guard.unverified) break;
      continue;
    }
    if (a === "wait") {
      await wait(400);
      progress.completed = index + 1;
      continue;
    }
    if (mac && !systemPreferences.isTrustedAccessibilityClient(false))
      throw Error("Allow Accessibility in Settings to control apps.");
    if (s.x != null && (a === "move" || pointerInput)) {
      const p = {
        x:
          bounds.x +
          Math.min(bounds.width - 1, Math.round((s.x * bounds.width) / 1000)),
        y:
          bounds.y +
          Math.min(bounds.height - 1, Math.round((s.y * bounds.height) / 1000)),
      };
      const start = last;
      const frames = config.slow
        ? 16
        : windows
          ? Math.min(
              14,
              Math.ceil(Math.hypot(p.x - start.x, p.y - start.y) / 60),
            ) || 1
          : 1;
      for (let i = 1; i <= frames; i++) {
        const previous = await check();
        last = {
          x: Math.round(start.x + ((p.x - start.x) * i) / frames),
          y: Math.round(start.y + ((p.y - start.y) * i) / frames),
        };
        await move(last);
        if (mac) postedFrom = previous;
        if (windows) tracePointer(last, "move");
        if (frames > 1) await delay(12);
      }
      if (a.includes("click")) await delay(15);
      if (
        a.includes("click") ||
        (a === "scroll" && process.platform === "win32")
      )
        await check();
    }
    if (pointerInput && visibility.park(last)) {
      await delay(35);
      await check();
    }
    if (a.includes("click")) {
      if (!localOnly) await guard.recheck(before, s);
      await check(false, true);
      if (scoped()) scope.check(last);
      await driver.click(
        last,
        a === "right_click" ? "right" : "left",
        a === "double_click" ? 2 : 1,
      );
    }
    if (windows && a.includes("click")) tracePointer(last, "click");
    if (a === "scroll") {
      await check(false, true);
      if (scoped()) scope.check(last);
      await driver.scroll(s.dy);
      if (windows) tracePointer(last, "scroll", s.dy);
    }
    if (a === "press") {
      await check();
      const suspendEscape =
        !mac &&
        s.text.trim().toLowerCase() === "escape" &&
        globalShortcut.isRegistered("Escape");
      if (suspendEscape) globalShortcut.unregister("Escape");
      try {
        await driver.press(s.text);
      } finally {
        if (suspendEscape && token === epoch && (busy || voice)) watchEscape();
      }
    }
    if (a === "type") {
      for (const chunk of linux ? [s.text] : s.text.match(/.{1,60}/gsu)) {
        await check();
        await driver.type(chunk);
        progress.partial += Array.from(chunk).length;
        // Keep our own Quartz key event outside the typing detector's 32 ms window.
        await delay(mac && usesSmartMovement(mode) ? 36 : 12);
      }
    }
    // The input is already dispatched. A display change during the monitored
    // pause must not tell the next visual plan to repeat it.
    progress.completed = index + 1;
    progress.partial = 0;
    if (!localOnly) {
      const pause = config.slow ? 250 : 55;
      if (a === "press" && mac && usesSmartMovement(mode)) {
        await delay(36);
        await wait(pause - 36);
      } else await wait(pause);
    }
    await verify();
    if (guard.unverified) break;
  }
  return result;
}
async function approveDeletion(detail, acknowledge) {
  const token = epoch;
  const { response } = await dialog.showMessageBox({
    type: "warning",
    message: tr("Confirm deletion?"),
    detail: String(detail).slice(0, 500),
    buttons: [tr("Cancel"), tr("Delete")],
    defaultId: 0,
    cancelId: 0,
  });
  if (response !== 1 || token !== epoch) return false;
  acknowledge?.();
  await release();
  await delay(100);
  return token === epoch;
}
function tracePointer(point, effect, dy) {
  const bounds = screen.getDisplayNearestPoint(point).bounds;
  mark(
    {
      action: "pointer",
      effect,
      dy,
      x: point.x - bounds.x,
      y: point.y - bounds.y,
    },
    bounds,
  );
}
function windowsPilotDriver(firstWindow) {
  const checkPoint = (point) => {
    if (scoped()) scope.check(point);
    firstWindow?.check(screen.dipToScreenPoint(point));
  };
  return {
    ...driver,
    move(point, dragging) {
      if (dragging) checkPoint(point);
      driver.move(screen.dipToScreenPoint(point));
      tracePointer(point, "move");
    },
    alignPhysical(point, settled) {
      checkPoint(point);
      alignWindowsPointer(
        point,
        screen,
        driver,
        pointerMode(config.pointerMode),
        settled,
      );
    },
    click(point, button, count) {
      checkPoint(point);
      driver.click(point, button, count);
      tracePointer(point, "click");
    },
    // Pilot defines positive vertical deltas as up. Local commands use down.
    mouseButton(point, down) {
      if (down) checkPoint(screen.getCursorScreenPoint());
      driver.mouseButton(point, down);
    },
    scroll(dy, dx) {
      checkPoint(screen.getCursorScreenPoint());
      driver.scroll(-dy, dx);
      tracePointer(screen.getCursorScreenPoint(), "scroll", -dy);
    },
    press: (chord) => {
      const suspend =
        chord === "escape" && globalShortcut.isRegistered("Escape");
      if (suspend) globalShortcut.unregister("Escape");
      try {
        driver.press(chord);
      } finally {
        if (suspend && (busy || voice)) watchEscape();
      }
    },
  };
}
function pilotEnvironment(prepare) {
  return {
    options: config.pilot,
    displayRevision: () => displayRevision,
    capture: scoped()
      ? new WindowCapture(scope)
      : new Capture({ screen, capturer: desktopCapturer }),
    preview: previewing,
    disarm,
    ...(mac ? { waitForInputResume: holdForInput } : {}),
    async prepare() {
      if (inputHold) await inputHold.promise;
      if (mac && permissionState().screen !== "ready")
        throw Error("Allow screen recording for AnyDive in System Settings.");
      await prepare();
    },
    controls(display) {
      if (mac && !systemPreferences.isTrustedAccessibilityClient(false))
        throw Error("Allow Accessibility in Settings to control apps.");
      return {
        driver: windows ? windowsPilotDriver(this.firstWindow) : driver,
        postedMoves: mac,
        ...(windows && {
          smoothClicks: true,
          validate: scoped() ? validateScope : undefined,
          checkTarget: scoped() ? () => scope.check() : undefined,
          progress: (step) => ui("action", step.action),
          beforePointer: (point) => visibility.park(point),
        }),
        bounds: display.bounds,
        point: () => screen.getCursorScreenPoint(),
        taken: takeover,
        mode: pointerMode(config.pointerMode),
        speed: config.slow ? "deliberate" : pilotOptions(config.pilot).speed,
        mark: (s) => mark(s, display.bounds),
        approve: approveDeletion,
      };
    },
  };
}
function configured() {
  return Boolean(config.provider || availableKey(config));
}
async function acquire(token) {
  if (live || !usingPilot() || !officialOpenAI()) return connect();
  const key = await keys.read(config);
  if (token !== epoch) return;
  return connect(key);
}
function checkScope() {
  if (!scoped()) return;
  if (!visionProvider())
    throw Error(tr("Choose a compatible API or DeepSeek for window mode."));
}
function connect(preparedKey) {
  checkScope();
  if (!configured())
    throw Error(
      tr(
        "Choose a connection in Settings and save before sharing your screen.",
      ),
    );
  clearTimeout(idleTimer);
  if (live) return live;
  const mode = provider();
  const key = preparedKey ?? apiKey();
  if (mode === "deepseek" && !key)
    throw Error(tr("Enter a DeepSeek key in Settings."));
  if (mode === "vercel" && !key)
    throw Error(tr("Add your Vercel AI Gateway API key in Settings."));
  if (mode === "openrouter" && !key)
    throw Error(tr("Add your OpenRouter API key in Settings."));
  if ((mode === "api" || officialOpenAI()) && !key)
    throw Error(
      tr("Add an OpenAI API key in Settings for voice and screen requests."),
    );
  const Client = {
    deepseek: visionEnabled() ? DeepSeekVision : DeepSeek,
    chatgpt: Subscription,
    api: Live,
    gemini: Gemini,
    routerlive: Gemini,
    ollama: LocalVision,
    studio: LocalVision,
    minicpm: MiniCPM,
    openrouter: OpenRouter,
    vercel: Vercel,
    custom: officialOpenAI()
      ? OpenAIResponses
      : windows
        ? WindowsGateway
        : CustomGateway,
  }[mode];
  let settled, frameRevision, capturedRevision;
  function prepare() {
    if (!windows && visibility.park()) {
      tray.setToolTip(
        voice
          ? listeningTip()
          : Client.visualDesktop
            ? tr("{provider} · Sharing screen", { provider: visionProvider() })
            : tr("AnyDive · Working"),
      );
      settled = delay(55);
    }
  }
  const client = new Client(key, {
    ...(usingPilot()
      ? {
          pilotEnv: {
            ...(windows && {
              correctionLimit: 3,
              trace(row) {
                if (live === client)
                  ui("trace", require("./windows/trace").traceEntry(row, key));
              },
            }),
            ...(windowsGateway() && {
              wire: new (require("./windows/chat").ChatTransport)(
                config.customBaseUrl,
                key,
              ),
            }),
            ...pilotEnvironment(async () => {
              prepare();
              await settled;
            }),
          },
        }
      : {}),
    translate: tr,
    ...(mac ? { askUser } : {}),
    autonomous,
    changeGate: () => new ChangeGate(sample),
    prepare,
    provider: mode,
    visionEnabled: visionEnabled(),
    model: modelSettings(config)[mode],
    ...(mode === "custom" ? { baseUrl: config.customBaseUrl } : {}),
    speed: config.speed,
    selected: (model) => ui("model", model),
    audioEnabled: !!config.routerAudio,
    localVoice: mode === "chatgpt" && !!config.localVoice,
    language: languageCode(config.language),
    preferences: [
      languageInstructions(config.language),
      config.preferences,
      scoped()
        ? "Only the selected window is visible. Stay inside it. Do not launch, switch, close or resize windows. Use coordinates relative to the supplied image."
        : "",
    ]
      .filter(Boolean)
      .join("\n"),
    cancel,
    shortcuts,
    observe: (frame, share = true) => {
      // A continuous video provider can capture between tool calls. Bind its
      // plan to the observed frame, not the next background capture.
      frameRevision = capturedRevision;
      return Client.visualDesktop
        ? guard.observePixels(frame, visualInput() && !previewing())
        : guard.observe(frame, share && config.shareControls === true);
    },
    point: (text) => guard.point(text, config.language),
    act: (steps, localOnly, metrics, progress) => {
      if (live !== client) throw Error("Cancelled");
      return act(
        steps,
        !!localOnly && !steps.some((s) => needsReview(s)),
        Client !== DeepSeek,
        Client === DeepSeek ? metrics : undefined,
        frameRevision,
        progress,
      );
    },
    done(message, details) {
      if (client !== live) return;
      rememberSpeechTerms(message);
      finish(message);
      if (mac && details?.kind === "answer" && config.speakQuestions !== false)
        readReply(message, true);
      if (
        !mac &&
        config.speakReplies === true &&
        voice &&
        dictation &&
        !dictation?.active &&
        !dictation?.committed
      ) {
        void narrator.say(message)?.catch(() => {});
      }
    },
    preview: () => visibility?.restore(),
    error: (message) => {
      if (client !== live) return;
      endTask(tr(redact(message, key)));
      if (
        mode === "chatgpt" &&
        /Sign in with ChatGPT|available ChatGPT vision model|Codex CLI/.test(
          message,
        )
      )
        ui("reconnect");
    },
    status: (text) => {
      if (inputHold) return;
      busy = true;
      ui("busy", true);
      watchEscape();
      status(tr(text));
    },
    frame: async (background = false) => {
      const token = epoch;
      if (inputHold) await inputHold.promise;
      if (token !== epoch) return "";
      if (background !== true) prepare();
      await settled;
      if (token !== epoch || reviewing()) return "";
      const count = reviewCount();
      while (token === epoch && count === reviewCount() && !reviewing()) {
        const revision = displayRevision;
        let frame;
        try {
          frame =
            (!Client.visualDesktop &&
              background !== true &&
              guard.takeFrame()) ||
            (await media("frame"));
        } catch (error) {
          if (revision !== displayRevision) continue;
          throw error;
        }
        if (revision !== displayRevision) continue;
        if (token !== epoch || count !== reviewCount() || reviewing())
          return "";
        capturedRevision = revision;
        if (background !== true) frameRevision = revision;
        return frame;
      }
      return "";
    },
    arm,
  });
  live = client;
  return client;
}
ipcMain.handle("settings", () => {
  const current = settings();
  startupAccess = false;
  return current;
});
ipcMain.handle("permissionReminderSeen", (event) => {
  checkBar(event);
  if (config.desktopPermissionReminderShown) return;
  const next = { ...config, desktopPermissionReminderShown: true };
  fs.writeFileSync(configPath, JSON.stringify(next), { mode: 0o600 });
  config = next;
});
function persistKey(event, draft) {
  checkBar(event);
  const saved = savePermissionKey(config, draft, safeStorage);
  fs.writeFileSync(configPath, JSON.stringify(saved.config), { mode: 0o600 });
  config = saved.config;
  keys.clear();
  return { credentials: credentials(config), keyId: saved.keyId };
}
ipcMain.handle("savePermissionKey", persistKey);
ipcMain.handle("saveKey", persistKey);
let pendingKeyCheck;
ipcMain.handle("checkKey", async (event, draft) => {
  checkBar(event);
  // A key check is a snapshot; it cannot alter the active connection. Serialize
  // checks to avoid flooding services from repeated clicks.
  const previous = pendingKeyCheck;
  const pending = (async () => {
    await previous;
    checkBar(event);
    const credential = keyForCheck(config, draft, safeStorage);
    return require("./key-check").checkKey(credential);
  })();
  const settled = (pendingKeyCheck = pending.catch(() => {}));
  try {
    return await pending;
  } finally {
    if (pendingKeyCheck === settled) pendingKeyCheck = undefined;
  }
});
ipcMain.handle("saveVoice", (event, prefs) => {
  checkBar(event);
  const next = saveVoiceSettings(config, prefs, safeStorage, process.platform);
  fs.writeFileSync(configPath, JSON.stringify(next), { mode: 0o600 });
  config = next;
  if (voice || busy || dictation || live || nativeVoiceStart) stop();
  return settings();
});
ipcMain.handle("macSpeechInfo", (event, language) => {
  checkBar(event);
  if (!mac) throw Error("Apple Speech requires macOS.");
  return require("./mac-speech").macSpeechInfo(language);
});
let hotkeyCaptureTimer;
function endHotkeyCapture() {
  clearTimeout(hotkeyCaptureTimer);
  voiceHotkey.capture(false);
}
ipcMain.handle("captureVoiceHotkey", (event, enabled) => {
  checkBar(event);
  if (typeof enabled !== "boolean") throw Error("Invalid shortcut capture.");
  clearTimeout(hotkeyCaptureTimer);
  voiceHotkey.capture(enabled);
  if (enabled)
    hotkeyCaptureTimer = setTimeout(() => {
      try {
        endHotkeyCapture();
      } catch (error) {
        voiceHotkeyError = error.message;
      }
    }, 35000);
});
ipcMain.handle("saveGeneral", (event, prefs) => {
  checkBar(event);
  const next = {
    ...config,
    preferences: String(prefs.preferences ?? config.preferences ?? "").slice(
      0,
      3000,
    ),
    slow: prefs.slow === true,
    shareControls: prefs.shareControls === true,
    pilot: pilotOptions(prefs.pilot ?? config.pilot),
    voiceHotkey: voiceShortcut(prefs.voiceHotkey ?? config.voiceHotkey),
  };
  if (
    !mac &&
    next.voiceHotkey &&
    Object.values(next.voiceShortcuts?.[process.platform] || {}).includes(
      next.voiceHotkey,
    )
  )
    throw Error(
      "Use different shortcuts for AnyDive and the input method to avoid triggering a loop.",
    );
  const previous = voiceHotkey.value;
  clearTimeout(hotkeyCaptureTimer);
  voiceHotkey.set(next.voiceHotkey);
  try {
    fs.writeFileSync(configPath, JSON.stringify(next), { mode: 0o600 });
  } catch (error) {
    voiceHotkey.set(previous);
    throw error;
  }
  config = next;
  voiceHotkeyError = "";
  return settings();
});
ipcMain.handle("localModels", (_, id) => discover(id));
ipcMain.handle("localSetup", () => localSetup());
ipcMain.handle("localGuide", () => openGuide("local.md"));
ipcMain.handle("getKey", (_, id) => {
  if (id === "deepseek")
    return shell.openExternal("https://platform.deepseek.com/api_keys");
  if (id === "vercel")
    return shell.openExternal(
      "https://vercel.com/d?to=%2F%5Bteam%5D%2F%7E%2Fai-gateway%2Fapi-keys&title=AI+Gateway+API+Keys",
    );
  if (id === "gemini")
    return shell.openExternal("https://aistudio.google.com/apikey");
  if (id === "routerlive" || id === "openrouter")
    return shell.openExternal("https://openrouter.ai/settings/keys");
  if (id === "api")
    return shell.openExternal("https://platform.openai.com/api-keys");
});
ipcMain.handle("save", (_, prefs) => {
  const next = saveConfig(
    config,
    prefs,
    safeStorage,
    process.env,
    process.platform,
  );
  const previousVoice = configuredSpeech(config);
  next.speakReplies =
    typeof prefs.speakReplies === "boolean"
      ? prefs.speakReplies
      : config.speakReplies === true;
  if (mac)
    next.speakQuestions =
      (prefs.speakQuestions ?? config.speakQuestions) !== false;
  if (mac)
    next.speechRate = require("./mac-narration").speechRate(
      prefs.speechRate ?? config.speechRate,
    );
  delete next.qwen;
  if (speechSource(next)) {
    next.realtimeSpeech = prefs.realtimeSpeech ?? previousVoice.realtimeSpeech;
    if (next.realtimeSpeech) next.autoListen = false;
    next.speechModel = speechModel(
      prefs.speechModel ?? previousVoice.speechModel,
    );
  } else {
    if (!windows) delete next.realtimeSpeech;
    if (config.qwen) next.speechModel = previousVoice.speechModel;
  }
  next.pilot = pilotOptions(prefs.pilot ?? config.pilot);
  if (prefs.provider === "openrouter") {
    const entry = routerList?.find((m) => m.id === prefs.model);
    next.routerAudio = entry?.audio ?? prefs.model === defaults.openrouter;
    if (!next.routerAudio) next.autoListen = false;
  }
  if (windows) delete next.autoVisionProvider;
  else if (
    next.provider !== provider() ||
    encryptedKey(next.provider, next) !== encryptedKey(provider(), config) ||
    next.customBaseUrl !== config.customBaseUrl ||
    (next.provider === "custom" &&
      (prefs.remove || next.models.custom !== config.models?.custom))
  ) {
    next.autoVisionProvider = null;
  }
  const previousHotkey = voiceHotkey.value;
  voiceHotkey.set(next.voiceHotkey);
  try {
    fs.writeFileSync(configPath, JSON.stringify(next), { mode: 0o600 });
  } catch (error) {
    voiceHotkey.set(previousHotkey);
    throw error;
  }
  voiceHotkeyError = "";
  config = next;
  if (locale !== language(config.interfaceLanguage)) {
    locale = language(config.interfaceLanguage);
    updateTrayMenu();
  }
  stop();
  preloadKey();
  return settings();
});
ipcMain.on("resize", (event, height, settings, mode) => {
  if (
    !bar ||
    bar.isDestroyed() ||
    event.sender !== bar.webContents ||
    !Number.isFinite(height) ||
    typeof settings !== "boolean"
  )
    return;
  showingSettings = settings;
  macWindow?.setSettings(settings);
  barMode = windows ? mode : undefined;
  const bounds = bar.getBounds();
  const area = screen.getDisplayMatching(bounds).workArea;
  const next = layout.place(area, bounds, height, settings, barMode);
  if (Object.keys(next).some((key) => next[key] !== bounds[key]))
    bar.setBounds(next);
});
ipcMain.on("windowDrag", (event, action, point) => {
  if (
    macWindow &&
    bar &&
    !bar.isDestroyed() &&
    event.sender === bar.webContents &&
    event.senderFrame === bar.webContents.mainFrame
  )
    macWindow.drag(action, point);
});
ipcMain.on("stopNarration", (event) => {
  if (event.sender === bar?.webContents) {
    stopReading();
  }
});
ipcMain.on("narrationState", (event, value) => {
  if (
    event.sender !== bar?.webContents ||
    event.senderFrame !== bar.webContents.mainFrame
  )
    return;
  narrationPlayback.receive(value);
});
ipcMain.on("stop", (event) => {
  if (event.sender !== bar?.webContents) return;
  stop("");
});
ipcMain.on("hide", () => {
  stop("");
  if (!bar.isDestroyed()) bar.hide();
});
ipcMain.on("audio", (event, bytes) => {
  if (event.sender !== bar?.webContents) return;
  if (
    mac &&
    (narrator.blocksMicrophone ||
      narrationPlayback.blocksMicrophone ||
      performance.now() < speechQuietUntil ||
      (questions.pending && !dictation))
  )
    return;
  if (reviewing()) {
    dictation?.invalidate();
    return;
  }
  if (voice) {
    (dictation || live)?.audio(bytes);
  }
});
ipcMain.handle("dictation", (event, action, token, text) => {
  if (
    !bar ||
    bar.isDestroyed() ||
    event.sender !== bar.webContents ||
    event.senderFrame !== bar.webContents.mainFrame ||
    reviewing()
  )
    throw Error("Unavailable");
  const mode = voiceInput(config.voiceInput, process.platform);
  if (mode === "provider") throw Error("Choose a system voice input first.");
  if (action === "cancel") {
    if (token !== epoch) return false;
    if (listeningDictation === token) listeningDictation = undefined;
    if (preparedDictation === token) preparedDictation = undefined;
    return true;
  }
  if (action === "commit") {
    if (
      mode !== "input-method" ||
      inputMethodReview(
        inputMethod(config.inputMethod),
        config.inputMethodReviews?.[process.platform],
      ) ||
      token !== listeningDictation ||
      token !== epoch ||
      !bar.isFocused() ||
      !bar.webContents.isFocused() ||
      busy ||
      voice ||
      typeof text !== "string" ||
      !text.trim() ||
      text.length > 8000
    )
      return false;
    listeningDictation = undefined;
    ui("caption", { text: text.trim(), final: true });
    void submit(text.trim());
    return true;
  }
  if (action === "prepare") {
    dictation?.close();
    dictation = null;
    if (!questions.pending) {
      live?.interrupt();
      cancel();
    } else stopReading();
    voice = false;
    ui("reset");
    finish("");
    if (questions.pending) clearTimeout(idleTimer);
    clearTimeout(escapeTimer);
    globalShortcut.unregister("Escape");
    show();
    preparedDictation = epoch;
    return { mode, token: epoch };
  }
  if (
    action !== "start" ||
    token !== preparedDictation ||
    token !== epoch ||
    busy ||
    voice ||
    !bar.isFocused() ||
    !bar.webContents.isFocused()
  )
    throw Error(
      "Dictation was cancelled. Focus the command field and try again.",
    );
  preparedDictation = undefined;
  if (mode === "input-method") listeningDictation = token;
  if (mode === "macos") {
    try {
      if (require("./mac-dictation").startMacDictation()) return true;
    } catch {
      // An absent native menu can use the explicitly configured shortcut.
    }
  }
  const trigger = () => {
    if (
      token !== epoch ||
      (mode === "input-method" && listeningDictation !== token) ||
      !bar.isFocused() ||
      !bar.webContents.isFocused()
    )
      throw Error(
        "Dictation was cancelled. Focus the command field and try again.",
      );
    const shortcut = dictationShortcut(config, process.platform);
    if (!shortcut) return false;
    if (shortcut === voiceHotkey.value)
      throw Error(
        "Use different shortcuts for AnyDive and the input method to avoid triggering a loop.",
      );
    if (mac && !systemPreferences.isTrustedAccessibilityClient(false))
      throw Error(
        "Allow Accessibility before using a configured voice shortcut.",
      );
    return Promise.resolve(driver.press(shortcut)).then(() => true);
  };
  if (mac && mode === "input-method" && config.inputMethodSwitch !== false) {
    const method = inputMethod(config.inputMethod);
    const source = require("./mac-input-method").activateInputMethod(method);
    if (source && !source.available) {
      listeningDictation = undefined;
      throw Error(
        tr(
          "Enable {method} in macOS Keyboard → Input Sources, then try again.",
          { method: tr(inputMethodName(method)) },
        ),
      );
    }
    if (source?.changed) {
      // Give the OS a turn to attach the newly selected IME to our editor.
      return new Promise((resolve) => setTimeout(resolve, 150)).then(trigger);
    }
  }
  return trigger();
});
async function startStreamingVoice(
  automatic,
  source = "macos",
  testOnly = false,
) {
  if (automatic || voice || busy || dictation) return;
  const requested = epoch;
  if (mac) await requestMicrophone(systemPreferences, openMicrophone);
  if (requested !== epoch) return;
  status(tr("Preparing macOS streaming voice…"));
  const { Silero } = require("./silero");
  const { NativeDictation } = require("./native-dictation");
  const vad = await Silero.create();
  if (requested !== epoch) {
    await vad.close();
    return;
  }
  let speech;
  try {
    speech = new (require("./mac-speech").MacSpeech)(
      macSpeechLanguage(config),
      config.macSpeechOnline === true,
      tr,
    );
  } catch (error) {
    await vad.close();
    throw error;
  }
  const adapter = new NativeDictation(speech, vad, {
    translate: tr,
    settleMs: () => (questions.pending ? 1200 : 800),
    onsetFrames: () => (narrator.speaking ? 4 : 2),
    begin({ first }) {
      if (dictation !== adapter) return;
      if (reviewing()) {
        adapter.invalidate();
        return;
      }
      stopReading();
      const correcting = !questions.pending && live?.speechStarted?.();
      if (
        !questions.pending &&
        (correcting || busy || inputHold || live?.pilot?.run)
      ) {
        if (live) live.interrupt();
        else cancel();
      }
      if (first) live?.pilot?.speaking();
      finish(tr("Listening to you…"));
    },
    clear() {
      stopReading();
      live?.pilot?.clearSpeechFrame();
      ui("caption", null);
    },
    level(p) {
      if (busy) live?.pilot?.candidate(p);
      ui("level", p);
    },
    caption(text) {
      if (dictation === adapter)
        ui(testOnly ? "voiceTest" : "caption", {
          ...(testOnly ? { type: "caption" } : {}),
          text,
          final: false,
        });
    },
    final(text, metrics) {
      if (dictation !== adapter || !voice) return;
      if (testOnly) {
        ui("voiceTest", { type: "caption", text, final: true });
        return;
      }
      if (reviewing()) {
        adapter.invalidate();
        return;
      }
      ui("caption", { text, final: true });
      void submit(text, metrics);
    },
    status(message) {
      if (dictation === adapter && !busy) {
        if (testOnly) ui("voiceTest", { type: "status", message });
        else status(message);
      }
    },
    error(message) {
      if (dictation === adapter) {
        stop(message);
        if (testOnly) ui("voiceTest", { type: "error", message });
      }
    },
  });
  dictation = adapter;
  const discard = () => {
    adapter.close();
    if (dictation === adapter) dictation = null;
  };
  try {
    const capability = await speech.ready;
    if (requested !== epoch || dictation !== adapter) {
      discard();
      return;
    }
    speech.setContext?.(speechContext.values());
    if (!testOnly) await release();
    if (requested !== epoch || dictation !== adapter) {
      discard();
      return;
    }
    voice = true;
    ui("busy", false);
    tray?.setToolTip(listeningTip());
    watchEscape();
    status(
      tr(
        capability.onDevice
          ? "Listening on this Mac…"
          : "Listening with Apple Speech (online allowed)…",
      ),
    );
    return { capture: false, rate: 24000 };
  } catch (error) {
    const active = requested === epoch && dictation === adapter;
    if (dictation === adapter) {
      if (active) stop(error.message);
      else discard();
    }
    if (testOnly && active)
      ui("voiceTest", { type: "error", message: error.message });
  }
}
ipcMain.handle("testVoice", async (event) => {
  checkBar(event);
  const source = voiceInput(config.voiceInput, process.platform);
  if (source !== "macos")
    throw Error(
      "Select Mac built-in speech to test microphone recognition here.",
    );
  if (nativeVoiceStart) return;
  const pending = (nativeVoiceStart = startStreamingVoice(false, source, true));
  try {
    return await pending;
  } finally {
    if (nativeVoiceStart === pending) nativeVoiceStart = null;
  }
});
ipcMain.handle("voice", async (event, automatic = false) => {
  if (
    !bar ||
    event.sender !== bar.webContents ||
    event.senderFrame !== bar.webContents.mainFrame ||
    reviewing()
  )
    return;
  const input = voiceInput(config.voiceInput, process.platform);
  if (input === "macos") {
    if (nativeVoiceStart) return;
    const pending = (nativeVoiceStart = startStreamingVoice(automatic, input));
    try {
      return await pending;
    } finally {
      if (nativeVoiceStart === pending) nativeVoiceStart = null;
    }
  }
  if (input !== "provider") return;
  if (provider() === "deepseek") throw Error(tr("Text only"));
  const requested = epoch;
  const speech = configuredSpeech(config);
  const source = speechSource(config);
  const cloud = source && speech.realtimeSpeech;
  if (cloud && (automatic || voice || busy)) return;
  if (
    !cloud &&
    (["studio", "ollama", "vercel", "custom"].includes(provider()) ||
      (provider() === "chatgpt" && config.localVoice)) &&
    !whisperLanguage(config.language)
  )
    throw Error(
      "Whisper cannot transcribe this language. Use text or change your connection or language.",
    );
  if (provider() === "api" && !apiKey())
    throw Error("Add an OpenAI API key in Settings first.");
  if (mac)
    await requestMicrophone(
      systemPreferences,
      automatic ? null : openMicrophone,
    );
  if (requested !== epoch) return;
  let client;
  try {
    client = await acquire(requested);
  } catch (e) {
    if (provider() === "chatgpt") ui("reconnect");
    throw e;
  }
  if (requested !== epoch || !client) return;
  if (cloud) {
    // Never use a gateway credential on the Realtime socket, even on error.
    let speechKey;
    try {
      speechKey =
        source === "api" ? readKey("api", config, safeStorage) : client.key;
    } catch {
      throw Error(
        tr("Could not read the OpenAI Realtime key. Check Settings."),
      );
    }
    if (!speechKey) throw Error(tr("Add an OpenAI API key in Settings first."));
    const { Silero } = require("./silero");
    const { Dictation } = require("./dictation");
    status(tr("Preparing realtime voice…"));
    const vad = await Silero.create();
    if (requested !== epoch || client !== live || voice) {
      await vad.close();
      return;
    }
    if (!scoped()) await release();
    if (requested !== epoch || client !== live || voice) {
      await vad.close();
      return;
    }
    dictation = new Dictation(speechKey, vad, {
      model: speech.speechModel,
      translate: tr,
      begin({ first }) {
        stopReading();
        if (busy || client.pilot?.run) client.interrupt();
        if (first) client.pilot?.speaking();
        finish(tr("Listening to you…"));
      },
      clear() {
        stopReading();
        client.pilot?.clearSpeechFrame();
        ui("caption", null);
      },
      status(message) {
        if (client === live && !busy) {
          if (!dictation?.group) {
            client.pilot?.clearSpeechFrame();
            ui("caption", { text: "", final: false });
          }
          status(message);
        }
      },
      level(p) {
        if (busy) client.pilot?.candidate(p);
        ui("level", p);
      },
      caption(text) {
        if (client === live) ui("caption", { text, final: false });
      },
      final(text, metrics) {
        if (client !== live || !voice) return;
        ui("caption", { text, final: true });
        void submit(text, metrics);
      },
      error(message) {
        if (client === live) stop(message);
      },
    });
  } else if (client.voiceReady) {
    watchEscape();
    ui("busy", true);
    status(
      provider() === "chatgpt" && !config.localVoice
        ? tr("Connecting to ChatGPT…")
        : liveModels[provider()]
          ? tr("Connecting to Gemini Live…")
          : provider() === "openrouter"
            ? tr("Preparing OpenRouter…")
            : provider() === "minicpm"
              ? tr("Loading MiniCPM Live…")
              : tr("Checking local Whisper…"),
    );
    await client.voiceReady();
  }
  if (requested !== epoch) return;
  if (scoped()) {
    try {
      await activateScope(requested);
    } catch (error) {
      stop();
      throw error;
    }
  } else if (!cloud) await release();
  if (requested !== epoch) return;
  if (
    cloud &&
    client.pilot &&
    (windows || permissionState().screen === "ready")
  ) {
    try {
      client.pilot.listen();
    } catch {}
  }
  voice = true;
  ui("busy", false);
  tray.setToolTip(listeningTip());
  watchEscape();
  status(tr("Listening…"));
  return {
    capture:
      !scoped() && !driver.hypr && !officialOpenAI() && !windowsGateway(),
    rate: cloud ? 24000 : client.rate || 24000,
  };
});
ipcMain.on("warm", async (event) => {
  if (usingPilot()) {
    if (event.sender !== bar?.webContents || busy || voice || live) return;
    const token = epoch;
    try {
      const client = await acquire(token);
      if (!client || token !== epoch || client !== live || busy || voice)
        return;
      client.pilot.wire.warm();
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        if (live === client && !busy && !voice) {
          client.close();
          live = null;
        }
      }, 90000);
    } catch {}
    return;
  }
  if (!configured() || provider() !== "chatgpt" || live || busy || voice)
    return;
  try {
    const candidate = connect();
    const report = candidate.error;
    candidate.error = (message) => {
      if (busy || voice) report(message);
      else if (live === candidate) {
        live = null;
        if (
          /Sign in with ChatGPT|available ChatGPT vision model|Codex CLI/.test(
            message,
          )
        )
          ui("reconnect");
      }
    };
    idleTimer = setTimeout(() => {
      if (live === candidate) {
        candidate.close();
        live = null;
      }
    }, 90000);
  } catch (e) {
    if (/Codex CLI/.test(e.message)) ui("reconnect");
  }
});
ipcMain.on("command", (_, input) => {
  if (typeof input !== "string" || !input.trim()) return;
  dictation?.invalidate();
  return submit(input);
});
async function submit(input, voiceMetrics) {
  if (!input.trim()) return;
  rememberSpeechTerms(input);
  if (
    mac &&
    /^(停止|停止任务|取消|取消任务|stop|cancel|cancel task)[。.!！?？]*$/i.test(
      input.trim(),
    )
  ) {
    stop(tr("Task cancelled"));
    return;
  }
  if (questions.pending) {
    const normalized = input.trim().replace(/[。.!！?？]+$/u, "");
    if (
      /^(取消|取消任务|停止|停止任务|cancel|stop|cancel task)$/i.test(
        normalized,
      )
    ) {
      stop(tr("Task cancelled"));
      return;
    }
    stopReading();
    const pending = questions.pending;
    const token = epoch;
    try {
      await release();
    } catch {
      status(tr("Could not return to the target app. Try answering again."));
      return;
    }
    if (token !== epoch || questions.pending !== pending) return;
    busy = true;
    ui("busy", true);
    watchEscape();
    questions.answer(input);
    return;
  }
  if (windows && !live?.pilot?.pending) ui("trace", null);
  const submitted = performance.now();
  const visual = visualInput();
  const local =
    (!visual || (windows && !scoped() && !live?.pilot?.pending)) &&
    shortcuts.match(input, config.language);
  const step = !visual || local?.action === "open" ? local : null;
  const target = !visual && !step && pointTarget(input, config.language);
  if (!step && !configured() && !target) {
    ui("setup", input);
    return;
  }
  if (live?.pilot && !busy && !live.pilot.run) cancel();
  else if (live) live.interrupt();
  else cancel();
  watchEscape();
  clearTimeout(idleTimer);
  const token = epoch;
  busy = true;
  ui("busy", true);
  try {
    let win, name;
    if (scoped()) {
      checkScope();
      if (voiceMetrics) scope.check();
      else await activateScope(token);
    } else {
      // Transfer focus while the bar still owns the foreground. Restoring
      // the previous app first can cause Windows to refuse the next switch.
      if (windows && !previewing() && !live?.pilot?.pending) {
        name =
          step?.action === "open"
            ? step.text
            : usingPilot() && requestedApp(input, config.language);
        if (name && !folders.includes(name))
          win = await openInForeground(name, token);
      }
      if (!win && token === epoch) await release();
    }
    if (token !== epoch) return;
    if (step) {
      if (win) return finish(tr("Opened") + " · " + step.text);
      if (!["label", "open", "record"].includes(step.action)) await delay(35);
      if (token !== epoch) return;
      const result = await act([step], true);
      if (token === epoch) {
        if (!previewing()) shortcuts.completed(step);
        finish(result || tr("Done"));
      }
    } else {
      if (target) {
        arm();
        status(tr("Looking…"));
      }
      if (!visual && (await guard.point(input, config.language))) {
        if (token === epoch) finish(tr("Marked"));
        return;
      }
      if (token !== epoch) return;
      if (!configured()) {
        finish(tr("Couldn’t match a control in the active window."));
        ui("setup", input);
        return;
      }
      const loading = performance.now();
      const client = await acquire(token);
      if (!client || token !== epoch || live !== client) return;
      if (client.pilot) {
        if (windows && !client.pilot.pending)
          client.pilot.env.firstWindow = null;
        if (win) setLaunchTarget(client.pilot, win, name, submitted);
        client.pilot.env.voiceMetrics = voiceMetrics;
        client.pilot.env.submitted = submitted;
        client.pilot.env.clientWait = performance.now() - loading;
      }
      const request = client.ask(input);
      const requestEpoch = epoch;
      await request.catch((e) => {
        if (requestEpoch === epoch) {
          client.fail(e.message);
        }
      });
    }
  } catch (e) {
    if (token === epoch) {
      endTask(tr(redact(e.message)));
    }
  }
}
function windowFor(file, options) {
  const win = new BrowserWindow({
    frame: false,
    transparent: true,
    resizable: false,
    hasShadow: false,
    show: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      sandbox: true,
      contextIsolation: true,
      backgroundThrottling: false,
    },
    ...options,
  });
  win.setAlwaysOnTop(true, "floating");
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.loadFile(path.join(__dirname, file + ".html"));
  return win;
}
function cleanup() {
  haltReading();
  keys.clear();
  guard.reset();
  epoch++;
  disarm();
  stopActiveWatch?.();
  stopActiveWatch = null;
  clearTimeout(idleTimer);
  clearTimeout(escapeTimer);
  clearTimeout(clearMarks);
  dictation?.close();
  dictation = null;
  live?.close();
  live = null;
  auth?.close();
  auth = null;
}
async function checkScreenFrame() {
  const image = nativeImage.createFromDataURL(await media("frame"));
  if (image.isEmpty()) throw Error("Could not decode the screen image.");
  return image.getSize();
}
if (supportsPilot && process.argv.includes("--check-local-settings")) {
  app.whenReady().then(async () => {
    const { input, screen, mic } = permissionState();
    const result = {
      input,
      screen,
      mic,
      app: app.getName(),
      configured: false,
      credentialReady: false,
    };
    try {
      const prefs = JSON.parse(
        fs.readFileSync(
          path.join(app.getPath("userData"), "preferences.json"),
          "utf8",
        ),
      );
      result.configured = !!prefs.onboarded;
      if (windows && speechSource(prefs) === "api") {
        result.realtimeEnabled = configuredSpeech(prefs).realtimeSpeech;
        result.realtimeKeyReady = !!readKey("api", prefs, safeStorage);
      }
      if (prefs.provider === "custom" && prefs.customBaseUrl === openAIBase) {
        result.credentialReady = !!(await keys.read(prefs));
        keys.clear();
      } else if (windows && prefs.provider === "custom") {
        result.credentialReady = !!readKey("custom", prefs, safeStorage, {});
      }
    } catch {}
    process.stdout.write(JSON.stringify(result) + "\n", () => app.quit());
  });
} else if (mac && process.argv.includes("--test-openai-dsl")) {
  app.whenReady().then(async () => {
    let result;
    try {
      config = JSON.parse(
        fs.readFileSync(
          path.join(app.getPath("userData"), "preferences.json"),
          "utf8",
        ),
      );
      if (!officialOpenAI()) throw Error("Configuration unavailable");
      const start = performance.now();
      const key = await keys.read(config);
      if (!key) throw Error("Configuration unavailable");
      const credentialMs = Math.round(performance.now() - start);
      result = { credentialMs, ...(await require("./pilot/probe").probe(key)) };
    } catch (e) {
      result = {
        failed: true,
        code: String(e.code || "").slice(0, 60),
        param: String(e.param || "").slice(0, 60),
        reason: redact(e.message).slice(0, 120),
      };
    }
    process.stdout.write(JSON.stringify(result) + "\n", () => app.quit());
  });
} else if (mac && process.argv.includes("--desktop-access-status")) {
  app.whenReady().then(() => {
    const { input, screen } = permissionState();
    process.stdout.write(JSON.stringify({ input, screen }) + "\n", () =>
      app.quit(),
    );
  });
} else if (mac && process.argv.includes("--test-screen-frame")) {
  app.whenReady().then(async () => {
    try {
      const size = await checkScreenFrame();
      if (process.argv.includes("--test-stream")) {
        const cap = new Capture({ screen, capturer: desktopCapturer });
        try {
          cap.select();
          await delay(450);
          const { metrics } = await cap.frame(
            null,
            new AbortController().signal,
          );
          size.source = metrics.source;
          cap.fence();
          const cropped = await cap.frame(
            { x: 0, y: 0, w: 250, h: 250 },
            new AbortController().signal,
          );
          const crop = nativeImage.createFromDataURL(cropped.images[1]);
          if (crop.isEmpty()) throw Error("Invalid crop");
          size.crop = crop.getSize();
          size.captureMs = Math.round(metrics.capture);
        } finally {
          cap.stop();
        }
      }
      process.stdout.write(JSON.stringify(size) + "\n", () => app.quit());
    } catch (error) {
      process.stderr.write(error.message + "\n", () => app.exit(1));
    }
  });
} else if (!app.requestSingleInstanceLock() || process.argv.includes("--stop"))
  app.quit();
else
  app.whenReady().then(async () => {
    await refresh().catch(() => {});

    configPath = path.join(app.getPath("userData"), "preferences.json");
    if (fs.existsSync(configPath)) {
      try {
        const saved = JSON.parse(fs.readFileSync(configPath, "utf8"));
        if (saved && typeof saved === "object" && !Array.isArray(saved))
          config = migrateVoicePreferences(
            { interfaceLanguage: "en", ...saved },
            process.platform,
          );
      } catch {}
    }
    locale = language(config.interfaceLanguage);
    if (!startupAccess) preloadKey();
    session.defaultSession.setDisplayMediaRequestHandler(
      async (req, callback) => {
        if (req.frame !== bar.webContents.mainFrame) return callback({});
        try {
          const sources = await desktopCapturer.getSources({
            types: ["screen"],
            thumbnailSize: { width: 0, height: 0 },
          });
          const video =
            sources.find((s) => s.display_id === String(primary().id)) ||
            (sources.length === 1 ? sources[0] : null);
          callback(video ? { video } : {});
        } catch {
          callback({});
        }
      },
    );
    overlay = windowFor("overlay", { focusable: false, ...primary().bounds });
    overlay.setIgnoreMouseEvents(true);
    if (windows) overlay.setContentProtection(true);
    bar = windowFor("bar", {
      ...compact,
      movable: true,
      ...(mac ? { acceptFirstMouse: true } : {}),
    });
    if (mac) macWindow = new (require("./mac-window").MacWindow)(bar, screen);
    if (windows) bar.setContentProtection(true);
    visibility = new Visibility(bar);
    position(compact.height);
    if (windows || mac)
      stopActiveWatch = watchActiveWindow(bar, () => {
        const active = driver.active();
        if (!mac || active) previous = active;
      });
    const toggle = () => {
      if (bar.isFocused()) {
        stop("");
        bar.hide();
      } else show();
    };
    shortcut = globalShortcut.register("Control+Space", toggle)
      ? "Ctrl + Space"
      : globalShortcut.register("Alt+Space", toggle)
        ? "Alt + Space"
        : tr("Tray only");
    try {
      voiceHotkey.set(config.voiceHotkey ?? "ctrl+alt+space");
    } catch (error) {
      voiceHotkeyError = error.message;
    }
    tray = new Tray(
      nativeImage
        .createFromPath(path.join(__dirname, "../assets/tray.png"))
        .resize({ width: 18, height: 18 }),
    );
    tray.setToolTip("AnyDive");
    updateTrayMenu();
    tray.on("click", show);
    if (windows) powerMonitor.on("lock-screen", () => stop());
    app.on("activate", show);
    app.on("second-instance", (_, argv) => {
      if (argv.includes("--stop")) {
        stop();
        if (!bar.isDestroyed()) bar.hide();
      } else {
        show();
        if (mac && argv.includes("--request-desktop-access"))
          ui("desktopPermissions", true);
      }
    });
    const refreshDisplay = () => {
      if (bar.isDestroyed()) return;
      displayRevision++;
      guard.takeFrame(); // Never reuse an image cached under the previous layout.
      position(bar.getBounds().height);
    };
    screen.on("display-metrics-changed", refreshDisplay);
    screen.on("display-added", refreshDisplay);
    screen.on("display-removed", refreshDisplay);
    bar.once("ready-to-show", show);
    bar.on("closed", () => {
      cleanup();
      app.quit();
    });
  });
app.on("will-quit", () => {
  cleanup();
  globalShortcut.unregisterAll();
});
