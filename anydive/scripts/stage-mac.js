const fs = require("node:fs");
const path = require("node:path");

function cleanBuildPaths(file) {
  if (!fs.realpathSync(file).startsWith(path.resolve("dist") + path.sep))
    throw Error("Expected a private staging copy");
  const data = fs.readFileSync(file);
  const paths =
    /\/Users\/[^/\0\s]+\/(?=projects\/tesseract-wasm\/|work\/rygel\/)/g;
  const text = data.toString("latin1");
  for (const match of text.matchAll(paths)) {
    const start = match.index;
    data.fill(47, start, start + match[0].length);
    data.write("source/", start, "ascii");
  }
  if (data.includes("/Users/"))
    throw Error("Unexpected home directory in " + path.basename(file));
  if (file.endsWith(".wasm") && !WebAssembly.validate(data))
    throw Error("Invalid WebAssembly module");
  fs.writeFileSync(file, data);
  // Removing build paths invalidates the staged Mach-O signature. The
  // speech ABI check loads this module before the final app signing pass.
  if (file.endsWith(".node")) {
    const { execFileSync } = require("node:child_process");
    execFileSync("/usr/bin/codesign", [
      "--force",
      "--sign",
      "-",
      "--timestamp=none",
      file,
    ]);
    execFileSync("/usr/bin/codesign", ["--verify", "--strict", file]);
  }
}

module.exports = (build) => {
  const stage = fs.mkdtempSync(path.resolve("dist/build-"));
  try {
    for (const file of [
      "app",
      "assets",
      "packaging",
      "scripts",
      "node_modules",
      "package.json",
      "package-lock.json",
      "LICENSE",
      "NOTICE.md",
      "NOTICE_zh.md",
      "README.md",
      "README_zh.md",
      "SECURITY.md",
      "SECURITY_zh.md",
      "docs",
      ".npmrc",
    ]) {
      fs.cpSync(file, path.join(stage, file), {
        recursive: true,
        verbatimSymlinks: true,
        mode: fs.constants.COPYFILE_FICLONE,
      });
    }
    for (const file of ["tesseract-core.wasm", "tesseract-core-fallback.wasm"])
      cleanBuildPaths(
        path.join(stage, "node_modules/tesseract-wasm/dist", file),
      );
    const arch = "darwin-" + process.arch;
    cleanBuildPaths(
      path.join(
        stage,
        "node_modules/@koromix/koffi-" + arch,
        "darwin_" + process.arch,
        "koffi.node",
      ),
    );
    build(stage);
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
};
