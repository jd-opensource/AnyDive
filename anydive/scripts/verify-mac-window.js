// Exercise the shipped drag handler, preload IPC and native BrowserWindow.
// Synthetic Chromium mouse events need no Accessibility or screen permission.
const { app, BrowserWindow, ipcMain, screen } = require("electron");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { pathToFileURL } = require("node:url");
const { setTimeout: delay } = require("node:timers/promises");
const { execFileSync } = require("node:child_process");
const root = path.resolve(
  process.argv.find((arg) => arg.startsWith("--window-app-root="))?.slice(18) ||
    path.join(__dirname, "../app"),
);
const { MacWindow } = require(path.join(root, "mac-window"));
const directory = fs.mkdtempSync(path.join(os.tmpdir(), "anydive-window-"));
app.setPath("userData", directory);
app.once("quit", () => {
  fs.rmSync(directory, { recursive: true, force: true });
});
const timeout = setTimeout(() => app.exit(1), 20000);
let win, behavior;
const events = [];
ipcMain.on("windowDrag", (event, action, point) => {
  assert.equal(event.sender, win.webContents);
  assert.equal(event.senderFrame, win.webContents.mainFrame);
  events.push(action);
  behavior.drag(action, point);
});
async function until(test) {
  for (let i = 0; i < 100; i++) {
    if (await test()) return;
    await delay(20);
  }
  throw Error("Window interaction timed out");
}
app.whenReady().then(async () => {
  try {
    const native = require(path.join(root, "native"));
    if (
      !Number.isFinite(native.pointerActivity()) ||
      !Number.isFinite(native.inputActivity()) ||
      typeof native.inputHeld() !== "boolean"
    )
      throw Error("Native physical input observation is unavailable");
    execFileSync("/usr/bin/open", ["-a", "Finder"], { timeout: 5000 });
    await until(() => native.active() > 0);
    const previous = native.active();
    const html = path.join(directory, "window.html");
    fs.writeFileSync(
      html,
      `<!doctype html><meta charset="utf-8">
      <link rel="stylesheet" href="${pathToFileURL(path.join(root, "style.css"))}">
      <main class="mac"><form id="command" hidden><img alt="Drag" width="26"><input></form>
      <form id="settings"><header title="Drag to move AnyDive"><strong>AnyDive</strong>
      <button type="button" id="close">×</button></header><input id="field" value="editable"></form></main>
      <script>const $ = id => document.getElementById(id); const prefs = {platform:'darwin'};
      let clicks = 0; $('close').onclick = () => clicks++;</script>
      <script src="${pathToFileURL(path.join(root, "window-drag.js"))}"></script>`,
    );
    const area = screen.getPrimaryDisplay().workArea;
    win = new BrowserWindow({
      x: area.x + 40,
      y: area.y + 40,
      width: 480,
      height: 300,
      frame: false,
      transparent: true,
      resizable: false,
      movable: true,
      show: false,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        backgroundThrottling: false,
        preload: path.join(root, "preload.js"),
      },
    });
    behavior = new MacWindow(win, screen);
    assert.equal(win.isMovable(), true);
    assert.equal(win.isAlwaysOnTop(), true);
    behavior.setSettings(true);
    assert.equal(win.isAlwaysOnTop(), false);
    assert.equal(win.isVisibleOnAllWorkspaces(), false);
    await win.loadFile(html);
    win.show();
    await delay(200);
    const point = async (selector) =>
      win.webContents.executeJavaScript(`(() => {
        const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
        return {x:Math.round(r.x+r.width/2), y:Math.round(r.y+r.height/2)};
      })()`);
    const input = (type, point) =>
      win.webContents.sendInputEvent({
        type,
        ...point,
        globalX: win.getBounds().x + point.x,
        globalY: win.getBounds().y + point.y,
        button: "left",
        clickCount: 1,
        modifiers: type === "mouseMove" ? ["leftButtonDown"] : [],
      });
    assert.equal(
      await win.webContents.executeJavaScript(
        'getComputedStyle(document.querySelector("header")).webkitAppRegion',
      ),
      "no-drag",
    );
    const start = win.getBounds();
    const header = await point("header strong");
    input("mouseDown", header);
    await until(() => events.includes("start"));
    input("mouseMove", { x: header.x + 60, y: header.y + 30 });
    await until(() => win.getBounds().x === start.x + 60);
    input("mouseUp", header);
    await until(() => events.includes("end"));
    assert.equal(win.getBounds().y, start.y + 30);
    const moved = win.getBounds();
    const before = events.length;
    const button = await point("#close");
    input("mouseDown", button);
    input("mouseUp", button);
    await until(() => win.webContents.executeJavaScript("clicks === 1"));
    assert.equal(events.length, before);
    assert.deepEqual(win.getBounds(), moved);
    behavior.setSettings(false);
    assert.equal(win.isAlwaysOnTop(), true);
    assert.equal(native.focus(previous), true);
    await until(() => native.active() === previous);
    console.log(
      JSON.stringify({
        result: "passed",
        settingsNotOnTop: true,
        settingsStayOnTheirDesktop: true,
        compactFloating: true,
        rendererDragMovesNativeWindow: true,
        controlsRemainClickable: true,
        externalAppFocusRestored: true,
        physicalInputQueries: true,
      }),
    );
    clearTimeout(timeout);
    win.destroy();
    app.exit(0);
  } catch (error) {
    console.error(error);
    console.error(JSON.stringify({ events, bounds: win?.getBounds() }));
    clearTimeout(timeout);
    win?.destroy();
    app.exit(1);
  }
});
