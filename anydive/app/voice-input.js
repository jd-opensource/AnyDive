function voiceInput(value, platform) {
  if (value === "macos")
    return platform && platform !== "darwin" ? "input-method" : "macos";
  if (value === "input-method" || value === "provider") return value;
  return platform === "darwin" ? "macos" : "provider";
}
const inputMethodNames = {
  system: "System or other input method",
  wechat: "WeChat Input",
  sogou: "Sogou Input",
  iflytek: "iFlytek Input",
  baidu: "Baidu Input",
  windows: "Windows voice typing",
  typeless: "Typeless",
};
function inputMethod(value) {
  return Object.hasOwn(inputMethodNames, value) ? value : "system";
}
function inputMethodName(value) {
  return inputMethodNames[inputMethod(value)];
}
function migrateVoicePreferences(config, platform) {
  if (
    platform !== "darwin" ||
    !(
      !["macos", "provider"].includes(config.voiceInput) ||
      (config.voiceOutput && config.voiceOutput !== "system")
    )
  )
    return config;
  const next = { ...config };
  if (!["macos", "provider"].includes(config.voiceInput)) {
    next.voiceInput = "macos";
    next.autoListen = false;
  }
  if (config.voiceOutput !== "system") next.voiceOutput = "system";
  return next;
}
function voiceShortcut(value) {
  if (value === undefined || value === "") return "";
  if (typeof value !== "string")
    throw Error("Enter a voice shortcut such as Ctrl+Shift+S or F2.");
  const aliases = {
    control: "ctrl",
    command: "meta",
    cmd: "meta",
    option: "alt",
    win: "meta",
  };
  const parts = value
    .toLowerCase()
    .split("+")
    .map((part) => aliases[part.trim()] || part.trim());
  const key = parts.pop();
  if (
    parts.length > 4 ||
    new Set(parts).size !== parts.length ||
    parts.some((part) => !["ctrl", "alt", "shift", "meta"].includes(part)) ||
    !(
      /^(f[1-9]|f1[0-2])$/.test(key) ||
      (parts.length && /^([a-z0-9]|space)$/.test(key))
    )
  )
    throw Error("Enter a voice shortcut such as Ctrl+Shift+S or F2.");
  const shortcut = [
    ...["ctrl", "alt", "shift", "meta"].filter((part) => parts.includes(part)),
    key,
  ].join("+");
  if (["ctrl+space", "alt+space"].includes(shortcut))
    throw Error("This shortcut is reserved for the AnyDive command bar.");
  return shortcut;
}
function voiceShortcuts(values = {}, platform) {
  return Object.fromEntries(
    ["macos", ...Object.keys(inputMethodNames)].map((id) => [
      id,
      voiceShortcut(
        values[id] ??
          (id === "windows" && platform === "win32" ? "meta+h" : ""),
      ),
    ]),
  );
}
// Use physical key codes: Option on macOS changes event.key into characters
// such as ®, and an active Chinese keyboard may report Process instead.
function voiceShortcutFromEvent(event) {
  if (
    event.repeat ||
    ["Control", "Alt", "Shift", "Meta", "Fn"].includes(event.key)
  )
    return;
  const key = /^Key[A-Z]$/.test(event.code)
    ? event.code.slice(3).toLowerCase()
    : /^Digit[0-9]$/.test(event.code)
      ? event.code.slice(5)
      : event.code === "Space"
        ? "space"
        : /^F(?:[1-9]|1[0-2])$/.test(event.code)
          ? event.code.toLowerCase()
          : "";
  if (!key) throw Error("Enter a voice shortcut such as Ctrl+Shift+S or F2.");
  return voiceShortcut(
    [
      event.ctrlKey && "ctrl",
      event.altKey && "alt",
      event.shiftKey && "shift",
      event.metaKey && "meta",
      key,
    ]
      .filter(Boolean)
      .join("+"),
  );
}
function dictationShortcut(config, platform) {
  const method =
    voiceInput(config.voiceInput, platform) === "macos"
      ? "macos"
      : inputMethod(config.inputMethod);
  return voiceShortcut(
    config.voiceShortcuts?.[platform]?.[method] ??
      (method === "windows" && platform === "win32" ? "meta+h" : ""),
  );
}
function inputMethodReview(method, values = {}) {
  return method === "typeless" || values[method] === true;
}
function inputMethodReviews(values = {}) {
  return Object.fromEntries(
    Object.keys(inputMethodNames).map((method) => [
      method,
      inputMethodReview(method, values),
    ]),
  );
}

// An IME can commit text and submit a form with the same Return key. Keep the
// committed text for review; only a subsequent Return or click may send it.
class CompositionGuard {
  constructor(input) {
    this.composing = this.enter = this.settling = false;
    input.addEventListener("compositionstart", () => {
      this.composing = true;
    });
    input.addEventListener("compositionend", () => {
      this.composing = false;
      this.settling = true;
      clearTimeout(this.timer);
      this.timer = setTimeout(() => (this.settling = false), 0);
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter")
        this.enter =
          this.composing || event.isComposing || event.keyCode === 229;
    });
    input.addEventListener("keyup", (event) => {
      if (event.key === "Enter") setTimeout(() => (this.enter = false), 0);
    });
    input.addEventListener("blur", () => {
      this.enter = false;
    });
  }
  allowsSubmit() {
    return !this.composing && !this.enter && !this.settling;
  }
}

