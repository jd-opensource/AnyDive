const { test } = require("node:test");
const assert = require("node:assert/strict");

Object.defineProperty(process, "platform", { value: "darwin" });
let front = 41;
const delivered = [];
const taps = [];
const functions = {
  objc_getClass: (name) => name,
  sel_registerName: (name) => name,
  objc_msgSend: (receiver, name, value) => {
    if (name === "sharedWorkspace") return "workspace";
    if (name === "frontmostApplication") return front;
    if (name === "processIdentifier") return receiver;
    if (name === "runningApplicationWithProcessIdentifier:") return value;
    if (name === "activateWithOptions:") {
      assert.equal(value, 2);
      front = receiver;
      return true;
    }
    assert.fail(name);
  },
  CGEventCreateKeyboardEvent: (_, key, down) => ({ key, down }),
  CGEventSetFlags() {},
  CGEventPostToPid: (pid, e) => {
    delivered.push([pid, e.key, e.down]);
    if (e.down) front = 42;
  },
  CGEventPost: (tap, e) => {
    taps.push(tap);
    delivered.push(["global", e.key, e.down]);
  },
  CFRelease() {},
};
const koffi = require.resolve("koffi");
require.cache[koffi] = {
  loaded: true,
  exports: {
    struct: () => null,
    load: () => ({
      func: (signature) => functions[signature.match(/(\w+)\(/)?.[1]],
    }),
  },
};
const driver = require("../app/native");

test("Mac window focus restoration remembers external apps and rejects AnyDive itself", () => {
  front = 41;
  assert.equal(driver.active(), 41);
  front = process.pid;
  assert.equal(driver.active(), null);
  assert.equal(driver.focus(41), true);
  assert.equal(driver.active(), 41);
  for (const target of [process.pid, null, 0, -1, NaN])
    assert.equal(driver.focus(target), false);
  assert.equal(driver.active(), 41);
});

test("Mac Escape targets the same foreground process for both events, then follows focus", () => {
  front = 41;
  driver.press("escape");
  driver.press("Escape");
  assert.deepEqual(delivered.splice(0), [
    [41, 53, true],
    [41, 53, false],
    [42, 53, true],
    [42, 53, false],
  ]);
});

test("Mac Escape never falls back to global input when the foreground app is unavailable", () => {
  for (front of [null, 0, -1, process.pid]) {
    assert.throws(() => driver.press("escape"), /No foreground app/);
  }
  assert.deepEqual(delivered, []);
});

test("Mac shortcuts and modified Escape keep their normal system route", () => {
  front = null;
  driver.press("primary+space");
  driver.press("shift+escape");
  assert.deepEqual(delivered.splice(0), [
    ["global", 55, true],
    ["global", 49, true],
    ["global", 49, false],
    ["global", 55, false],
    ["global", 56, true],
    ["global", 53, true],
    ["global", 53, false],
    ["global", 56, false],
  ]);
  assert(taps.length > 0);
  assert(
    taps.every((tap) => tap === 1),
    "Generated keys must bypass the physical HID event state",
  );
});
