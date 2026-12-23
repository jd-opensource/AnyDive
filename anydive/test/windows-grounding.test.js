const test = require("node:test");
const assert = require("node:assert/strict");
const {
  centers,
  controlHints,
  assistedModel,
} = require("../app/windows/grounding");
const { planBatch } = require("../app/pilot/dsl");
test("UIA physical centers round trip on 1080p, 2K and 4K displays with a negative origin and DPI scaling", () => {
  for (const width of [1920, 2560, 3840]) {
    for (const scale of [1, 1.25, 1.5, 2]) {
      const height = (width * 9) / 16;
      const bounds = {
        x: -Math.round(width / scale),
        y: 0,
        width: Math.round(width / scale),
        height: Math.round(height / scale),
      };
      const screen = {
        screenToDipPoint: ({ x, y }) => ({
          x: Math.round(x / scale),
          y: Math.round(y / scale),
        }),
        dipToScreenPoint: ({ x, y }) => ({
          x: Math.round(x * scale),
          y: Math.round(y * scale),
        }),
      };
      const x = -width / 4,
        y = height / 2;
      const data =
        "Button " +
        (x - 20) +
        " " +
        (y - 10) +
        " 40 20\nEdit 200 0 100 20\nName 0 0 10 10\nEdit NaN 0 50 10";
      const result = centers(
        data,
        bounds,
        screen,
        (p) => Math.abs(p.x - x) <= 3 && Math.abs(p.y - y) <= 3,
      );
      assert.deepEqual(result, [["Button", 750, 500]]);
      assert.deepEqual(
        centers(data, bounds, screen, () => false),
        [],
      );
    }
  }
});
test("missing, aborted or wrong-window UIA returns no hints", async () => {
  const api = {
    active: () => 2,
    pid: () => 99,
    bounds: () => ({ x: 0, y: 0, width: 500, height: 200 }),
  };
  for (const observed of [1, 2]) {
    const scope = { api };
    assert.deepEqual(
      await controlHints(
        "missing.exe",
        scope,
        {},
        AbortSignal.abort(),
        observed,
      ),
      [],
    );
  }
  assert(!assistedModel("openai/gpt-6.1-terra"));
  assert(assistedModel("openai/gpt-6.1-terra", true));
  assert(assistedModel("gpt-6.1-terra", true));
  assert(!assistedModel("not-gpt-6.1-terra", true));
  assert(assistedModel("deepseek-v4.1-flash"));
});
test("assisted click validates unsafe tails and preserves deletion markers", () => {
  assert.throws(() => planBatch("click 500,500\nhotkey meta+r", "win32", true));
  const plan = planBatch(
    'delete "item"\nclick 500,500\npress enter',
    "win32",
    true,
  );
  assert.equal(plan.steps[0].deletion, "item");
  assert.equal(plan.steps.length, 1);
  assert.equal(plan.discarded, "press enter");
  assert.equal(
    planBatch("click 500,500\npress enter", "win32").steps.length,
    2,
  );
});
