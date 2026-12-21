const test = require("node:test");
const assert = require("node:assert/strict");
const {
  pointerMode,
  actionGuard,
  inputReason,
  Takeover,
  movedDuringAction,
  watchMovement,
  alignWindowsPointer,
  PointerAlignmentError,
  windowsTyping,
  heldKeypadDigits,
} = require("../app/input-guard");

const point = (x, y = 0) => ({ x, y });

test("a fresh press of a carried keypad digit between keyboard checks interrupts", () => {
  const state = (key) => (key === 0x60 ? -32768 : 0);
  const carried = heldKeypadDigits(state);
  assert.equal(windowsTyping(state, undefined, carried), false);
  assert.equal(
    windowsTyping((key) => (key === 0x60 ? -32767 : 0), undefined, carried),
    true,
  );
  assert.equal(windowsTyping(state, undefined, carried), true);
});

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
  for (const mode of [null, "", "off", "constructor", ["controller"], 999]) {
    assert.equal(pointerMode(mode), "smart");
  }
  assert.equal(pointerMode(), "autonomous");
  for (const mode of [
    "autonomous",
    "smart",
    "sensitive",
    "standard",
    "controller",
  ])
    assert.equal(pointerMode(mode), mode);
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

const windows = process.platform === "win32";

test("Smart ignores jitter, a bump and its return, including a stationary offset", () => {
  for (const x of [5, 7, 20, 40, 119]) {
    const moved = watchMovement("smart");
    assert.equal(moved(point(0), 0), false);
    assert.equal(moved(point(x), 24), false);
    assert.equal(moved.pending, !windows && x > 5);
    assert.equal(moved(point(x), 249), false);
    assert.equal(moved.pending, false);
    assert.equal(moved(point(x), 900), false);
    assert.deepEqual(moved.origin, point(0));
    assert.equal(moved(point(0), 930), false);
    assert.equal(moved(point(0), 1200), false);
    assert.equal(moved.pending, false);
  }
});

test("Smart detects large jumps and applies platform-specific sustained movement rules", () => {
  const jump = watchMovement("smart");
  jump(point(0), 0);
  assert.equal(jump(point(72, 96), 24), true);
  const moved = watchMovement("smart");
  moved(point(0), 0);
  for (let i = 1; i <= 6; i++)
    assert.equal(moved(point(i * 10), i * 50), false);
  assert.equal(moved(point(70), 350), !windows);
  const stalled = watchMovement("smart");
  stalled(point(0), 0);
  assert.equal(stalled(point(20), 25), false);
  assert.equal(stalled(point(22), 1000), false);
  assert.equal(stalled(point(22), 1250), false);
  assert.equal(stalled.pending, false);
});

test("A click, key or focused bar interrupts even during Smart settling", async () => {
  for (const [click, key, focused, message] of [
    [true, false, false, /Mouse click/],
    [false, true, false, /Keyboard input/],
    [false, false, true, /Input bar/],
  ]) {
    let polls = 0;
    const check = actionGuard({
      mode: "smart",
      point: () => point(40),
      taken: () =>
        ++polls > (windows ? 0 : 1) &&
        inputReason({ physicalClick: () => click, typing: () => key }, focused),
      move: assert.fail,
    });
    await assert.rejects(check(point(0), { align: true }), message);
    assert.equal(polls, windows ? 1 : 2);
  }
});

test("Smart never clicks through a failed pointer correction or overrides strict mode", async () => {
  let attempts = 0;
  const check = actionGuard({
    mode: "smart",
    point: () => point(3),
    taken: () => false,
    move: () => attempts++,
  });
  await assert.rejects(check(point(0), { align: true }), /off target/);
  assert.equal(attempts, 1);
  await assert.rejects(check(point(30), { strict: true }), Takeover);
  assert.equal(attempts, 1);
});

test("Smart settles after returning to the origin even with 0–2 px jitter", () => {
  const moved = watchMovement("smart");
  for (const [i, x] of [0, 20, 0, 2, 0, 2, 0, 2, 0, 2].entries()) {
    assert.equal(moved(point(x), i * 50), false);
    if (i === 6) assert.equal(moved.pending, !windows);
    if (i >= 7) assert.equal(moved.pending, false);
  }
  assert.equal(moved(point(20), 500), false);
  assert.equal(moved.pending, !windows);
  assert.equal(moved(point(120), 510), true);
});

