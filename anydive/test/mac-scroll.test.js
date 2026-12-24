const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { execute } = require("../app/pilot/execute");
const { parse } = require("../app/pilot/dsl");
const { local } = require("../app/commands");

// On macOS, inspect the real Quartz pixel fields in memory. Never post to
// the user's desktop. Elsewhere, verify the fixed ABI and the same arguments.
function captureWheel(fail = false) {
  const quartz =
    process.platform === "darwin" &&
    require("koffi").load(
      "/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices",
    );
  const value =
    quartz && quartz.func("int64_t CGEventGetIntegerValueField(void *, int)");
  const axes = [];
  let released = 0;
  const lib = {
    func(signature) {
      const name = signature.match(/(\w+)\(/)?.[1];
      if (name === "CGEventCreateScrollWheelEvent2") {
        assert.match(signature, /uint32_t, int32_t, int32_t, int32_t\)$/);
        if (fail) return () => null;
        if (quartz) return quartz.func(signature);
        return (source, unit, count, y, x, z) => {
          assert.deepEqual([source, unit, count, z], [null, 0, 2, 0]);
          return [y | 0, x | 0];
        };
      }
      if (name === "CGEventPost")
        return (_, e) =>
          axes.push(quartz ? [96, 97].map((n) => Number(value(e, n))) : e);
      if (name === "CFRelease") {
        const release = quartz && quartz.func(signature);
        return (e) => {
          released++;
          if (release) release(e);
        };
      }
      if (["objc_getClass", "sel_registerName", "objc_msgSend"].includes(name))
        return () => null;
      return () => assert.fail("Unexpected native call: " + signature);
    },
  };
  const module = {};
  vm.runInNewContext(
    fs.readFileSync(require.resolve("../app/native"), "utf8"),
    {
      process: { platform: "darwin" },
      module,
      require(name) {
        if (name === "koffi") return { load: () => lib, struct: () => null };
        assert.equal(name, "./input-guard");
        return require("../app/input-guard");
      },
    },
  );
  const driver = module.exports;
  const run = (commands, receipt = { completed: 0 }) =>
    execute(
      parse(commands, "darwin"),
      {
        driver,
        clicks: { changed: () => false },
        point: () => ({ x: 160, y: 90 }),
        bounds: { x: 0, y: 0, width: 320, height: 180 },
        taken: () => false,
      },
      new AbortController().signal,
      receipt,
    );
  return { run, driver, axes, released: () => released };
}

test("macOS Pilot preserves vertical sign, separates axes and agrees with local shortcuts", async () => {
  const { run, driver, axes, released } = captureWheel();
  await run(
    "scroll -600\nscroll 800\nscroll -3000\nscroll 0,325\nscroll 200,-123",
  );
  driver.scroll(local("scroll down 600").dy);
  driver.scroll(local("scroll up 800").dy);
  assert.deepEqual(axes, [
    [-600, 0],
    [800, 0],
    [-3000, 0],
    [0, -325],
    [200, 123],
    [-600, 0],
    [800, 0],
  ]);
  assert.equal(released(), axes.length);
});
test("a failed Quartz event cannot be posted or counted as dispatched", async () => {
  const { run, axes, released } = captureWheel(true);
  const receipt = { completed: 0 };
  await assert.rejects(run("scroll -500", receipt), /create a scroll event/);
  assert.equal(receipt.completed, 0);
  assert.equal(released(), 0);
  assert.deepEqual(axes, []);
});
