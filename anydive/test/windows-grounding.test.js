const test = require("node:test");
const assert = require("node:assert/strict");
const { assistedModel } = require("../app/windows/grounding");
const { planBatch } = require("../app/pilot/dsl");
test("Only supported Windows models get screenshot hints", () => {
  assert(!assistedModel("openai/gpt-6.1-terra"));
  assert(assistedModel("moonshotai/kimi-k3.1-pro"));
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
