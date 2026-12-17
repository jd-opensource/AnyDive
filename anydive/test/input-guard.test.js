const test = require("node:test");
const assert = require("node:assert/strict");
const {
  pointerMode,
  movedDuringAction,
  settlePointer,
  watchMovement,
  alignWindowsPointer,
  PointerAlignmentError,
  windowsTyping,
} = require("../app/input-guard");

const point = (x, y = 0) => ({ x, y });

test("Windows gamepad state cannot masquerade as typing or mask real keys", () => {
  const held = new Set();
  const state = (vk) => (held.has(vk) ? -32768 : 0);
  for (let vk = 0xc3; vk <= 0xda; vk++) held.add(vk);
  assert.equal(windowsTyping(state), false);
  for (const key of [8, 13, 16, 27, 65, 0xc0, 0xdb, 0xde]) {
    held.add(key);
    assert.equal(windowsTyping(state), true);
    held.delete(key);
  }
  assert.equal(
    windowsTyping(() => 1),
    false,
  );
});

test("pointer modes have bounded defaults even with malformed preferences", () => {
  for (const mode of [
    null,
    undefined,
    "",
    "off",
    "constructor",
    ["controller"],
    999,
  ]) {
    assert.equal(pointerMode(mode, "win32"), "standard");
    assert.equal(pointerMode(mode, "darwin"), "sensitive");
    assert.equal(pointerMode(mode, "linux"), "sensitive");
  }
  assert.equal(pointerMode("controller", "win32"), "controller");
});

test("action drift is relative to the target, including diagonal movement", () => {
  for (const [mode, limit] of [
    ["sensitive", 5],
    ["standard", 10],
    ["controller", 16],
  ]) {
    const target = point(-20, 80);
    for (let x = 0; x <= limit; x++)
      assert.equal(movedDuringAction(mode, target, point(x - 20, 80)), false);
    assert.equal(movedDuringAction(mode, target, point(limit - 20, 81)), true);
    assert.equal(movedDuringAction(mode, target, point(-20, 79 - limit)), true);
  }
});

test("a posted move still in flight is waited for instead of read as a takeover", async () => {
  const target = point(907, 491);
  const positions = [point(1467, 932), point(1467, 932), point(1200, 700)];
  let reads = 0;
  const waits = [];
  const arrived = await settlePointer(
    "sensitive",
    target,
    async () => positions[reads++] ?? point(909, 493),
    { wait: async (ms) => waits.push(ms) },
  );
  assert.equal(arrived, true);
  assert.equal(reads, 4);
  assert.deepEqual(waits, [10, 10, 10]);
  assert.equal(movedDuringAction("sensitive", target, point(909, 493)), false);
});

test("a pointer that never reaches the target stops waiting and still fails the check", async () => {
  const target = point(197, 60);
  let reads = 0;
  const arrived = await settlePointer(
    "controller",
    target,
    async () => (reads++, point(756, 123)),
    { timeout: 50, interval: 10, wait: async () => {} },
  );
  assert.equal(arrived, false);
  assert.equal(reads, 5);
  assert.equal(movedDuringAction("controller", target, point(756, 123)), true);
});

test("a cancelled action stops waiting for the pointer at once", async () => {
  let reads = 0;
  const arrived = await settlePointer(
    "standard",
    point(0, 0),
    async () => (reads++, point(500, 500)),
    { live: () => false, wait: async () => {} },
  );
  assert.equal(arrived, false);
  assert.equal(reads, 0);
});

test("standard tolerates seven pixels of stick drift, sensitive keeps the old thresholds", () => {
  for (const [mode, limit] of [
    ["standard", 10],
    ["sensitive", 6],
  ]) {
    const moved = watchMovement(mode);
    for (let i = 0; i <= limit; i++)
      assert.equal(moved(point(i), 45 * i), false);
    assert.equal(moved(point(limit + 1), 45 * (limit + 1)), true);
    assert.equal(watchMovement(mode)(point(300), 0), false);
  }
});