test("Small steps accumulate into takeover only outside Windows", () => {
  const moved = watchMovement("smart");
  moved(point(0), 0);
  for (let i = 0; i < 30; i++)
    assert.equal(moved(point(10 + i), 10 + i * 10), false);
  assert.equal(moved(point(40), 310), !windows);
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

test("Smart clears only the settled Windows position and still verifies the final physical pixel", async () => {
  const target = point(1094, 461);
  const screen = {
    dipToScreenPoint: ({ x, y }) =>
      point(Math.round(1.25 * x), Math.round(1.25 * y)),
    screenToDipPoint: ({ x, y }) => point(x / 1.25, y / 1.25),
  };
  let physical = point(1418, 576);
  const moves = [];
  const driver = {
    cursorPosition: () => physical,
    move: (p) => {
      moves.push(p);
      physical = p;
    },
    typing: () => false,
    physicalClick: () => false,
  };
  const alignPhysical = (p, settled) =>
    alignWindowsPointer(p, screen, driver, "smart", settled);
  const check = actionGuard({
    mode: "smart",
    point: () =>
      point(Math.floor(physical.x / 1.25), Math.floor(physical.y / 1.25)),
    taken: () => false,
    move: assert.fail,
    alignPhysical,
  });
  await check(target, { align: true });
  await check(target, { align: true });
  assert.deepEqual(moves, [point(1368, 576)]);
  physical = point(1430, 576);
  assert.throws(() => alignPhysical(target, point(1134, 460)), Takeover);
  physical = point(1418, 576);
  driver.physicalClick = () => true;
  assert.throws(() => alignPhysical(target, point(1134, 460)), Takeover);
  assert.equal(moves.length, 1);
  driver.physicalClick = () => false;
  driver.move = (p) => moves.push(p);
  assert.throws(() => alignPhysical(target, point(1134, 460)), Takeover);
  assert.equal(moves.length, 2);
});

test("Autonomous tolerates a bump, checks context and waits for an exact landing", async () => {
  let cursor = point(40);
  let checks = 0,
    moves = 0;
  const check = actionGuard({
    mode: "autonomous",
    taken: () => false,
    clicks: { changed: () => false },
    checkContext() {
      checks++;
    },
    point: () => cursor,
    move(p) {
      moves++;
      setTimeout(() => {
        cursor = p;
      }, 40);
    },
  });
  await check(point(0));
  await check(point(0), { align: true });
  assert.equal(moves, 1);
  assert.deepEqual(cursor, point(0));
  assert(checks >= 3);
  const moved = watchMovement();
  assert.equal(moved(point(0), 0), false);
  assert.equal(moved(point(120), 20), true);
});
test("Autonomous never dispatches a failed correction and honors cancellation", async () => {
  const { Reobserve } = require("../app/input-guard");
  for (const cancel of [false, true]) {
    const ctrl = new AbortController();
    const check = actionGuard({
      mode: "autonomous",
      point: () => point(50),
      taken: () => false,
      signal: ctrl.signal,
      move() {
        if (cancel) ctrl.abort();
      },
    });
    await assert.rejects(
      check(point(0), { align: true }),
      cancel ? { name: "AbortError" } : Reobserve,
    );
  }
});

test("Autonomous and Smart use the same sustained motion and held input thresholds", async () => {
  for (const mode of ["autonomous", "smart"]) {
    const moved = watchMovement(mode);
    moved(point(0), 0);
    for (let i = 1; i <= 6; i++)
      assert.equal(moved(point(i * 10), i * 50), false);
    assert.equal(moved(point(70), 350), !windows);
    const check = actionGuard({
      mode,
      point: () => point(6),
      taken: () => false,
      move: assert.fail,
    });
    await assert.rejects(check(point(0), { strict: true }), /Pointer moved/);
  }
});
test("Autonomous checks clicks and keys while waiting for a pointer correction", async () => {
  for (const keyboard of [false, true]) {
    let sent = false;
    const check = actionGuard({
      mode: "autonomous",
      point: () => point(2),
      taken: () => inputReason({ typing: () => keyboard && sent }, false),
      clicks: { changed: () => !keyboard && sent },
      move: () => {
        sent = true;
      },
    });
    await assert.rejects(
      check(point(0), { align: true }),
      keyboard ? /Keyboard input/ : /Mouse click/,
    );
  }
});

test("a delayed posted move only gets grace at its exact previous position", async () => {
  const postedFrom = point(1467, 932);
  const target = point(907, 491);
  for (const mode of [
    "autonomous",
    "smart",
    "sensitive",
    "standard",
    "controller",
  ]) {
    let reads = 0;
    const check = actionGuard({
      mode,
      point: () => (++reads <= 2 ? { ...postedFrom } : target),
      taken: () => false,
      move: assert.fail,
    });
    assert.deepEqual(await check(target, { postedFrom }), target);
    assert.equal(reads, 3);
  }
});

test("a stale move times out without retrying or dispatching a click", async () => {
  const postedFrom = point(0);
  let reads = 0;
  const check = actionGuard({
    mode: "autonomous",
    point: () => (++reads, postedFrom),
    taken: () => false,
    move: assert.fail,
  });
  await assert.rejects(check(point(80), { postedFrom, align: true }), Takeover);
  assert.ok(reads > 1);
});

test("held input, an unrelated move or an unposted target gets no grace", async () => {
  for (const options of [
    { strict: true, postedFrom: point(0) },
    { postedFrom: point(1) },
    {},
  ]) {
    let reads = 0;
    const check = actionGuard({
      mode: "smart",
      point: () => (++reads, point(0)),
      taken: () => false,
    });
    await assert.rejects(check(point(300), options), Takeover);
    assert.equal(reads, 1);
  }
});
