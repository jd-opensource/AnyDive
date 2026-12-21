const { test } = require("node:test");
const assert = require("node:assert/strict");

Object.defineProperty(process, "platform", { value: "win32" });
const sent = [],
  mouse = [],
  down = new Set();
let stationary = false,
  failMove = false,
  failMoveCount = 0,
  lastError = 0;
const user32 = {
  func: (signature) =>
    signature.includes("GetSystemMetrics")
      ? (n) => (stationary ? { 76: 0, 77: 0, 78: 2560, 79: 1440 }[n] : 1)
      : signature.includes("GetCursorPos")
        ? (b) => {
            b.writeInt32LE(stationary ? 970 : 0, 0);
            b.writeInt32LE(stationary ? 511 : 0, 4);
            return 1;
          }
        : signature.includes("SetLastError")
          ? (value) => {
              lastError = value;
            }
          : signature.includes("GetLastError")
            ? () => lastError
            : signature.includes("SetCursorPos")
              ? () => {
                  if (stationary) return 0;
                  if (!failMove && !failMoveCount) return 1;
                  assert.equal(lastError, 0);
                  lastError = 5;
                  if (failMoveCount) failMoveCount--;
                  return 0;
                }
              : signature.includes("GetAsyncKeyState")
                ? (vk) => (down.has(vk) ? -32768 : 0)
                : signature.includes("SendInput")
                  ? (count, input) => {
                      const offset = process.arch === "ia32" ? 4 : 8;
                      if (!input.readUInt32LE(0))
                        mouse.push([
                          input.readUInt32LE(offset + 12),
                          0,
                          0,
                          input.readUInt32LE(offset + 8),
                        ]);
                      else sent.push(Buffer.from(input));
                      return count;
                    }
                  : () => 1,
};
const koffi = require.resolve("koffi");
require.cache[koffi] = {
  id: koffi,
  filename: koffi,
  loaded: true,
  exports: { load: () => user32 },
};
const driver = require("../app/native");

test("a keypad digit held before submit cannot immediately pause or re-pause a task", () => {
  try {
    down.add(0x69);
    assert.equal(driver.typing(), true);
    for (const command of ["submit", "resume"]) {
      driver.beginKeyboardWatch();
      assert.equal(driver.typing(), false, command);
      assert.equal(driver.typing(), false, "next model turn");
      for (const key of [0x68, 65, 13, 27, 17, 91]) {
        down.add(key);
        assert.equal(driver.typing(), true, "new key must interrupt");
        down.delete(key);
      }
      driver.endKeyboardWatch();
      assert.equal(driver.typing(), true);
    }
    driver.beginKeyboardWatch();
    down.clear();
    assert.equal(driver.typing(), false);
    down.add(0x69);
    assert.equal(driver.typing(), true, "same key pressed again");
    for (const key of [65, 13, 27, 16, 17, 18, 91]) {
      down.add(key);
      driver.beginKeyboardWatch();
      assert.equal(driver.typing(), true, "held non-keypad key");
      down.delete(key);
    }
  } finally {
    driver.endKeyboardWatch();
    down.clear();
  }
});

test("failed Windows movement captures native diagnostics without sending a click", () => {
  failMove = true;
  lastError = 87;
  try {
    assert.throws(
      () => driver.move({ x: 381, y: 979 }),
      (error) => {
        assert.equal(error.win32Error, 5);
        assert.match(error.message, /could not move the pointer/);
        assert.deepEqual(error.nativeDiagnostic.setCursorPos, [
          { moved: false, error: 5 },
          { moved: false, error: 5 },
          { moved: false, error: 5 },
        ]);
        assert.equal(error.nativeDiagnostic.sendInput.sent, false);
        assert.equal(error.nativeDiagnostic.cursorAvailable, true);
        return true;
      },
    );
    assert.deepEqual(mouse, []);
  } finally {
    failMove = false;
  }
});

