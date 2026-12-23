const test = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes, createSecretKey } = require("node:crypto");
const { createVault } = require("../app/mac-vault");
const { ControlHistory } = require("../app/control-history");
const { Conversation } = require("../app/pilot/conversation");
const accounts = require("../app/pilot/accounts");
const providers = require("../app/providers");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const vm = require("node:vm");
const target = {
  role: "vision",
  host: "compatible",
  base: "https://unit.invalid/api",
  model: "test",
};
const voice = { ...target, role: "voice" };
const master = createSecretKey(randomBytes(32));
const legacy = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from("v10" + s),
  decryptString: (b) => b.toString().slice(3),
  decryptStringAsync: async (b) => ({ result: b.toString().slice(3) }),
};
function directory(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "anydive-synthetic-"));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
test("one local unlock for Pilot, provider keys and history across a launch; no legacy reads on restart", async (t) => {
  const file = path.join(directory(t), "prefs.json");
  const original = {
    provider: "custom",
    customBaseUrl: "https://api.openai.com/v1",
    appleSpeech: true,
  };
  for (const slot of providers.credentialSlots)
    original[slot] = legacy
      .encryptString(
        (slot === "customSecret" ? original.customBaseUrl + "\n" : "") +
          "sample-private-" +
          slot,
      )
      .toString("base64");
  for (const r of [target, voice])
    accounts.put(original, r, "sample-private-" + r.role, undefined, legacy);
  let calls = 0;
  const open = () => {
    calls++;
    return master;
  };
  const local = createVault(legacy, open);
  const migrated = accounts.migrate(original, local);
  assert.notEqual(migrated, original);
  assert(accounts.hasLegacyKeys(original, local));
  assert(!accounts.hasLegacyKeys(migrated, local));
  accounts.write(file, migrated);
  const blob = fs.readFileSync(file, "utf8");
  assert(
    !JSON.stringify(Buffer.from(migrated.secret, "base64").toString()).includes(
      "sample-private",
    ),
  );
  const hist = await local.scoped("history").encryptStringAsync("[]");
  assert.equal(calls, 1);
  const stored = JSON.parse(blob);
  const again = createVault({}, open);
  assert.equal(accounts.migrate(stored, again), stored);
  for (const r of [target, voice])
    assert.equal(accounts.get(stored, r, again), "sample-private-" + r.role);
  assert.throws(() =>
    accounts.get(
      {
        ...stored,
        pilotAccounts: [{ ...stored.pilotAccounts[0], role: "vision" }],
      },
      target,
      again,
    ),
  );
  assert.equal(
    providers.readKey("custom", stored, again, {}),
    "sample-private-customSecret",
  );
  assert.equal(
    providers.readKey("api", stored, again, {}),
    "sample-private-secret",
  );
  assert.throws(() =>
    providers.readKey("api", { secret: stored.routerSecret }, again, {}),
  );
  assert.equal(
    (await again.scoped("history").decryptStringAsync(hist)).result,
    "[]",
  );
  assert.equal(calls, 2);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});
