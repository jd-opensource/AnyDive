const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const accounts = require("../app/pilot/accounts");
const storage = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from(s).reverse(),
  decryptString: (b) => Buffer.from(b).reverse().toString(),
};
const a = accounts.vision({
  host: "compatible",
  base: "https://test.invalid/one/v1",
  model: "test-small",
  effort: "minimal",
});
const b = { ...a, base: "https://test.invalid/two/v1" };
const v = { ...a, role: "voice" };
test("Pilot restores only the matching provider, endpoint and role after restart", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pilot-keys-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "preferences.json"),
    c = { appleSpeech: true };
  for (const [i, r] of [a, b, v].entries())
    accounts.put(c, r, "fake-credential-" + i, undefined, storage);
  accounts.write(file, c);
  const raw = fs.readFileSync(file, "utf8"),
    loaded = JSON.parse(raw);
  assert.equal(raw.includes("fake-credential"), false);
  if (process.platform !== "win32")
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(loaded.appleSpeech, true);
  assert.equal(
    accounts.get(loaded, { ...a, model: "model2" }, storage),
    "fake-credential-0",
  );
  assert.equal(accounts.get(loaded, b, storage), "fake-credential-1");
  assert.equal(accounts.get(loaded, v, storage), "fake-credential-2");
  assert.equal(accounts.get(loaded, { ...a, host: "openai" }, storage), "");
  assert.equal(
    accounts.get(loaded, { ...a, base: a.base + "/other" }, storage),
    "",
  );
  const meta = accounts.metadata(loaded);
  assert.equal(meta.length, 3);
  assert.ok(meta.every((r) => r.saved && !r.encrypted && !r.key));
  assert.equal(meta[2].effort, "minimal");
});
test("Pilot rotation, session-only and deletion are scoped", () => {
  const c = {};
  accounts.put(c, a, "first", true, storage);
  accounts.put(c, v, "voice", true, storage);
  accounts.put(c, a, "second", true, storage);
  assert.equal(accounts.get(c, a, storage), "second");
  accounts.put(c, a, "second", false, storage);
  assert.equal(accounts.get(c, a, storage), "");
  assert.equal(accounts.get(c, v, storage), "voice");
  accounts.forget(c, accounts.id(v));
  assert.equal(accounts.get(c, v, storage), "");
  assert.ok(accounts.metadata(c).every((r) => !r.saved && !r.remember));
});
test("Pilot fails closed on unavailable storage or swapped encrypted records", () => {
  const c = {};
  assert.throws(
    () =>
      accounts.put(c, a, "demo", true, { isEncryptionAvailable: () => false }),
    /Keychain/,
  );
  assert.deepEqual(c, {});
  accounts.put(c, a, "demo", true, storage);
  c.pilotAccounts[0].base = b.base;
  assert.throws(() => accounts.get(c, b, storage), /unlock/);
  accounts.put(c, b, "replacement", true, storage);
  assert.equal(accounts.get(c, b, storage), "replacement");
});
test("Apple Speech and Ollama store no keys and separate gateway routes do not share", () => {
  const c = { appleSpeech: true, deepseekRealtime: true };
  assert.equal(accounts.currentVoice(c), null);
  accounts.put(c, { ...a, host: "ollama" }, "ignored", true, storage);
  assert.equal(accounts.metadata(c).length, 0);
  accounts.put(c, accounts.voice("gateway", "direct"), "demo", true, storage);
  assert.equal(accounts.get(c, accounts.voice("gateway", "cdn"), storage), "");
});

test("DeepSeek custom base and official endpoint have independent keys", () => {
  const routes = require("../app/pilot/routes");
  const c = {};
  const route = (base) =>
    accounts.vision(
      routes.resolveVision({ host: "direct", base, model: "deepseek-flash" }),
    );
  const service = route(a.base),
    official = route();
  accounts.put(c, service, "test-service", true, storage);
  assert.equal(accounts.get(c, official, storage), "");
  accounts.put(c, official, "test-official", true, storage);
  assert.equal(accounts.get(c, route(a.base + "/"), storage), "test-service");
  accounts.forget(c, accounts.id(service));
  assert.equal(accounts.get(c, official, storage), "test-official");
});
test("Custom Realtime endpoints normalize before role and path binding", () => {
  const c = {
    deepseekRealtime: true,
    customPilotVoice: {
      base: "wss://test.invalid/one/v1/realtime",
      model: "test-voice",
    },
  };
  const target = accounts.currentVoice(c);
  assert.equal(target.base, a.base);
  accounts.put(c, target, "test-voice", true, storage);
  assert.equal(accounts.get(c, a, storage), "");
  assert.equal(
    accounts.get(
      c,
      accounts.voice("compatible", null, { base: b.base, model: "test-voice" }),
      storage,
    ),
    "",
  );
  assert.equal(
    accounts.get(
      c,
      accounts.voice("compatible", null, { base: a.base, model: "test-voice" }),
      storage,
    ),
    "test-voice",
  );
});
