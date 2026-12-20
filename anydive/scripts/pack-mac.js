const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
if (process.platform !== "darwin") throw Error("Requires macOS");
const folder = "dist/live",
  outputName = process.arch === "x64" ? "mac" : "mac-" + process.arch,
  bundle = path.resolve(folder, outputName, "AnyDive.app");
const pin = "dist/.anydive-identity";
fs.mkdirSync("dist", { recursive: true });
const { signingIdentity } = require("../app/compatibility");
const requested = signingIdentity(process.env, "dist");
const identities = execFileSync(
  "/usr/bin/security",
  ["find-identity", "-v", "-p", "codesigning"],
  { encoding: "utf8" },
);
const matches = Array.from(
  identities.matchAll(/\b([A-F0-9]{40}) "([^"]+)"/gi),
  (m) => ({ sha: m[1], name: m[2] }),
);
const candidates = matches.filter((m) =>
  m.name.startsWith("Developer ID Application:"),
);
const identity = requested
  ? matches.find((m) => m.sha === requested || m.name === requested)
  : candidates.length === 1
    ? candidates[0]
    : null;
if (requested && !identity)
  throw Error("Configured code-signing identity unavailable.");
if (!identity && matches.length)
  throw Error("Select the stable identity with ANYDIVE_SIGN_IDENTITY.");
const old = path.resolve("dist", outputName, "AnyDive.app");
const signing = (app) =>
  require("node:child_process").spawnSync(
    "codesign",
    ["-dv", "--verbose=4", app],
    { encoding: "utf8" },
  ).stderr;
if (
  !identity &&
  fs.existsSync(old) &&
  !signing(old).includes("Signature=adhoc")
)
  throw Error("Refusing to replace an identity-signed bundle with ad hoc.");
if (!identity)
  console.warn(
    "No code-signing identity found. Ad hoc updates can require renewed macOS consent.",
  );
require("./stage-mac")((cwd) =>
  execFileSync(
    "npm",
    [
      "run",
      "pack",
      "--",
      "--mac",
      "--" + process.arch,
      "--config.mac.identity=" + (identity?.sha || "-"),
      "--config.directories.output=" + path.resolve(folder),
      "--publish",
      "never",
    ],
    { stdio: "inherit", cwd },
  ),
);
for (const file of [
  bundle,
  path.join(bundle, "Contents/Resources/Screen.dylib"),
  path.join(bundle, "Contents/Resources/Speech.dylib"),
]) {
  execFileSync("codesign", ["--verify", "--deep", "--strict", file]);
  if (identity && !signing(file).includes("Authority=" + identity.name))
    throw Error("Unexpected signing identity.");
}
const playbackEnv = { ...process.env };
delete playbackEnv.ELECTRON_RUN_AS_NODE;
execFileSync(
  require("electron"),
  [
    path.resolve("scripts/verify-mac-window.js"),
    "--window-app-root=" + path.join(bundle, "Contents/Resources/app.asar/app"),
  ],
  { stdio: "inherit", env: playbackEnv, timeout: 30000 },
);
execFileSync(
  require("electron"),
  [
    path.resolve("scripts/verify-voice-playback.js"),
    "--voice-app-root=" + path.join(bundle, "Contents/Resources/app.asar/app"),
  ],
  { stdio: "inherit", env: playbackEnv, timeout: 45000 },
);
if (identity) fs.writeFileSync(pin, identity.sha + "\n");
if (process.argv.includes("--zip"))
  execFileSync("ditto", [
    "-c",
    "-k",
    "--sequesterRsrc",
    "--keepParent",
    bundle,
    path.resolve("dist", "AnyDive-mac-" + process.arch + ".zip"),
  ]);
if (process.argv.includes("--dmg")) {
  const staging = fs.mkdtempSync(path.join(folder, "image-"));
  const dmg = path.resolve("dist", "AnyDive-mac-" + process.arch + ".dmg");
  try {
    execFileSync("ditto", [bundle, path.join(staging, "AnyDive.app")]);
    fs.symlinkSync("/Applications", path.join(staging, "Applications"));
    execFileSync(
      "hdiutil",
      [
        "create",
        "-ov",
        "-volname",
        "AnyDive",
        "-fs",
        "HFS+",
        "-format",
        "UDZO",
        "-imagekey",
        "zlib-level=1",
        "-srcfolder",
        staging,
        dmg,
      ],
      { stdio: "inherit" },
    );
    execFileSync("hdiutil", ["verify", dmg], { stdio: "inherit" });
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}
