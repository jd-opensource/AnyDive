const test = require("node:test");
const assert = require("node:assert/strict");
const {
  saveConfig,
  savePermissionKey,
  readKey,
  credentials,
  visionKeys,
} = require("../app/providers");
const storage = {
  isEncryptionAvailable: () => true,
  encryptString: (value) => Buffer.from(value).reverse(),
  decryptString: (value) => Buffer.from(value).reverse().toString(),
  decryptStringAsync: async (value) => ({
    result: storage.decryptString(value),
  }),
};
const form = { provider: "api", model: "gpt-realtime", preferences: "" };
const save = (config, changes = {}, env = {}) =>
  saveConfig(config, { ...form, ...changes }, storage, env);
const active = (config, id = "api") => credentials(config, {})[id].active;
const key = (config, id = "api") => readKey(id, config, storage, {});
const { rememberedKey } = require("../app/key-selection");

test("permission key checkpoints encrypt credentials without requiring or replacing model settings", () => {
  const original = {
    provider: "chatgpt",
    models: { chatgpt: "model" },
    autoListen: true,
  };
  const saved = savePermissionKey(
    original,
    { provider: "api", key: "draft-secret", keyId: "" },
    storage,
    {},
  );
  const restarted = JSON.parse(JSON.stringify(saved.config));
  assert.equal(key(restarted), "draft-secret");
  assert.equal(restarted.provider, "chatgpt");
  assert.deepEqual(restarted.models, original.models);
  assert.equal(restarted.autoListen, false);
  assert.equal(restarted.onboarded, undefined);
  assert.equal(JSON.stringify(saved).includes("draft-secret"), false);
  assert.deepEqual(original, {
    provider: "chatgpt",
    models: { chatgpt: "model" },
    autoListen: true,
  });
});

test("saving a key for another URL before permissions preserves the active connection", () => {
  const a = save(
    {},
    { provider: "custom", baseUrl: "https://one.example/v1", key: "one" },
  );
  const saved = savePermissionKey(
    a,
    {
      provider: "custom",
      baseUrl: "https://two.example/v1",
      key: "two",
      keyId: "",
    },
    storage,
    {},
  );
  assert.equal(saved.config.customBaseUrl, a.customBaseUrl);
  assert.equal(key(saved.config, "custom"), "one");
  assert.notEqual(saved.keyId, active(saved.config, "custom"));
  const selected = save(saved.config, {
    provider: "custom",
    baseUrl: "https://two.example/v1",
    keyId: saved.keyId,
  });
  assert.equal(key(selected, "custom"), "two");
  assert.equal(credentials(a, {}).custom.profiles.length, 1);
  assert.throws(
    () =>
      savePermissionKey(
        a,
        {
          provider: "custom",
          baseUrl: "https://two.example/v1",
          keyId: active(a, "custom"),
        },
        storage,
        {},
      ),
    /unavailable/,
  );
});

test("two named keys for one model survive restart and switching without exposing secrets", () => {
  const a = save({}, { key: "first-secret", keyName: "Personal", keyId: "" });
  const first = active(a);
  const b = save(a, { key: "second-secret", keyName: "Work", keyId: "" });
  const restarted = JSON.parse(JSON.stringify(b));
  const second = active(b);
  assert.notEqual(first, second);
  assert.equal(key(restarted), "second-secret");
  assert.equal(key(save(restarted, { keyId: first })), "first-secret");
  assert.equal(key(save(restarted, { keyId: second })), "second-secret");
  assert.deepEqual(
    credentials(b, {}).api.profiles.map((p) => p.name),
    ["Personal", "Work"],
  );
  assert.equal(JSON.stringify(b).includes("first-secret"), false);
  assert.equal(JSON.stringify(credentials(b, {})).includes("secret"), false);
  assert.equal(b.models.api, a.models.api);
});

