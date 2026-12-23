const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const { parse } = require("../app/pilot/dsl");
const guard = require("../app/input-guard");
const { Pilot } = require("../app/pilot/session");

// Replay an asynchronously delivered space key in a virtual clock. A real
// user's key can land in the exact same interval as generated input.
function replay(external, oldRoute = false) {
  let time = 0,
    due = Infinity,
    typed = 0;
  const hid = () => time >= due;
  const functions = {
    objc_getClass: (n) => n,
    sel_registerName: (n) => n,
    objc_msgSend: (c, n) => (n === "processIdentifier" ? 17 : c),
    CGEventSourceSecondsSinceLastEventType: (state, type) =>
      state === 1 && type === 10 && hid() ? (time - due) / 1000 : 10,
    CGEventSourceCounterForEventType: (state, type) =>
      +(state === 1 && type === 10 && hid()),
    CGEventCreateKeyboardEvent: (_, code, down) => ({ code, down }),
    CGEventKeyboardSetUnicodeString: () => typed++,
    CGEventPostToPid: (pid, e) => {
      assert.equal(pid, 17);
      assert.equal(e.code, 53);
    },
    CGEventPost: (tap, e) => {
      assert.equal(tap, 1);
      if (e.code === 49 && e.down && (external !== null || oldRoute))
        due = time + (external ?? 9);
    },
  };
  const load = (file, deps) => {
    const module = {};
    vm.runInNewContext(
      fs.readFileSync(require.resolve("../app/" + file), "utf8"),
      {
        process: { platform: "darwin", pid: 42 },
        Buffer,
        module,
        performance: { now: () => time },
        require: (n) => {
          assert(n in deps);
          return deps[n];
        },
      },
    );
    return module.exports;
  };
  const driver = load("native", {
    "./input-guard": guard,
    koffi: {
      load: () => ({
        func: (s) => functions[s.match(/(\w+)\(/)?.[1]] || (() => {}),
      }),
      struct: () => null,
    },
  });
  const { execute } = load("pilot/execute", {
    "../input-guard": guard,
    "node:timers/promises": {
      setTimeout: async (ms) => {
        time += ms;
      },
    },
  });
  const receipt = { completed: 0 },
    times = {};
  const controls = Pilot.prototype.controls.call(
    {
      env: {
        visualSession: true,
        controls: () => ({
          driver,
          point: () => ({ x: 1, y: 1 }),
          bounds: { x: 0, y: 0, width: 100, height: 100 },
          taken: () => guard.inputReason(driver, false),
        }),
      },
    },
    null,
    { keyboard: guard.watchKeyboard(driver) },
    undefined,
    times,
  );
  return {
    receipt,
    typed: () => typed,
    times,
    run: () =>
      execute(
        parse('press escape\nhotkey cmd+space\ntype "sample"'),
        controls,
        new AbortController().signal,
        receipt,
      ),
  };
}

test("Mac generated shortcuts and Unicode use the session tap, targeted escape stays scoped", async () => {
  const clean = replay(null);
  await clean.run();
  assert.equal(clean.receipt.completed, 3);
  assert.equal(clean.typed(), 2);
  const ambiguous = replay(null, true);
  await assert.rejects(ambiguous.run(), /Keyboard input/);
  assert.equal(ambiguous.receipt.completed, 2);
});
test("HID input even between samples still takes over before typing", async () => {
  for (const offset of [0, 1, 9, 25, 39]) {
    const external = replay(offset);
    await assert.rejects(external.run(), /Keyboard input/);
    assert.equal(external.receipt.completed, 2);
    assert.equal(external.typed(), 0);
    assert.equal(external.times.keyAgeMs, 40 - offset);
  }
});
