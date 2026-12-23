// Explicit local-only unpacked build. Normal release file lists omit beta/.
const { build, Platform, Arch } = require("electron-builder");
if (process.platform !== "win32") throw Error("Windows only");
const betaNumber = process.argv[2] || "8";
if (!/^\d+$/.test(betaNumber)) throw Error("Use a numeric Beta build number.");
build({
  targets: Platform.WINDOWS.createTarget("dir", Arch.x64),
  publish: "never",
  config: {
    directories: { output: `dist/windows-local-beta.${betaNumber}` },
    extraMetadata: {
      version: `0.1.0-beta.${betaNumber}`,
      localWindowsBeta: true,
    },
    win: {
      executableName: "AnyDive Beta",
      files: [
        ...require("../package.json").build.win.files,
        "beta/*.js",
        "beta/*.css",
      ],
    },
  },
}).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
