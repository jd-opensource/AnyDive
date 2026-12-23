const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { ControlHistory } = require("../app/control-history");
const fake = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (text) => Buffer.from(text).reverse(),
  decryptStringAsync: async (bytes) => ({
    result: Buffer.from(bytes).reverse().toString(),
  }),
};
function fixture(t, storage = fake) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pilot-history-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return new ControlHistory(path.join(dir, "journal.bin"), storage);
}
test("beta checkpoints mask literal input and credentials and honor history opt-out", async (t) => {
  const h = fixture(t);
  await h.ready;
  const row = h.start("task", "model");
  const diagnostics = {
    context: {
      history: [{ commands: 'paste "secret text"\npress enter' }],
      request: "https://test.invalid token=123456",
    },
    view: { controlCenters: [["Edit", 1, 2]] },
  };
  h.event(row, { state: "request", diagnostics });
  const point = { x: 5, y: 7 };
  for (let i = 0; i < 100; i++) h.pointer("move", point, point, point);
  h.enabled = false;
  h.pointer("click", point, point, point);
  assert.equal(row.events[0].diagnostics.pointer.length, 96);
  assert.equal(row.events[0].diagnostics.pointer.at(-1).effect, "move");
  h.event(row, { state: "request", diagnostics });
  assert.equal(row.events.length, 1);
  assert.doesNotMatch(JSON.stringify(row), /secret text|test.invalid|123456/);
  assert.deepEqual(row.events[0].diagnostics.view, diagnostics.view);
  h.clear();
});
test("Beta traces retain bounded passive screen progress without arbitrary fields", async (t) => {
  const h = new ControlHistory(fixture(t).file, fake, true, { beta: true });
  await h.ready;
  const row = h.start("Read the page", "fixture");
  h.event(row, {
    state: "executed",
    frame: 3,
    screenProgress: {
      afterFrame: 3,
      lastPassiveActionDurationMs: 1200,
      comparisonIntervalMs: 2500,
      consecutiveNoObviousChange: 2,
      totalPassiveActionDurationMs: 2400,
      totalLowDifferenceComparisonIntervalMs: 5000,
      meanPixelDifference: 0.4,
      noObviousChange: true,
      unexpected: "not retained",
    },
  });
  assert.deepEqual(row.events[0].screenProgress, {
    afterFrame: 3,
    lastPassiveActionDurationMs: 1200,
    comparisonIntervalMs: 2500,
    consecutiveNoObviousChange: 2,
    totalPassiveActionDurationMs: 2400,
    totalLowDifferenceComparisonIntervalMs: 5000,
    meanPixelDifference: 0.4,
    noObviousChange: true,
    measurement: "96x60 grayscale thumbnail comparison",
  });
  assert.doesNotMatch(JSON.stringify(row.events[0]), /unexpected|not retained/);
  h.clear();
});
test("History persists bounded, redacted rows and handles interrupted runs", async (t) => {
  const h = fixture(t);
  await h.ready;
  for (let i = 0; i < 52; i++) h.start(String(i), "model");
  const row = h.start(
    "打开 https://example.com/private 密码 123456",
    "model",
    "voice",
  );
  h.event(row, { state: "running", frame: 1, commands: "type secret-text" });
  h.event(row, {
    state: "executed",
    frame: 1,
    commands: 'type "private text"\npaste "more private data"\nscroll 120',
    tokens: 42,
    completed: 2,
    requested: 3,
    detail: "Bearer exampletoken",
  });
  h.voice(row, row.input, {
    segments: 2,
    totalMs: 80,
    firstCaptionMs: 20,
    retries: [],
  });
  await h.flush();
  // Windows emulates mode bits. The encrypted round trip is checked below.
  if (process.platform !== "win32")
    assert.equal(fs.statSync(h.file).mode & 0o777, 0o600);
  const copy = new ControlHistory(h.file, fake);
  await copy.ready;
  assert.equal(copy.rows.length, 50);
  assert.equal(copy.rows[0].state, "interrupted");
  assert.equal(copy.rows[0].events.length, 1);
  assert.equal(copy.rows[0].events[0].tokens, 42);
  assert.doesNotMatch(
    JSON.stringify(copy.snapshot()),
    /private|exampletoken|123456|secret-text/,
  );
  h.clear();
  copy.clear();
  assert(!fs.existsSync(h.file));
});
test("Beta preserves first-frame evidence and long histories across a restart", async (t) => {
  const temp = fixture(t);
  await temp.ready;
  const h = new ControlHistory(temp.file, fake, true, { beta: true });
  await h.ready;
  for (const [history, limit] of [
    [temp, 80],
    [h, 512],
  ]) {
    const row = history.start("Read the catalog", "fixture");
    for (let frame = 1; frame <= 265; frame++) {
      history.event(row, {
        frame,
        state: "request",
        diagnostics: { view: { frame } },
      });
      history.event(row, { frame, state: "executed", completed: 1 });
      if (frame === 207 && history === h) assert.equal(row.events.length, 414);
    }
    assert.equal(row.events.length, limit);
    assert.equal(row.events.at(-1).frame, 265);
    assert.equal(row.events[0].frame, history === h ? 1 : 226);
    assert.equal(row.truncated, true);
  }
  temp.clear();
  await h.flush();
  const copy = new ControlHistory(h.file, fake, true, { beta: true });
  await copy.ready;
  assert.equal(copy.rows[0].events.length, 512);
  assert.equal(copy.rows[0].events[1].frame, 1);
  assert.equal(copy.rows[0].events[2].frame, 11);
  assert(copy.rows[0].preservedStart);
  copy.clear();
});

test("No plaintext fallback, no writes while paused", async (t) => {
  const h = fixture(t, { isAsyncEncryptionAvailable: async () => false });
  await h.ready;
  h.start("test", "model");
  h.finish("done");
  await h.flush();
  assert(!fs.existsSync(h.file));
  h.enabled = false;
  assert.equal(h.start("ignore", "model"), undefined);
  assert.equal(h.rows.length, 1);
});
test("Clearing while encrypting prevents a late write", async (t) => {
  let resume;
  const h = fixture(t, {
    ...fake,
    encryptStringAsync: () =>
      new Promise((resolve) => {
        resume = resolve;
      }),
  });
  await h.ready;
  h.start("test", "model");
  const saving = h.flush();
  h.clear();
  resume(Buffer.from("mock"));
  await saving;
  assert(!fs.existsSync(h.file));
});

test("Malformed and discarded input is masked in new and older histories", async (t) => {
  const h = fixture(t);
  await h.ready;
  const batch = {
    state: "rejected",
    commands: 'click 1,2; type "sampleXYZ"; observe 200\nscroll 120',
    discarded: 'move 1,2\\npaste "sampleXYZ"',
  };
  const row = h.start("test", "model");
  h.event(row, batch);
  assert.doesNotMatch(JSON.stringify(h.snapshot()), /sampleXYZ/);
  assert.match(
    row.events[0].commands,
    /click 1,2; type \[redacted\]\nscroll 120/,
  );
  h.clear();
  fs.writeFileSync(
    h.file,
    await fake.encryptStringAsync(JSON.stringify([{ events: [batch] }])),
  );
  const restored = new ControlHistory(h.file, fake);
  await restored.ready;
  assert.equal(restored.rows.length, 1);
  assert.doesNotMatch(JSON.stringify(restored.snapshot()), /sampleXYZ/);
});
