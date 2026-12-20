const test = require("node:test");
const assert = require("node:assert/strict");
const { waitForInputIdle } = require("../app/input-idle");

test("automatic continuation waits for input to stop, including held buttons and keys", async () => {
  for (const kind of ["movement", "activity", "held", "blocked"]) {
    let time = 0;
    await waitForInputIdle({
      signal: new AbortController().signal,
      now: () => time,
      wait: async (ms) => {
        time += ms;
      },
      sample: () => ({
        point: { x: kind === "movement" ? Math.min(time, 1000) : 0, y: 0 },
        activity: kind === "activity" ? Math.min(time, 1000) : 0,
        held: kind === "held" && time <= 1000,
        blocked: kind === "blocked" && time <= 1000,
      }),
    });
    assert.equal(time, 2500, kind);
  }
});

test("small pointer jitter settles but cumulative slow travel postpones continuation", async () => {
  for (const travel of [false, true]) {
    let time = 0;
    await waitForInputIdle({
      signal: new AbortController().signal,
      now: () => time,
      wait: async (ms) => {
        time += ms;
      },
      sample: () => ({
        point: { x: travel ? Math.min(20, time / 50) : (time / 50) % 3, y: 0 },
        activity: 0,
      }),
    });
    assert.equal(time, travel ? 2500 : 1500);
  }
});

test("explicit cancellation stops idle waiting immediately without resuming", async () => {
  const controller = new AbortController();
  let sampled;
  const started = new Promise((resolve) => {
    sampled = resolve;
  });
  const pending = waitForInputIdle({
    signal: controller.signal,
    sample: () => {
      sampled();
      return { point: { x: 0, y: 0 }, held: true };
    },
  });
  const rejected = assert.rejects(pending, { name: "AbortError" });
  await started;
  controller.abort();
  await rejected;
});
