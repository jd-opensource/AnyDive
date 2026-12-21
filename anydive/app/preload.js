const { contextBridge, ipcRenderer: ipc } = require("electron");
contextBridge.exposeInMainWorld("anydive", {
  on: (name, fn) => {
    if (["ui", "mark", "clear"].includes(name))
      ipc.on(name, (_, ...args) => fn(...args));
  },
  send: (name, ...args) => {
    if (
      [
        "narrationState",
        "resize",
        "stop",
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
        "save",
        "settings",
        "history",
        "taskStatus",
        "replyAudio",
        "dryRun",
        ...(process.platform === "win32" ? [] : ["vision"]),
        "pointerMode",
        "interfaceLanguage",
        "account",
        "routerModels",
        "gatewayModels",
        "pilotCatalog",
        "checkPilotVoice",
        "localModels",
        "localSetup",
        "localGuide",
        "permissions",
        "openDictationSettings",
        "testScreen",
        "getKey",
      ].includes(name)
    )
      return ipc.invoke(name, ...args);
  },
});
