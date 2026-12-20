// Exercise the public framework and FFI on both macOS architectures. Vendor
// keyboards are not installed on CI; their voice UI still needs device tests.
const assert = require("node:assert/strict");
const { nativeInputSources } = require("../app/mac-input-method");
assert.equal(process.platform, "darwin");
const sources = nativeInputSources();
const current = sources.current();
const enabled = sources.list();
assert.ok(current, "macOS has no active input source");
assert.ok(
  enabled.some((source) => source.id === current),
  "active source missing from enabled keyboard list",
);
assert.ok(sources.select(current), "could not select the current keyboard");
assert.equal(sources.current(), current, "keyboard unexpectedly changed");
console.log(
  `macOS ${process.arch}: public input-source enumeration and selection passed (${enabled.length} enabled sources).`,
);
