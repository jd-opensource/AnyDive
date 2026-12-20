const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const { execute } = require("../app/pilot/execute");
const { parse } = require("../app/pilot/dsl");

function desktop(interrupt) {
  let pointer = { x: 20, y: 20 },
    clicked = false;
  const types = [];
  const buttons = { 1: 0, 3: 0, 5: 0, 6: 0, 7: 0, 27: 0 };
  const lib = {
    func(name) {
      if (name === "CGEventCreateMouseEvent")
        return (_, type, p) => ({ type, p });
      if (name.includes("CGEventPost("))
        return (tap, { type, p }) => {
          types.push(type);
          pointer = p;
          if ((tap === 0 && [1, 3].includes(type)) || (interrupt && type === 6))
            clicked = true;
        };
      if (name.includes("CounterForEventType"))
        return (state, type) => {
          assert.equal(state, 1);
          assert.ok(Object.hasOwn(buttons, type));
          return buttons[type];
        };
      if (name.includes("SecondsSinceLastEventType"))
        return (state, type) =>
          state === 1 && type === 1 && clicked ? 0.009 : 10;
      return () => {};
    },
  };
  const module = {};
  vm.runInNewContext(
    fs.readFileSync(require.resolve("../app/native"), "utf8"),
    {
      module,
      process: { platform: "darwin" },
      require: (id) =>
        id === "koffi"
          ? { load: () => lib, struct: () => ({}) }
          : require("../app/input-guard"),
    },
  );
  const driver = module.exports;
  return {
    types,
    buttons,
    driver,
    bounds: { x: 0, y: 0, width: 1000, height: 1000 },
    point: () => pointer,
    taken: () => driver.physicalClick(),
    mode: "sensitive",
    speed: "fast",
  };
}
for (const command of ["drag 240,100", "down\nmove 240,100\nup"]) {
  test(
    "Mac drag does not trip the physical click guard: " +
      command.replaceAll("\n", " "),
    async () => {
      const ctx = desktop(false);
      await execute(parse(command), ctx, new AbortController().signal, {
        completed: 0,
      });
      assert.equal(ctx.types[0], 1);
      assert.ok(ctx.types.includes(6));
      assert.equal(ctx.types.at(-1), 2);
      assert.equal(ctx.point().x, 240);
    },
  );
  test(
    "Physical click during " +
      command.replaceAll("\n", " ") +
      " stops and releases immediately",
    async () => {
      const ctx = desktop(true);
      await assert.rejects(
        execute(parse(command + "\nclick"), ctx, new AbortController().signal, {
          completed: 0,
        }),
        /You took control/,
      );
      assert.deepEqual(ctx.types, [1, 6, 2]);
    },
  );
}

test("Both HID buttons interrupt across the model-to-action handoff, even without motion", async () => {
  const { watchClicks } = require("../app/input-guard");
  for (const button of [1, 3]) {
    const ctx = desktop(false);
    ctx.mode = "smart";
    ctx.clicks = watchClicks(ctx.driver);
    ctx.buttons[button]++;
    assert.equal(ctx.driver.physicalClick(), false);
    await assert.rejects(
      execute(parse("click"), ctx, new AbortController().signal, {
        completed: 0,
      }),
      /Mouse click detected/,
    );
    assert.deepEqual(ctx.types, []);
  }
});

test("An approval acknowledges only its own click, not a subsequent intervention", async () => {
  for (const extra of [false, true]) {
    const ctx = desktop(false);
    ctx.mode = "smart";
    ctx.approve = async (_description, acknowledge) => {
      ctx.buttons[1]++;
      acknowledge();
      if (extra) ctx.buttons[3]++;
      return true;
    };
    const task = execute(
      parse('delete "file"\nclick'),
      ctx,
      new AbortController().signal,
      { completed: 0 },
    );
    if (extra) await assert.rejects(task, /Mouse click detected/);
    else await task;
    assert.deepEqual(ctx.types, extra ? [] : [5, 1, 2]);
  }
});
