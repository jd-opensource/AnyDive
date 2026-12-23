// Separate ordinary desktop process for smoke-win32. No access to the user's profile.
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const dir = fs.mkdtempSync(path.join(app.getPath("temp"), "anydive-fixture-"));
app.setPath("userData", dir);
app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 580,
    height: 340,
    alwaysOnTop: true,
    autoHideMenuBar: true,
    title: process.argv.at(-1),
    webPreferences: { sandbox: true },
  });
  const html = `<style>
    body{margin:0}textarea{width:100%;height:100%;background:lightblue}
    button{position:absolute;top:10%;right:10%;width:90px;height:32px;border:0;background:#174e88;color:white}
    </style><textarea></textarea><button>Target</button>
    <script>
      const box = document.querySelector("textarea");
      const expected = "AnyDive 测试";
      document.querySelector("button").onclick = () => { document.title = "HIT"; };
      box.onclick = () => {
        if (document.title === "HIT" && document.activeElement === box)
          document.title = "FOCUSED";
      };
      box.oninput = () => {
        if (document.title === "FOCUSED" && box.value === expected)
          document.title = "TYPED";
      };
      box.onselect = () => {
        if (document.title === "TYPED" && box.value === expected &&
            box.selectionStart === 0 && box.selectionEnd === expected.length)
          document.title = "SELECTED";
      };
    </script>`;
  await win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html));
  win.setTitle(process.argv.at(-1));
  win.on("page-title-updated", (_, title) => {
    // Report only fixed milestones. Never forward text typed by the user.
    if (["HIT", "FOCUSED", "TYPED", "SELECTED"].includes(title))
      console.log(title);
  });
  win.show();
  win.focus();
  console.log("READY");
  setTimeout(() => app.quit(), 16000);
});