test("delete only the selected key and never silently activate another saved key", () => {
  const a = save({}, { key: "first" });
  const first = active(a);
  const b = save(a, { key: "second", keyId: "" });
  const second = active(b);
  const inactiveRemoved = save(b, { keyId: first, remove: true });
  assert.equal(key(inactiveRemoved), "second");
  const activeRemoved = save(b, { keyId: second, remove: true });
  assert.equal(key(activeRemoved), "");
  assert.deepEqual(
    credentials(activeRemoved, {}).api.profiles.map((p) => p.id),
    [first],
  );
  assert.equal(activeRemoved.autoListen, false);
  assert.equal(key(save(activeRemoved, { keyId: first })), "first");
  assert.throws(
    () => save(b, { keyId: "missing", remove: true }),
    /unavailable/,
  );
  assert.equal(key(b), "second");
});

test("legacy ciphertext migrates without keychain access and router modes share profiles", () => {
  const legacy = {
    routerSecret: storage.encryptString("sk-or-old").toString("base64"),
  };
  assert.equal(key(legacy, "routerlive"), "sk-or-old");
  const migrated = saveConfig(
    legacy,
    { ...form, provider: "routerlive", model: "google/gemini-3.8-live" },
    {},
    {},
  );
  assert.equal(migrated.routerSecret, undefined);
  assert.equal(key(migrated, "openrouter"), "sk-or-old");
  const next = save(migrated, {
    provider: "openrouter",
    model: "vision",
    keyId: "",
    key: "sk-or-new",
  });
  assert.equal(credentials(next, {}).routerlive.profiles.length, 2);
  assert.equal(key(next, "routerlive"), "sk-or-new");
  assert.equal(legacy.routerSecret, migrated.keyProfiles.openrouter[0].secret);
});

test("custom keys remain bound to an endpoint and can be selected again after returning", () => {
  const opts = {
    provider: "custom",
    model: "vision",
    baseUrl: "https://one.example/v1",
  };
  const a = save({}, { ...opts, key: "one" });
  const first = active(a, "custom");
  const b = save(a, {
    ...opts,
    baseUrl: "https://two.example/v1",
    key: "two",
    keyId: "",
  });
  assert.equal(key(b, "custom"), "two");
  assert.throws(
    () => save(b, { ...opts, baseUrl: "https://two.example/v1", keyId: first }),
    /unavailable/,
  );
  const returned = save(b, { ...opts, keyId: first });
  assert.equal(key(returned, "custom"), "one");
  assert.equal(credentials(returned, {}).custom.profiles.length, 2);
  assert.equal(returned.autoListen, false);
});

test("environment override is explicit and DeepSeek keys now persist securely", () => {
  const a = save(
    {},
    { provider: "deepseek", model: "deepseek-flash", key: "deepseek-saved" },
  );
  assert.equal(
    key(JSON.parse(JSON.stringify(a)), "deepseek"),
    "deepseek-saved",
  );
  assert.equal(
    readKey("deepseek", a, storage, { DEEPSEEK_API_KEY: "env" }),
    "env",
  );
  assert.equal(
    credentials(a, { DEEPSEEK_API_KEY: "env" }).deepseek.env,
    "DEEPSEEK_API_KEY",
  );
  assert.equal(key(save(a, { key: "other" }), "deepseek"), "deepseek-saved");
  assert.throws(
    () =>
      saveConfig(
        {},
        { ...form, provider: "deepseek", model: "deepseek-flash", key: "x" },
        { isEncryptionAvailable: () => false },
        {},
      ),
    /key store/,
  );
});

test("vision key cache follows profile switches and fails closed after removal", async () => {
  const opts = {
    provider: "custom",
    model: "vision",
    baseUrl: "https://api.openai.com/v1",
  };
  const a = save({}, { ...opts, key: "one" });
  const b = save(a, { ...opts, key: "two", keyId: "" });
  const cache = visionKeys(storage, {});
  try {
    assert.equal(await cache.read(a), "one");
    assert.equal(await cache.read(b), "two");
    assert.equal(await cache.read(save(b, { ...opts, remove: true })), "");
  } finally {
    cache.clear();
  }
});