test("vault rejects damage, other purposes and other devices without falling back to plaintext", () => {
  const v = createVault({}, () => master);
  const b = v.encryptString("dummy");
  assert.notDeepEqual(b, v.encryptString("dummy"));
  assert.throws(() => v.scoped("conversation").decryptString(b));
  assert.throws(() =>
    createVault({}, () => createSecretKey(randomBytes(32))).decryptString(b),
  );
  b[b.length - 1] ^= 1;
  assert.throws(() => v.decryptString(b));
});
test("keychain denial does not loop or overwrite existing keys or encrypted history", async (t) => {
  const d = directory(t),
    file = path.join(d, "history");
  let attempts = 0;
  const old = { secret: "djEwYWJj" };
  const vault = createVault(legacy, () => {
    attempts++;
    throw Error("locked");
  });
  assert.throws(() => accounts.migrate(old, vault));
  assert.throws(() => accounts.put(old, target, "dummy", true, vault));
  assert.deepEqual(old, { secret: "djEwYWJj" });
  fs.writeFileSync(file, "cipher");
  const h = new ControlHistory(file, vault);
  const c = new Conversation({
    scope: "x",
    storage: vault,
    file,
    settings: { restore: true },
  });
  await Promise.all([h.ready, c.ready]);
  c.finish(c.start(), "x", "y", "answered");
  await c.writing;
  assert.equal(h.durable, false);
  assert.equal(fs.readFileSync(file, "utf8"), "cipher");
  assert.equal(attempts, 1);
  c.clear();
  let legacyAttempts = 0;
  const refused = createVault(
    {
      decryptString() {
        legacyAttempts++;
        throw Error("no");
      },
    },
    () => master,
  );
  for (let n = 0; n < 4; n++)
    assert.throws(() => accounts.migrate(old, refused));
  assert.equal(legacyAttempts, 1);
});
test("old history and optional conversation snapshots rotate once and reload independently", async (t) => {
  const d = directory(t);
  const file = path.join(d, "history"),
    snap = path.join(d, "text");
  const s = createVault(legacy, () => master);
  fs.writeFileSync(
    file,
    legacy.encryptString('[{"state":"answered","events":[]}]'),
  );
  const now = Date.now();
  fs.writeFileSync(
    snap,
    legacy.encryptString(
      JSON.stringify({
        scope: "a",
        v: 1,
        last: now,
        expires: now + 60000,
        serial: 1,
        turns: [{ id: 1, status: "answered", request: "prior", answer: "ok" }],
        notes: [],
        pending: [],
      }),
    ),
  );
  const h = new ControlHistory(file, s.scoped("history"));
  const c = new Conversation({
    scope: "a",
    storage: s.scoped("conversation"),
    file: snap,
    settings: { restore: true },
  });
  await Promise.all([h.ready, c.ready]);
  await c.writing;
  assert.equal(h.rows.length, 1);
  assert.equal(c.info().count, 1);
  assert.equal(s.needsMigration(fs.readFileSync(file)), false);
  assert.equal(s.needsMigration(fs.readFileSync(snap)), false);
  c.clear();
});
test("clear-all keeps endpoints, user choices, and history settings, removes every stored credential", () => {
  const c = {
    autoListen: true,
    autoVisionProvider: "api",
    recordHistory: true,
    conversation: { minutes: 30 },
  };
  for (const slot of providers.credentialSlots) c[slot] = "dummy";
  accounts.put(c, target, "dummy", true, legacy);
  accounts.put(c, voice, "dummy", false, legacy);
  const cleared = accounts.withoutKeys(c);
  assert.equal(JSON.stringify(cleared).includes("dummy"), false);
  assert(accounts.metadata(cleared).every((m) => !m.saved));
  assert.equal(
    cleared.pilotAccounts.find((r) => r.role === "vision").remember,
    true,
  );
  assert.equal(
    cleared.pilotAccounts.find((r) => r.role === "voice").remember,
    false,
  );
  assert.equal(cleared.pilotAccounts[0].base, target.base);
  assert.equal(cleared.autoListen, false);
  assert.equal(cleared.recordHistory, true);
  assert.equal(cleared.conversation.minutes, 30);
  assert.equal(accounts.get(c, target, legacy), "dummy");
  assert.equal(
    providers.readKey("api", cleared, legacy, { OPENAI_API_KEY: "external" }),
    "external",
  );
});
test("clear-all UI never invokes on opening or cancelling, erases all five fields after confirmation", async () => {
  const elements = new Map();
  const $ = (id) => {
    if (!elements.has(id)) elements.set(id, { value: "dummy", focus() {} });
    return elements.get(id);
  };
  let requests = 0;
  const ctx = {
    $,
    pilotZh: () => true,
    prefs: { platform: "darwin" },
    remove: true,
    resizeBar() {},
    clearPilotCheck() {},
    refresh() {},
    macPilot: () => false,
    loadProvider: async () => {},
    anydive: {
      invoke: async (name) => {
        assert.equal(name, "forgetAllKeys");
        requests++;
        return { platform: "darwin" };
      },
    },
  };
  vm.runInNewContext(
    fs.readFileSync(require.resolve("../app/pilot/account-ui"), "utf8") +
      "\npilotAccountsUI.localKeys();",
    ctx,
  );
  $("forgetAllKeys").onclick();
  assert.equal($("confirmKeyRemoval").hidden, false);
  $("keepKeys").onclick();
  assert.equal(requests, 0);
  $("forgetAllKeys").onclick();
  await $("removeAllKeys").onclick();
  assert.equal(requests, 1);
  for (const id of [
    "key",
    "pilotKey",
    "deepseekSpeechKey",
    "customPilotKey",
    "gatewaySpeechKey",
  ])
    assert.equal($(id).value, "");
  assert.equal($("confirmKeyRemoval").hidden, true);
});
test("legacy snapshot migration preserves expiry, ends legacy access before user commands", async (t) => {
  const file = path.join(directory(t), "conversation");
  const value = JSON.stringify({ scope: "sample", expires: 100 });
  fs.writeFileSync(file, legacy.encryptString(value));
  const root = createVault(legacy, () => master),
    storage = root.scoped("conversation");
  await require("../app/mac-vault").migrateSnapshot(file, storage);
  root.endMigration();
  assert.equal(
    (await storage.decryptStringAsync(fs.readFileSync(file))).result,
    value,
  );
  await assert.rejects(storage.decryptStringAsync(legacy.encryptString("x")));
  assert.throws(() => root.decryptString(legacy.encryptString("x")));
});