// Listen only to the focused command field, never other applications. IMEs
// can revise marked text; only committed, stable text may become a command.
class InputMethodListener {
  constructor(input, callbacks, settleMs = 1200) {
    this.input = input;
    this.cb = callbacks;
    this.settleMs = settleMs;
    this.generation = 0;
    input.addEventListener("compositionstart", () => {
      if (!this.active) return;
      clearTimeout(this.activationTimer);
      this.received = true;
      this.composing = true;
      this.prefix = input.value.slice(
        0,
        input.selectionStart ?? input.value.length,
      );
      this.suffix = input.value.slice(input.selectionEnd ?? input.value.length);
      clearTimeout(this.timer);
    });
    input.addEventListener("compositionupdate", (event) => {
      if (this.active) this.preview(this.prefix + event.data + this.suffix);
    });
    input.addEventListener("compositionend", () => {
      if (!this.active) return;
      this.composing = false;
      this.settling = true;
      const generation = this.generation;
      clearTimeout(this.commitTimer);
      this.commitTimer = setTimeout(() => {
        if (this.active && generation === this.generation) {
          this.settling = false;
          this.changed();
        }
      }, 0);
    });
    input.addEventListener("input", (event) => this.changed(event));
    input.addEventListener("beforeinput", (event) => {
      if (/Drop|history/.test(event.inputType || "")) this.stop("editing");
      else if (/Paste/.test(event.inputType || "")) this.requireReview();
    });
    input.addEventListener("keydown", (event) => {
      if (
        this.composing ||
        this.inputComposing ||
        this.settling ||
        event.isComposing ||
        event.keyCode === 229
      )
        return;
      if (event.key === "Escape" || event.key === "Enter")
        return this.stop("editing");
      if (
        event.key === "Backspace" ||
        event.key === "Delete" ||
        (event.key?.length === 1 &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.altKey)
      )
        this.requireReview();
    });
    input.addEventListener("blur", () => {
      if (!this.active) return;
      // Opening an IME's menu before its first text must not disarm the field.
      // This grace is bounded; once text arrives, focus loss cancels normally.
      if (!this.received && this.activationGraceMs) {
        clearTimeout(this.activationTimer);
        this.activationTimer = setTimeout(
          () => this.stop("activation"),
          this.activationGraceMs,
        );
      } else this.stop("focus");
    });
    input.addEventListener("focus", () => {
      if (this.active && !this.received) clearTimeout(this.activationTimer);
    });
  }
  start({ review = false, activationGraceMs = 0 } = {}) {
    this.stop();
    this.active = true;
    this.composing = this.inputComposing = this.settling = false;
    this.received = false;
    this.review = review;
    this.activationGraceMs = activationGraceMs;
    this.prefix = this.suffix = this.snapshot = "";
  }
  preview(text) {
    if (text === this.snapshot) return;
    this.snapshot = text;
    this.cb.caption(text);
  }
  requireReview() {
    if (!this.active) return;
    clearTimeout(this.timer);
    if (!this.review) {
      this.review = true;
      this.cb.reviewing?.();
    }
  }
  changed(event) {
    if (!this.active) return;
    if (this.input.ownerDocument.activeElement !== this.input)
      return this.stop("focus");
    if (/Paste/.test(event?.inputType || "")) this.requireReview();
    if (/Drop|history/.test(event?.inputType || ""))
      return this.stop("editing");
    this.inputComposing =
      event?.isComposing === true ||
      event?.inputType === "insertCompositionText";
    clearTimeout(this.activationTimer);
    if (this.input.value) this.received = true;
    clearTimeout(this.timer);
    this.preview(this.input.value);
    if (this.composing || this.inputComposing || !this.snapshot.trim()) return;
    const generation = this.generation,
      text = this.snapshot;
    this.timer = setTimeout(() => {
      if (
        !this.active ||
        this.composing ||
        this.inputComposing ||
        generation !== this.generation ||
        this.input.ownerDocument.activeElement !== this.input ||
        this.input.value !== text
      )
        return;
      this.stop();
      if (this.review) this.cb.review?.(text.trim());
      else this.cb.final(text.trim());
    }, this.settleMs);
  }
  stop(reason) {
    const wasActive = this.active;
    this.active = false;
    this.generation++;
    clearTimeout(this.timer);
    clearTimeout(this.commitTimer);
    clearTimeout(this.activationTimer);
    if (wasActive && reason) this.cb.stopped?.(reason);
  }
}

if (typeof module !== "undefined")
  module.exports = {
    voiceInput,
    migrateVoicePreferences,
    inputMethod,
    inputMethodName,
    inputMethodReview,
    inputMethodReviews,
    voiceShortcut,
    voiceShortcutFromEvent,
    voiceShortcuts,
    dictationShortcut,
    CompositionGuard,
    InputMethodListener,
  };
