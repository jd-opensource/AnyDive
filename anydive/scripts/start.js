const { spawn } = require("node:child_process");
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const entry =
  process.platform === "win32" && process.argv[2] === "scripts/smoke.js"
    ? "scripts/smoke-windows.js"
    : process.argv[2] || ".";
const child = spawn(require("electron"), [entry, ...process.argv.slice(3)], {
  env,
  stdio: "inherit",
});
child.on("exit", (code) => (process.exitCode = code ?? 1));
