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
        "windows:list",
        "windows:beta",
        "windows:select",
        "voice",
        "save",
        "settings",
        "history",
        "taskStatus",
        "replyAudio",
        ...(process.platform === "win32"
          ? []
          : [
              "dryRun",
              "vision",
              "account",
              "localModels",
              "localSetup",
              "localGuide",
            ]),
        "pointerMode",
        "interfaceLanguage",
        "routerModels",
        "gatewayModels",
        "pilotCatalog",
        "checkPilotVoice",
        "permissions",
        "testScreen",
        "getKey",
      ].includes(name)
    )
      return ipc.invoke(name, ...args);
  },
});