test("legacy key can be renamed and removed without any model or decrypting its secret", () => {
  const original = {
    secret: storage.encryptString("old-secret").toString("base64"),
  };
  const profile = credentials(original, {}).api.profiles[0];
  assert.ok(profile, "legacy key must appear in saved profiles");
  const renamed = savePermissionKey(
    original,
    { provider: "api", keyId: profile.id, keyName: "Old work key" },
    {},
    {},
  ).config;
  assert.equal(credentials(renamed, {}).api.profiles[0].name, "Old work key");
  assert.equal(key(renamed), "old-secret");
  const deleted = savePermissionKey(
    renamed,
    { provider: "api", keyId: profile.id, remove: true },
    {},
    {},
  ).config;
  assert.equal(credentials(deleted, {}).api.profiles.length, 0);
  assert.equal(key(deleted), "");
  assert.equal(deleted.models, undefined);
});

test("each model restores its own key after switching providers and restarting", () => {
  const a = save({}, { model: "model-a", key: "one" });
  const first = active(a);
  const b = save(a, { model: "model-b", keyId: "", key: "two" });
  const second = active(b);
  const other = save(b, {
    provider: "vercel",
    model: "model-a",
    key: "vck_other",
  });
  const restart = JSON.parse(JSON.stringify(other));
  assert.equal(key(save(restart, { model: "model-a" })), "one");
  assert.equal(key(save(restart, { model: "model-b" })), "two");
  const shared = save(restart, { model: "model-c", keyId: first });
  assert.equal(key(save(shared, { model: "model-c" })), "one");
  assert.equal(
    rememberedKey(credentials(shared, {}).api, "api", "model-b"),
    second,
  );
  assert.throws(
    () => save(shared, { provider: "vercel", keyId: first }),
    /unavailable/,
  );
});

test("key checkpoints remember another model without changing the live model or key", () => {
  const a = save({}, { model: "model-a", key: "one" });
  const saved = savePermissionKey(
    a,
    { provider: "api", model: "model-b", key: "two", keyId: "" },
    storage,
    {},
  );
  assert.equal(saved.config.models.api, "model-a");
  assert.equal(key(saved.config), "one");
  assert.equal(key(save(saved.config, { model: "model-b" })), "two");
  assert.equal(key(save(saved.config, { model: "model-a" })), "one");
});

test("model key memory includes the custom URL and deletes every reference without fallback", () => {
  const opts = {
    provider: "custom",
    model: "__proto__",
    baseUrl: "https://one.example/v1",
  };
  const a = save({}, { ...opts, key: "one" });
  const first = active(a, "custom");
  const b = save(a, { ...opts, model: "another", keyId: first });
  const c = save(b, {
    ...opts,
    baseUrl: "https://two.example/v1",
    keyId: "",
    key: "two",
  });
  const restart = JSON.parse(JSON.stringify(c));
  assert.equal(key(save(restart, opts), "custom"), "one");
  assert.equal(
    key(
      save(restart, { ...opts, baseUrl: "https://two.example/v1" }),
      "custom",
    ),
    "two",
  );
  const removed = savePermissionKey(
    restart,
    { ...opts, keyId: first, remove: true },
    storage,
    {},
  ).config;
  assert.equal(key(removed, "custom"), "two");
  assert.equal(key(save(removed, opts), "custom"), "");
  assert.equal(key(save(removed, { ...opts, model: "another" }), "custom"), "");
  assert.equal(JSON.stringify(removed.keySelections).includes(first), false);
});

test("legacy model selection migrates before a different model gets a new default", () => {
  const legacy = {
    models: { api: "model-a" },
    secret: storage.encryptString("old").toString("base64"),
  };
  const next = save(legacy, { model: "model-b", keyId: "", key: "new" });
  assert.equal(key(save(next, { model: "model-a" })), "old");
  assert.equal(key(save(next, { model: "model-b" })), "new");
});
