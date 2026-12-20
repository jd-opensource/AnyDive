const test = require("node:test");
const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const { once } = require("node:events");
const { normalizeBaseUrl } = require("../app/gateway-url");
const { saveConfig, credentials, readKey } = require("../app/providers");
const { CustomGateway } = require("../app/vercel");
const { endpoint } = require("../app/local-services");

const root = "https://gateway.example.com/team/v1";
const storage = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from(s),
  decryptString: (b) => b.toString(),
};
const save = (config, changes = {}, env = {}) =>
  saveConfig(
    config,
    {
      provider: "custom",
      model: "@org/vision+local",
      baseUrl: root,
      voiceInput: "provider",
      autoListen: true,
      preferences: "",
      ...changes,
    },
    storage,
    env,
  );
const key = (config, env = {}) => readKey("custom", config, storage, env);

test("custom API roots accept HTTPS and loopback HTTP, never URL credentials or queries", () => {
  for (const base of [
    root,
    "http://127.0.0.1:8000",
    "http://[::1]:8080/v1",
    "http://localhost:3000/api",
  ]) {
    assert.equal(normalizeBaseUrl(base + "///"), base);
    assert.equal(normalizeBaseUrl(base + "/chat/completions/"), base);
  }
  for (const baseUrl of [
    undefined,
    "",
    "example.com",
    "file:///tmp/a",
    "https:gateway.example.com",
    "https://user:pass@gateway.example.com",
    root + "?key=example",
    root + "#token",
    root + "/chat/completions/chat/completions",
    "http://localhost.example.com",
    "http://127.0.0.1.example.org",
    "http://192.168.0.9:8000",
    "http://[::]",
  ])
    assert.throws(() => save({}, { baseUrl }), /base URL|HTTPS/);
  assert.throws(() => save({}, { model: "  " }), /model/);
});

test("a gateway change clears saved credentials and auto-listening, even on the same host", () => {
  const initial = save({}, { key: "saved-key" });
  const same = save(initial, {
    baseUrl: "https://GATEWAY.example.com:443/team/v1/",
  });
  assert.equal(key(same), "saved-key");
  assert.equal(same.autoListen, true);
  assert.equal(key(save(initial, { remove: true })), "");
  for (const baseUrl of [
    "https://other.example.com/team/v1",
    root + "/other",
    "http://localhost:3000/v1",
  ]) {
    const next = save(initial, { baseUrl });
    assert.equal(next.autoListen, false);
    assert.equal(next.customSecret, undefined);
    assert.equal(key(next), "");
    assert.equal(key({ ...initial, customBaseUrl: baseUrl }), "");
    assert.equal(
      key(save(initial, { baseUrl, key: "replacement" })),
      "replacement",
    );
    assert.equal(save(next, { baseUrl }).autoListen, true);
  }
});

test("a custom environment key only works with its matching API root", () => {
  const env = {
    ANYDIVE_CUSTOM_API_KEY: "only-for-team",
    ANYDIVE_CUSTOM_BASE_URL: root + "/",
    OPENAI_API_KEY: "other-provider",
  };
  const config = save({}, {}, env);
  assert.equal(key(config, env), "only-for-team");
  assert.equal(credentials(config, env).custom.env, "ANYDIVE_CUSTOM_API_KEY");
  assert(!JSON.stringify(credentials(config, env)).includes("only-for-team"));
  assert.throws(() => save(config, { key: "override" }, env), /environment/);
  for (const baseUrl of [root + "/other", "https://another.example.com/v1"]) {
    const other = save(config, { baseUrl }, env);
    assert.equal(key(other, env), "");
    assert.equal(credentials(other, env).custom.env, null);
    assert.equal(
      key(save(other, { baseUrl, key: "own-key" }, env), env),
      "own-key",
    );
  }
  for (const base of [
    undefined,
    "invalid",
    "http://gateway.example.com/team/v1",
  ])
    assert.equal(key(config, { ...env, ANYDIVE_CUSTOM_BASE_URL: base }), "");
});

test("a local gateway gets the transcript, tools and updated image, and cannot redirect the request", async (t) => {
  const requests = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    requests.push({
      path: req.url,
      auth: req.headers.authorization,
      body: JSON.parse(body),
    });
    if (req.url === "/redirect/chat/completions") {
      res.writeHead(307, { Location: "/unexpected" });
      return res.end();
    }
    const message =
      requests.length === 1
        ? {
            role: "assistant",
            tool_calls: [
              {
                id: "move",
                type: "function",
                function: {
                  name: "desktop",
                  arguments: JSON.stringify({
                    steps: [{ action: "scroll", dy: 90 }],
                  }),
                },
              },
            ],
          }
        : { role: "assistant", content: "Done" };
    res.end(JSON.stringify({ choices: [{ message }] }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const origin = "http://127.0.0.1:" + server.address().port;
  const events = [];
  let frames = 0;
  const client = (baseUrl) =>
    new CustomGateway(
      "sample",
      {
        baseUrl,
        model: "@org/vision+local",
        preferences: "",
        arm() {},
        cancel() {},
        status() {},
        frame: async () => "image-" + ++frames,
        act: async (steps) => {
          events.push(steps);
        },
        done: (text) => events.push(text),
        error: (text) => events.push({ error: text }),
      },
      async (url, init) => {
        if (url === endpoint("whisper") + "/inference") {
          assert.equal(init.headers, undefined);
          assert.equal(await init.body.get("file").text(), "audio");
          return Response.json({ text: "Next page please." });
        }
        assert.equal(new URL(url).origin, origin);
        return fetch(url, init);
      },
    );
  await client(origin + "/v1/").ask(null, "data:audio/wav;base64,YXVkaW8=");
  assert.deepEqual(events, [[{ action: "scroll", dy: 90 }], "Done"]);
  assert.equal(requests.length, 2);
  for (const [i, { path, auth, body }] of requests.entries()) {
    assert.equal(path, "/v1/chat/completions");
    assert.equal(auth, "Bearer sample");
    assert.equal(body.model, "@org/vision+local");
    assert.equal(body.tools[0].function.name, "desktop");
    assert.equal(
      body.messages.at(-1).content[1].image_url.url,
      "image-" + (i + 1),
    );
    assert.doesNotMatch(JSON.stringify(body), /input_audio|YXVkaW8=/);
  }
  assert.equal(
    requests[0].body.messages.at(-1).content[0].text,
    "Next page please",
  );
  assert.equal(requests[1].body.messages.at(-2).tool_call_id, "move");
  await client(origin + "/redirect").ask("What is on screen?");
  assert.ok(events.at(-1).error);
  assert.equal(requests.length, 3);
  assert.equal(requests.at(-1).path, "/redirect/chat/completions");
});
