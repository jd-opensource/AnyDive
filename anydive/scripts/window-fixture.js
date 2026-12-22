// Separate ordinary desktop process for smoke-win32. No access to the user's profile.
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const dir = fs.mkdtempSync(path.join(app.getPath("temp"), "anydive-fixture-"));
app.setPath("userData", dir);
app.whenReady().then(async () => {
  app.setAccessibilitySupportEnabled(true);
  const win = new BrowserWindow({
    width: 580,
    height: 340,
    alwaysOnTop: true,
    autoHideMenuBar: true,
    title: process.argv.at(-1),
    webPreferences: { sandbox: true },
  });
  const html =
    "<style>body{margin:0}textarea{width:100%;height:100%;background:lightblue}button{position:absolute;top:10%;right:10%;width:90px;height:32px}</style><textarea autofocus onclick='if(document.title===&quot;Target&quot;)document.title=&quot;Focused&quot;'></textarea><button onclick='document.title=this.textContent'>Target</button>";
  await win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html));
  win.setTitle(process.argv.at(-1));
  win.on("page-title-updated", (_, title) => {
    if (title === "Target") console.log("HIT");
    if (title === "Focused") console.log("FOCUSED");
  });
  win.show();
  win.focus();
  console.log("READY");
  let previous = "";
  setInterval(async () => {
    if (win.isDestroyed()) return;
    const text = await win.webContents.executeJavaScript(
      'document.querySelector("textarea").value',
    );
    if (text !== previous) console.log(Buffer.from(text).toString("base64"));
    previous = text;
  }, 60);
  setTimeout(() => app.quit(), 16000);
});
