const { existsSync } = require("node:fs");
const { join } = require("node:path");
module.exports = async ({
  appOutDir,
  electronPlatformName,
  arch,
  packager,
}) => {
  const cpu = require("builder-util").Arch[arch];
  const root =
    electronPlatformName === "darwin"
      ? join(
          appOutDir,
          packager.appInfo.productFilename + ".app",
          "Contents",
          "Resources",
        )
      : join(appOutDir, "resources");
  if (electronPlatformName === "darwin") {
    for (const name of ["Screen", "Speech"]) {
      require("node:child_process").execFileSync(
        "xcrun",
        [
          "swiftc",
          "-O",
          "-target",
          (cpu === "x64" ? "x86_64" : cpu) + "-apple-macosx13.0",
          "-emit-library",
          "-module-name",
          "AnyDive" + name,
          "-Xlinker",
          "-install_name",
          "-Xlinker",
          "@rpath/" + name + ".dylib",
          "packaging/native/" + name + ".swift",
          "-o",
          join(root, name + ".dylib"),
        ],
        { stdio: "inherit" },
      );
    }
    require("node:child_process").execFileSync(
      process.execPath,
      ["scripts/verify-speech.js", join(root, "Speech.dylib")],
      { stdio: "inherit" },
    );
  }
  const entries = require("@electron/asar")
    .listPackage(join(root, "app.asar"))
    .map((s) => s.replaceAll("\\", "/"));
  const beta =
    electronPlatformName === "win32" &&
    packager.config.extraMetadata?.localWindowsBeta === true;
  const labFiles = [
    "/beta",
    "/beta/lab.js",
    "/beta/cases.js",
    "/beta/profile.js",
    "/beta/observations.js",
    "/beta/panel.js",
    "/beta/panel.css",
    "/beta/icon-detail.js",
    "/beta/icon-regions.js",
  ];
  if (beta && !labFiles.every((file) => entries.includes(file)))
    throw Error("Incomplete local Windows beta");
  const extra = entries.find(
    (s) =>
      !(beta && labFiles.includes(s)) &&
      !/^\/(app|assets|node_modules|package\.json)(\/|$)/.test(s),
  );
  if (extra || !entries.includes("/app/main.js"))
    throw Error(
      "Unexpected package contents: " + (extra || "missing app/main.js"),
    );
  const buildTool = entries.find((s) =>
    /\/node_modules\/(?:@electron\/asar|electron-builder|electron-winstaller|glob)\/package\.json$/.test(
      s,
    ),
  );
  if (buildTool)
    throw Error("Unexpected build dependency in app: " + buildTool);
  for (const file of [
    "/app/compatibility.js",
    "/app/dictation.js",
    "/app/native-dictation.js",
    "/app/mac-speech.js",
    "/app/narrator.js",
    "/app/pilot/memory.js",
    "/app/pilot/task-memory.js",
    "/app/speech-models.js",
    "/app/silero.js",
    "/app/pilot/stream.js",
    "/assets/silero_vad.onnx",
    "/assets/silero-license.txt",
    "/node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm",
    "/app/deepseek.js",
    "/app/voice-playback.js",
    "/app/responses.js",
    "/app/applications.js",
    "/app/documents.js",
    "/app/freefall/plan.js",
    "/app/freefall/change.js",
    "/app/freefall/safety.js",
    "/app/freefall/redact.js",
    "/app/bar-bounds.js",
    "/app/gateway-url.js",
    "/app/chat-stream.js",
    "/app/controls/worker.js",
    "/app/controls/review-preload.js",
    "/app/controls/review.html",
    "/app/controls/review.css",
    "/app/controls/mac.js",
    "/app/controls/linux.js",
    "/app/label-worker.js",
    "/node_modules/tesseract-wasm/dist/tesseract-core.wasm",
    "/node_modules/tesseract-wasm/dist/tesseract-core-fallback.wasm",
    "/node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz",
  ]) {
    if (!entries.includes(file))
      throw Error("Missing application file: " + file);
  }
  if (electronPlatformName === "linux") return;
  if (electronPlatformName === "win32") {
    if (existsSync(join(root, "ControlHints.exe")))
      throw Error("Unexpected UI Automation helper in Windows package.");
    if (
      entries.some((s) =>
        /\/(?:preferences\.json|model-profile\.bin|\.env(?:\..*)?|[^/]+\.(?:key|pem|pfx|p12|log))$/i.test(
          s,
        ),
      )
    )
      throw Error("Local settings or credentials found in Windows package.");
    if (
      entries.some((file) =>
        [
          "/app/controls/windows.js",
          "/app/windows/launch.js",
          "/app/windows/beta-trace.js",
          "/app/windows/trace-store.js",
          "/app/voice-prefix.js",
        ].includes(file),
      )
    )
      throw Error("Unexpected development or nonvisual Windows component.");
    for (const name of [
      "chat.js",
      "click-loop.js",
      "grounding.js",
      "visual.js",
      "visual-centers.js",
      "narration.js",
      "scope.js",
      "trace.js",
      "trace-view.js",
      "bar.css",
      "bar.js",
      "pointer.css",
      "pointer.js",
    ]) {
      if (!entries.includes("/app/windows/" + name))
        throw Error("Missing Windows component: " + name);
    }
  }
  const name = "koffi-" + electronPlatformName + "-" + cpu;
  if (
    !existsSync(
      join(
        root,
        "app.asar.unpacked",
        "node_modules",
        "@koromix",
        name,
        electronPlatformName + "_" + cpu,
        "koffi.node",
      ),
    )
  )
    throw Error(
      "Missing " +
        name +
        ". Install dependencies on the target platform before packaging.",
    );
};
