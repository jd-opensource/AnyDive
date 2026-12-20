const { voiceShortcut } = require("./voice-input");
function accelerator(value) {
  const names = {
    ctrl: "Control",
    alt: "Alt",
    shift: "Shift",
    meta: "Super",
    space: "Space",
  };
  return value
    .split("+")
    .map((part) => names[part] || part.toUpperCase())
    .join("+");
}
class VoiceHotkey {
  constructor(shortcuts, invoke) {
    this.shortcuts = shortcuts;
    this.invoke = invoke;
    this.value = "";
  }
  set(value) {
    const next = voiceShortcut(value);
    if (next === this.value && !this.suspended) return;
    if (next && !this.shortcuts.register(accelerator(next), this.invoke))
      throw Error("This voice shortcut is in use. Choose another shortcut.");
    if (!this.suspended && this.value)
      this.shortcuts.unregister(accelerator(this.value));
    this.value = next;
    this.suspended = false;
  }
  capture(enabled) {
    if (!!this.suspended === enabled) return;
    if (enabled) {
      if (this.value) this.shortcuts.unregister(accelerator(this.value));
      this.suspended = true;
    } else {
      this.set(this.value);
    }
  }
}
module.exports = { VoiceHotkey };
