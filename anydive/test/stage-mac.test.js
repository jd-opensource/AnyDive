const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { cleanBuildPaths } = require("../scripts/stage-mac");

test("Mac packaging strips current Koffi source prefixes without changing binary offsets", (t) => {
  fs.mkdirSync("dist", { recursive: true });
  const root = fs.mkdtempSync(path.resolve("dist/stage-test-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, "koffi.node");
  const suffix = "luigi/src/koffi/../../lib/native/base/base.hh\0TAIL";
  const data = Buffer.from("HEADER\0/Users/macos/" + suffix);
  fs.writeFileSync(file, data);
  cleanBuildPaths(file);
  const cleaned = fs.readFileSync(file);
  assert.equal(cleaned.length, data.length);
  assert.equal(cleaned.includes("/Users/"), false);
  assert.equal(cleaned.subarray(data.indexOf(suffix)).toString(), suffix);
  fs.writeFileSync(file, "HEADER\0/Users/unexpected/private/path\0");
  assert.throws(() => cleanBuildPaths(file), /Unexpected home directory/);
});