test("replay native stationary first frame at 125% scale with an accepted SendInput", () => {
  stationary = true;
  try {
    const before = { x: 970, y: 511 };
    driver.move(before);
    assert.deepEqual(mouse, []);
    assert.throws(
      () => driver.move({ x: 964, y: 506 }),
      (error) => {
        const diagnostic = error.nativeDiagnostic;
        assert.equal(error.win32Error, undefined);
        assert.deepEqual(diagnostic.before, before);
        assert.deepEqual(diagnostic.actual, before);
        assert.equal(diagnostic.sameForeground, true);
        assert.deepEqual(diagnostic.sendInput, {
          sent: true,
          sentCount: 1,
          error: 0,
        });
        assert.deepEqual(
          diagnostic.setCursorPos,
          Array(3).fill({ moved: false, error: 0 }),
        );
        return true;
      },
    );
    assert.deepEqual(mouse.splice(0), [[0xc001, 0, 0, 0]]);
  } finally {
    stationary = false;
  }
});

test("Windows retries one transient SetCursorPos failure", () => {
  failMoveCount = 1;
  assert.doesNotThrow(() => driver.move({ x: 384, y: 354 }));
  assert.equal(failMoveCount, 0);
});

test("Pilot recognises its own drag and held modifier but yields to manual input", () => {
  driver.mouseButton({}, true);
  down.add(1);
  assert.equal(driver.physicalClick(), false);
  down.add(2);
  assert.equal(driver.physicalClick(), true);
  down.delete(2);
  driver.mouseButton({}, false);
  assert.equal(driver.physicalClick(), true);
  down.clear();
  driver.modifier("shift", true);
  down.add(16);
  down.add(160);
  assert.equal(driver.typing(), false);
  down.add(161);
  assert.equal(driver.typing(), true);
  down.delete(161);
  driver.modifier("shift", false);
  assert.equal(driver.typing(), true);
  down.clear();
  sent.length = 0;
  driver.scroll(-120, 40);
  assert.deepEqual(
    mouse.splice(0).map((a) => [a[0], a[3]]),
    [
      [2, 0],
      [4, 0],
      [2048, 120],
      [4096, 40],
    ],
  );
});
const events = () =>
  sent
    .splice(0)
    .map((b) => ({ vk: b.readUInt16LE(8), flags: b.readUInt32LE(12) }));

test("Windows checks the foreground HWND against Electron's window handle", () => {
  const handle = (value) => {
    const buffer = Buffer.alloc(8);
    buffer.writeBigUInt64LE(BigInt(value));
    return buffer;
  };
  assert.equal(driver.isForeground(handle(1)), true);
  assert.equal(driver.isForeground(handle(2)), false);
  assert.equal(driver.isForeground(handle(1).subarray(0, 4)), true);
  assert.equal(driver.isForeground(handle(0)), undefined);
  assert.equal(driver.isForeground(Buffer.alloc(2)), undefined);
  assert.equal(driver.isForeground(1), undefined);
});

test("Pilot taps the left Windows key once with an extended key up", () => {
  const { parse } = require("../app/pilot/dsl");
  const [step] = parse("press META");
  driver.press(step.text);
  assert.deepEqual(events(), [
    { vk: 91, flags: 1 },
    { vk: 91, flags: 3 },
  ]);
});

test("Windows marks navigation keys as extended so Shift survives Num Lock", () => {
  driver.press("shift+home");
  assert.deepEqual(events(), [
    { vk: 16, flags: 0 },
    { vk: 36, flags: 1 },
    { vk: 36, flags: 3 },
    { vk: 16, flags: 2 },
  ]);
  driver.press("ctrl+shift+left");
  assert.deepEqual(events(), [
    { vk: 17, flags: 0 },
    { vk: 16, flags: 0 },
    { vk: 37, flags: 1 },
    { vk: 37, flags: 3 },
    { vk: 16, flags: 2 },
    { vk: 17, flags: 2 },
  ]);
  const navigation = {
    pageup: 33,
    pagedown: 34,
    end: 35,
    home: 36,
    left: 37,
    up: 38,
    right: 39,
    down: 40,
    delete: 46,
  };
  for (const [name, vk] of Object.entries(navigation)) {
    driver.press(name);
    assert.deepEqual(events(), [
      { vk, flags: 1 },
      { vk, flags: 3 },
    ]);
  }
  for (const [name, vk] of [
    ["enter", 13],
    ["a", 65],
  ]) {
    driver.press(name);
    assert.deepEqual(events(), [
      { vk, flags: 0 },
      { vk, flags: 2 },
    ]);
  }
  driver.type("!%&'(");
  for (const { vk, flags } of events())
    assert.ok(vk === 0 && (flags === 4 || flags === 6));
});
