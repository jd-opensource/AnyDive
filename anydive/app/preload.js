const { contextBridge, ipcRenderer: ipc } = require("electron");
contextBridge.exposeInMainWorld("anydive", {
  on: (name, fn) => {
    if (["ui", "mark", "clear"].includes(name))
      ipc.on(name, (_, ...args) => fn(...args));
  },
  send: (name, ...args) => {
    if (
      [
        "resize",
        "windowDrag",
        "stop",
        "stopNarration",
        "narrationState",
        "hide",
        "result",
        "audio",
        "command",
        "warm",
      ].includes(name)
    )
      ipc.send(name, ...args);
  },
  invoke: (name, ...args) => {
    if (
      [
        "windows:apps",
        "windows:list",
        "windows:select",
        "voice",
        "dictation",
        "save",
        "savePermissionKey",
        "saveKey",
        "checkKey",
        "saveVoice",
        "saveGeneral",
        "captureVoiceHotkey",
        "macSpeechInfo",
        "testVoice",
        "settings",
        "permissionReminderSeen",
        "dryRun",
        ...(process.platform === "win32" ? [] : ["vision"]),
        "pointerMode",
        "interfaceLanguage",
        "account",
        "routerModels",
        "gatewayModels",
        "localModels",
        "localSetup",
        "localGuide",
        "permissions",
        "testScreen",
        "getKey",
      ].includes(name)
    )
      return ipc.invoke(name, ...args);
  },
});
