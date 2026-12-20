const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { checkKey } = require("../app/key-check");
const {
  keyForCheck,
  saveConfig,
  savePermissionKey,
  readKey,
} = require("../app/providers");
const reply = (status, data = { data: [] }) =>
  new Response(JSON.stringify(data), { status });

test("read-only key checks distinguish authentication, permissions, limits and outage without returning bodies", async () => {
  for (const [status, state] of [
    [200, "valid"],
    [401, "invalid"],
    [403, "forbidden"],
    [402, "quota"],
    [429, "limited"],
    [500, "unavailable"],
    [404, "unsupported"],
    [405, "unsupported"],
    [302, "redirect"],
    [400, "unverified"],
  ]) {
    const result = await checkKey(
      { provider: "api", key: "test-secret" },
      {
        fetch: async (url, options) => {
          assert.equal(url, "https://api.openai.com/v1/models");
          assert.equal(options.method, "GET");
          assert.equal(options.redirect, "manual");
          assert.equal(options.headers.Authorization, "Bearer test-secret");
          assert.equal(options.body, undefined);
          return reply(status, {
            data: [],
            message: "test-secret private-text",
          });
        },
      },
    );
    assert.equal(result.state, state);
    assert.equal(result.httpStatus, status);
    assert.equal(JSON.stringify(result).includes("test-secret"), false);
    assert.equal(JSON.stringify(result).includes("private-text"), false);
    assert.ok(Date.parse(result.checkedAt));
  }
});

test("Gemini credentials use headers and invalid-key reason is recognized without exposing Google errors", async () => {
  const result = await checkKey(
    { provider: "gemini", key: "AIza-test" },
    {
      fetch: async (url, options) => {
        assert.equal(url.includes("AIza-test"), false);
        assert.equal(options.headers["x-goog-api-key"], "AIza-test");
        return reply(400, {
          error: {
            details: [{ reason: "API_KEY_INVALID" }],
            message: "sensitive",
          },
        });
      },
    },
  );
  assert.equal(result.state, "invalid");
});

test("Vercel and OpenRouter check authenticated account endpoints instead of public catalogs", async () => {
  for (const [provider, endpoint, data] of [
    [
      "vercel",
      "https://ai-gateway.vercel.sh/v1/credits",
      { balance: "0", total_used: "5" },
    ],
    [
      "openrouter",
      "https://openrouter.ai/api/v1/key",
      { data: { label: "private label" } },
    ],
    ["routerlive", "https://openrouter.ai/api/v1/key", { data: {} }],
    ["deepseek", "https://api.deepseek.com/models", { data: [] }],
  ]) {
    const result = await checkKey(
      { provider, key: "secret" },
      {
        fetch: async (url) => {
          assert.equal(url, endpoint);
          return reply(200, data);
        },
      },
    );
    assert.equal(result.state, "valid");
  }
});

test("public or malformed compatible catalogs never claim a key is valid", async () => {
  for (const status of [200, 302, 404, 500]) {
    const calls = [];
    const result = await checkKey(
      { provider: "custom", key: "secret", baseUrl: "https://example.com/v1" },
      {
        fetch: async (_, options) => {
          calls.push(options);
          return reply(calls.length === 1 ? 200 : status);
        },
      },
    );
    assert.equal(result.state, "unverified");
    assert.equal(calls[1].headers.Authorization, undefined);
  }
  const result = await checkKey(
    { provider: "api", key: "secret" },
    { fetch: async () => new Response("<html>sign in</html>") },
  );
  assert.equal(result.state, "unverified");
  const large = await checkKey(
    { provider: "api", key: "secret" },
    { fetch: async () => new Response("x".repeat(600000)) },
  );
  assert.equal(large.state, "unverified");
});

test("real HTTP check validates protected catalog, refuses credential redirects and times out", async (t) => {
  const requests = [];
  const server = http.createServer((req, res) => {
    requests.push({ url: req.url, auth: req.headers.authorization });
    if (req.url === "/slow/models") return;
    if (req.url === "/redirect/models") {
      res.writeHead(302, { Location: "/leak" });
      return res.end();
    }
    res.writeHead(req.headers.authorization === "Bearer secret" ? 200 : 401, {
      "Content-Type": "application/json",
    });
    res.end(JSON.stringify({ data: [] }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const root = "http://127.0.0.1:" + server.address().port;
  const run = (suffix, key = "secret", options) =>
    checkKey({ provider: "custom", key, baseUrl: root + suffix }, options);
  assert.equal((await run("/v1")).state, "valid");
  assert.equal((await run("/v1", "wrong")).state, "invalid");
  assert.equal((await run("/redirect")).state, "redirect");
  assert.equal(
    requests.some((r) => r.url === "/leak"),
    false,
  );
  assert.equal(
    (await run("/slow", "secret", { timeout: 50 })).state,
    "timeout",
  );
  assert.equal((await run("/v1", "")).state, "missing");
});

test("checking a historical key uses its bound URL without activating it or changing preferences", () => {
  const storage = {
    isEncryptionAvailable: () => true,
    encryptString: (s) => Buffer.from(s).reverse(),
    decryptString: (b) => Buffer.from(b).reverse().toString(),
  };
  const config = saveConfig(
    {},
    {
      provider: "custom",
      model: "model",
      baseUrl: "https://current.example/v1",
      key: "current-key",
    },
    storage,
    {},
  );
  const older = savePermissionKey(
    config,
    {
      provider: "custom",
      baseUrl: "https://old.example/v1",
      key: "old-key",
      keyId: "",
    },
    storage,
    {},
  );
  const before = JSON.stringify(older.config);
  assert.deepEqual(
    keyForCheck(
      older.config,
      {
        provider: "custom",
        baseUrl: "https://old.example/v1",
        keyId: older.keyId,
      },
      storage,
      {},
    ),
    { provider: "custom", baseUrl: "https://old.example/v1", key: "old-key" },
  );
  assert.equal(JSON.stringify(older.config), before);
  assert.equal(readKey("custom", older.config, storage, {}), "current-key");
  assert.throws(
    () =>
      keyForCheck(
        older.config,
        {
          provider: "custom",
          baseUrl: "https://current.example/v1",
          keyId: older.keyId,
        },
        storage,
        {},
      ),
    /unavailable/,
  );
});
