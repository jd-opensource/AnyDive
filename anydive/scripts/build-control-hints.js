const { execFileSync } = require("node:child_process");
const { mkdirSync } = require("node:fs");
const { join } = require("node:path");

function buildHints(root) {
  const framework = join(
    process.env.SystemRoot,
    "Microsoft.NET/Framework64/v4.0.30319",
  );
  mkdirSync(root, { recursive: true });
  execFileSync(
    join(framework, "csc.exe"),
    [
      "/nologo",
      "/optimize+",
      "/platform:x64",
      ...["WindowsBase", "UIAutomationClient", "UIAutomationTypes"].map(
        (name) => "/reference:" + join(framework, "WPF", name + ".dll"),
      ),
      "/out:" + join(root, "ControlHints.exe"),
      join(__dirname, "../packaging/native/ControlHints.cs"),
    ],
    { windowsHide: true, stdio: "inherit" },
  );
}
if (require.main === module && process.platform === "win32")
  buildHints(join(__dirname, "../.build"));
module.exports = buildHints;
