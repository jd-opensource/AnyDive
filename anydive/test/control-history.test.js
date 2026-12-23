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
test("memory diagnostics are bounded to their original row, even after finish, disable, restart and clear", async (t) => {
  const h = fixture(t);
  await h.ready;
  const first = h.start("first", "model", "voice");
  h.memory(first, "context", { references: 2, notes: 3, raw: "private" });
  h.finish("done", "ok");
  const next = h.start("second", "model");
  h.memory(first, "references", {
    status: "success",
    elapsed: 52,
    count: 1,
    tokens: 140,
    estimated: true,
    quote: "private",
    error: "private",
  });
  h.memory(first, "summary", { status: "private" });
  assert.deepEqual(first.memory, {
    context: { references: 2, notes: 3 },
    references: {
      status: "success",
      elapsed: 52,
      count: 1,
      tokens: 140,
      estimated: true,
    },
  });
  assert.equal(next.memory, undefined);
  h.enabled = false;
  h.memory(first, "summary", { status: "running" });
  assert(!first.memory.summary);
  h.enabled = true;
  h.memory(first, "summary", { status: "running" });
  await h.flush();
  const loaded = new ControlHistory(h.file, fake);
  await loaded.ready;
  assert.equal(loaded.rows[1].memory.summary.status, "interrupted");
  h.clear();
  h.memory(first, "summary", { status: "success", count: 3 });
  assert.equal(first.memory.summary.status, "running");
  assert.equal(h.rows.length, 0);
});
