const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const {
  resolveVision,
  currentVision,
  recipient,
  catalog,
  sameEndpoint,
} = require("../app/pilot/routes");
const { DeepSeekTransport, query } = require("../app/deepseek");
const {
  customVoiceRoute,
  speechSession,
  gatewayVoices,
} = require("../app/speech-models");
const { Dictation } = require("../app/dictation");

test("Pilot migrations keep the original host until explicitly changed", () => {
  const config = {
    deepseekGateway: true,
    deepseekGatewayModel: "openai/gpt-6.1-terra",
  };
  const cdn = currentVision(config),
    direct = currentVision({ ...config, gatewayLine: "direct" });
  assert.equal(cdn.base, "https://apic1.ohmycdn.com/v1");
  assert.equal(direct.base, "https://api.ohmygpt.com/v1");
  assert.notEqual(recipient(cdn), recipient(direct));
  assert.equal(currentVision({}).model, "deepseek-flash");
  assert.equal(
    currentVision({ deepseekBaseUrl: "https://proxy.example.com/v1" }).base,
    "https://proxy.example.com/v1",
  );
  for (const model of gatewayVoices) {
    const voice = speechSession(model, "direct");
    assert.equal(new URL(voice.url).hostname, "api.ohmygpt.com");
    assert.equal(new URL(voice.url).searchParams.get("model"), model);
  }
  assert.equal(
    new URL(speechSession("gpt-realtime", "direct").url).hostname,
    "api.openai.com",
  );
  assert.throws(() =>
    resolveVision({
      host: "gateway",
      model: "foo",
      line: "https://example.com",
    }),
  );
});
test("custom endpoints are isolated by normalized root and cannot capture another provider's credentials", () => {
  const route = (base) =>
    resolveVision({ host: "compatible", base, model: "vision-1" });
  const a = route("https://example.org/v1/chat/completions");
  assert.equal(a.base, "https://example.org/v1");
  assert.equal(sameEndpoint(a, route("https://example.org/v1/")), true);
  assert.equal(sameEndpoint(a, route("https://example.org/v2")), false);
  assert.equal(
    sameEndpoint(
      route("https://api.openai.com/v1"),
      resolveVision({ host: "openai", model: "gpt-4o" }),
    ),
    false,
  );
  for (const bad of [
    "http://example.org/v1",
    "https://name:pass@example.org",
    "https://example.org?key=secret",
    "https://example.org/#foo",
  ]) {
    assert.throws(() => route(bad));
    assert.throws(() => customVoiceRoute(bad, "rt"));
  }
  const c = customVoiceRoute(
    "wss://voice.example.org/v1/realtime",
    "example/rt",
  );
  assert.equal(
    speechSession(null, "direct", c).url,
    "wss://voice.example.org/v1/realtime?model=example%2Frt",
  );
});
test("Pilot provider presets route catalogs, text and desktop actions to the same endpoint", async () => {
  for (const [host, base] of Object.entries({
    openai: "https://api.openai.com/v1",
    gemini: "https://generativelanguage.googleapis.com/v1beta/openai",
    qwen: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    gateway: "https://api.ohmygpt.com/v1",
    compatible: "http://127.0.0.1:8734/v1",
  })) {
    const route = resolveVision({
      host,
      model: "example",
      line: "direct",
      base: host === "compatible" ? base : "https://wrong.invalid",
    });
    const request = async (url, init) => {
      assert.equal(init.redirect, "error");
      assert.equal(init.headers.Authorization, "Bearer fixture");
      if (url === base + "/models")
        return Response.json({
          data: [{ id: "example" }, { id: "example" }, { id: "bad id" }],
        });
      assert.equal(url, base + "/chat/completions");
      const body = JSON.parse(init.body);
      assert.equal(body.model, "example");
      assert(!body.thinking);
      if (body.tools) assert.equal(body.tools[0].function.name, "desktop");
      return Response.json({
        choices: [
          {
            message: {
              content: body.tools ? "ok" : JSON.stringify({ answer: "ok" }),
            },
          },
        ],
      });
    };
    assert.deepEqual(await catalog(route, "fixture", request), [
      { id: "example" },
    ]);
    const wire = new DeepSeekTransport("fixture", request, false, null, route);
    const signal = new AbortController().signal;
    await wire.send({}, [], () => [], signal, {});
    assert.equal(
      (await query("fixture", "test", signal, request, false, null, route))
        .answer,
      "ok",
    );
  }
});
test("Ollama reads only local tags, blocks text-only images and never sends bearer credentials", async () => {
  let chat = 0;
  const route = resolveVision({ host: "ollama", model: "text:local" });
  const request = async (url, opts) => {
    assert(url.startsWith(route.base.slice(0, -3) + "/"));
    assert.equal(opts.headers?.Authorization, undefined);
    const model = opts.body && JSON.parse(opts.body).model;
    switch (new URL(url).pathname) {
      case "/api/tags":
        return Response.json({
          models: ["text:local", "eyes", "remote", "x:cloud"].map((name) => ({
            name,
          })),
        });
      case "/api/show":
        return Response.json(
          model === "remote"
            ? { remote_host: "elsewhere" }
            : {
                capabilities:
                  model === "eyes" ? ["vision", "tools"] : ["tools"],
              },
        );
      case "/v1/chat/completions":
        chat++;
        return Response.json({
          choices: [
            {
              message: {
                content:
                  model === "eyes" ? "ok" : JSON.stringify({ answer: "ok" }),
              },
            },
          ],
        });
      default:
        throw Error("Unexpected request");
    }
  };
  assert.deepEqual(await catalog(route, "fixture", request), [
    { id: "eyes", vision: true },
    { id: "text:local", vision: false },
  ]);
  const signal = new AbortController().signal;
  const send = (model) =>
    new DeepSeekTransport("fixture", request, false, null, {
      ...route,
      model,
    }).send({}, [], () => [], signal, {});
  await assert.rejects(send("text:local"), /text only/);
  await assert.rejects(send("remote"), /cloud/);
  assert.equal(chat, 0);
  await send("eyes");
  await query("fixture", "test", signal, request, false, null, route);
  assert.equal(chat, 2);
});
test("voice checks distinguish network resets from authentication failures without returning secrets", () => {
  for (const code of ["ECONNRESET", 401, 403, 429]) {
    let message;
    const d = new Dictation(
      "private",
      { close() {} },
      {
        model: gatewayVoices[0],
        line: "direct",
        probe() {},
        error(m) {
          message = m;
        },
      },
      class extends EventEmitter {
        terminate() {}
      },
    );
    if (typeof code === "number")
      d.socket.emit("unexpected-response", null, {
        statusCode: code,
        resume() {},
      });
    else d.socket.emit("error", { code, message: "private" });
    assert.match(message, /api\.ohmygpt\.com/);
    assert(message.includes(String(code)));
    assert(!message.includes("private"));
    assert(d.closed);
  }
});
test("reasoning selection keeps migrated defaults, validates supported choices and does not change the screen recipient", () => {
  const { describe, fields } = require("../app/pilot/reasoning");
  const a = currentVision({
    deepseekGateway: true,
    deepseekGatewayModel: "openai/gpt-6.1-terra",
    gatewayLine: "direct",
  });
  assert.equal(a.effort, "low");
  assert.equal(currentVision({}).effort, "none");
  const b = currentVision({
    pilotVision: { ...a, effort: "none" },
    gatewayLine: "direct",
  });
  assert.equal(recipient(a), recipient(b));
  assert.deepEqual(fields(b), { reasoning_effort: "none" });
  assert.deepEqual(fields({ ...a, effort: "auto" }), {});
  assert.throws(
    () =>
      resolveVision({
        host: "direct",
        model: "deepseek-flash",
        effort: "medium",
      }),
    /thinking/,
  );
  assert.throws(
    () => resolveVision({ host: "openai", model: "gpt-4o", effort: "low" }),
    /thinking/,
  );
  assert.equal(describe("ollama", "code", false).levels.length, 0);
  assert.equal(describe("ollama", "gpt-oss:20b", { levels: [] }).off, false);
  assert.deepEqual(
    describe("ollama", "local", { levels: ["medium", "high"], off: false })
      .levels,
    ["medium", "high"],
  );
  assert.equal(describe("gemini", "gemini-2.5-pro").off, false);
});
test("The same reasoning options reach Pilot and the text planner, including after switching off", async () => {
  for (const [host, model, effort, expected] of [
    ...["low", "medium", "high", "xhigh", "none", "auto"].map((e) => [
      "gateway",
      "openai/gpt-6.1-terra",
      e,
      e === "auto" ? {} : { reasoning_effort: e },
    ]),
    ["direct", "deepseek-flash", "none", { thinking: { type: "disabled" } }],
    [
      "direct",
      "deepseek-v4-pro",
      "max",
      { thinking: { type: "enabled" }, reasoning_effort: "max" },
    ],
    [
      "gateway",
      "deepseek/deepseek-v4.1-flash-1214",
      "high",
      { thinking: { type: "enabled" }, reasoning_effort: "high" },
    ],
    ["direct", "deepseek-flash", "auto", {}],
    ["qwen", "qwen3-vl-plus", "none", { enable_thinking: false }],
    [
      "qwen",
      "qwen3-vl-plus",
      "medium",
      { enable_thinking: true, thinking_budget: 4096 },
    ],
    ["openai", "gpt-5.1", "none", { reasoning_effort: "none" }],
    ["openai", "gpt-4.1", "auto", {}],
    ["gemini", "gemini-2.5-flash", "low", { reasoning_effort: "low" }],
    ["compatible", "example", "high", { reasoning_effort: "high" }],
    ["ollama", "deepseek-r1:14b", "on", { reasoning_effort: "low" }],
    ["ollama", "deepseek-r1:14b", "none", { reasoning_effort: "none" }],
  ]) {
    const route = resolveVision({
      host,
      model,
      effort,
      line: "direct",
      base: "https://example.org/v1",
    });
    let count = 0;
    const request = async (url, init) => {
      if (url.endsWith("/api/show"))
        return Response.json({ capabilities: ["tools", "vision", "thinking"] });
      count++;
      const body = JSON.parse(init.body);
      const keys = [
        "thinking",
        "reasoning_effort",
        "thinking_budget",
        "enable_thinking",
      ];
      assert.deepEqual(
        Object.fromEntries(
          Object.entries(body).filter(([k]) => keys.includes(k)),
        ),
        expected,
        model + " " + effort,
      );
      assert.equal(body.model, model);
      if (effort === "high" || effort === "max" || effort === "xhigh")
        assert((body.max_tokens ?? body.max_completion_tokens) >= 8192);
      if (host === "direct" && effort !== "none")
        assert.equal(body.temperature, undefined);
      return Response.json({
        choices: [
          {
            message: {
              content: body.tools ? "ok" : JSON.stringify({ answer: "ok" }),
            },
          },
        ],
      });
    };
    const signal = new AbortController().signal;
    await new DeepSeekTransport("fixture", request, false, null, route).send(
      {},
      [],
      () => [],
      signal,
      {},
    );
    await query("fixture", "test", signal, request, false, null, route);
    assert.equal(count, 2);
  }
});