test("Controller tolerates slow drift while waiting but stops at the outer limit", () => {
  const moved = watchMovement("controller");
  for (let i = 0; i <= 64; i++) assert.equal(moved(point(i), 45 * i), false);
  assert.equal(moved(point(65), 45 * 65), true);
});

test("Controller still catches deliberate jumps and sustained movement", () => {
  const jump = watchMovement("controller");
  jump(point(0), 0);
  assert.equal(jump(point(17), 10000), true);

  const sustained = watchMovement("controller");
  sustained(point(0), 0);
  assert.equal(sustained(point(8), 45), false);
  assert.equal(sustained(point(16), 90), false);
  assert.equal(sustained(point(24), 135), true);

  const stalled = watchMovement("controller");
  stalled(point(0), 0);
  assert.equal(stalled(point(16), 10000), false);
  assert.equal(stalled(point(20), 10045), true);
});

test("125% Windows scaling verifies the actual pixel even when the logical point rounds down", () => {
  const target = point(1094, 461);
  const screen = {
    dipToScreenPoint: ({ x, y }) =>
      point(Math.round(1.25 * x), Math.round(1.25 * y)),
    screenToDipPoint: ({ x, y }) => point(x / 1.25, y / 1.25),
    getCursorScreenPoint: () => point(1094, 460),
  };
  const moves = [];
  const driver = {
    cursorPosition: () => point(1368, 576),
    move: (p) => moves.push(p),
    typing: () => false,
    physicalClick: () => false,
  };
  alignWindowsPointer(target, screen, driver, "standard");
  assert.deepEqual(moves, []);
  // The opposite case must not pass just because the DIP values match.
  screen.getCursorScreenPoint = () => target;
  driver.cursorPosition = () => point(1368, 577);
  assert.throws(
    () => alignWindowsPointer(target, screen, driver, "standard"),
    PointerAlignmentError,
  );
  assert.deepEqual(moves, [point(1368, 576), point(1368, 576)]);
});

test("Windows retries transient stick drift once and requires an exact final cursor position", () => {
  const target = point(-500, 300);
  for (const [mode, offset, finalOffset, attempts, ok] of [
    ["controller", 1, 0, 2, true],
    ["controller", 16, 0, 2, true],
    ["controller", 16, 1, 2, false],
    ["controller", 17, 0, 1, false],
    ["standard", 10, 0, 2, true],
    ["standard", 11, 0, 1, false],
    ["sensitive", 6, 0, 1, false],
  ]) {
    const moves = [];
    const screen = {
      dipToScreenPoint: ({ x, y }) => point(2 * x, 2 * y),
      screenToDipPoint: ({ x, y }) => point(x / 2, y / 2),
    };
    const driver = {
      cursorPosition: () =>
        point(-1000 + 2 * [1, offset, finalOffset][moves.length], 600),
      move: (p) => moves.push(p),
      typing: () => false,
      physicalClick: () => false,
    };
    const click = () => alignWindowsPointer(target, screen, driver, mode);
    if (ok) assert.doesNotThrow(click);
    else if (attempts === 1) assert.throws(click, /took control/);
    else assert.throws(click, PointerAlignmentError);
    assert.deepEqual(moves, Array(attempts).fill(point(-1000, 600)));
  }
});

test("alignment never pulls the pointer back on physical takeover", () => {
  const screen = { dipToScreenPoint: (p) => p, screenToDipPoint: (p) => p };
  for (const input of ["motion", "keyboard", "mouse"]) {
    const driver = {
      cursorPosition: () => point(input === "motion" ? 11 : 1),
      move: () => assert.fail("Unexpected pointer movement"),
      typing: () => input === "keyboard",
      physicalClick: () => input === "mouse",
    };
    assert.throws(
      () => alignWindowsPointer(point(0), screen, driver, "standard"),
      /took control/,
    );
  }
});
