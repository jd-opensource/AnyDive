const test = require("node:test");
const assert = require("node:assert/strict");
const { DeepSeekTransport } = require("../app/deepseek");
const { decision } = require("../app/pilot/session");
const { parse } = require("../app/pilot/dsl");
const { sessionKey } = require("../app/inkling");
const route = {
  host: "compatible",
  base: "https://test.invalid/path/v1",
  model: "thinkingmachines/Inkling-2-Small",
  effort: "auto",
};
function plan(args, target = route, content = null) {
  const mock = async () =>
    Response.json({
      choices: [
        {
          message: content
            ? { content }
            : {
                tool_calls: [
                  {
                    type: "function",
                    id: "one",
                    function: {
                      name: "desktop",
                      arguments: JSON.stringify(args),
                    },
                  },
                ],
              },
        },
      ],
    });
  return new DeepSeekTransport("fixture", mock, false, null, target)
    .send(
      { instructions: "test" },
      [],
      () => [],
      new AbortController().signal,
      {},
    )
    .then(decision);
}
test("Inkling accepts complete string arrays and normal DSL strings", async () => {
  for (const commands of [
    ["move 750,252", "observe"],
    "move 750,252\nobserve",
  ]) {
    const { call } = await plan({ commands });
    assert.deepEqual(
      parse(call.input).map((x) => x.action),
      ["move", "observe"],
    );
  }
});
test("Reject unsafe or ambiguous arrays and preserve isolation", async () => {
  for (const commands of [
    [],
    [""],
    ["move 2,3\nclick"],
    [1],
    [{ x: 3 }],
    Array(17).fill("click"),
  ])
    await assert.rejects(plan({ commands }));
  const commands = ["move 1,2"];
  await assert.rejects(plan({ commands, other: true }));
  await assert.rejects(plan({ commands }, { ...route, model: "another" }));
  await assert.rejects(plan({ commands }, { ...route, host: "gateway" }));
  const { call } = await plan({ commands: ["inspect 650,40,900,350"] });
  assert.throws(() => parse(call.input));
  assert.equal((await plan({}, route, "click 100,200")).call, undefined);
});
test("Inkling credential bound to exact target and HTTPS", () => {
  const input = JSON.stringify({ ...route, key: "test" });
  assert.equal(sessionKey(route, input), "test");
  assert.equal(
    sessionKey({ ...route, base: route.base + "/other" }, input),
    "",
  );
  assert.equal(sessionKey({ ...route, model: "other" }, input), "");
  const http = { ...route, base: "http://test.invalid" };
  assert.equal(sessionKey(http, JSON.stringify({ ...http, key: "test" })), "");
  assert.equal(sessionKey(route, "bad json"), "");
});
test("Inkling adds only a valid full-frame cursor next to the latest screenshot", () => {
  const { annotateFrame } = require("../app/inkling");
  for (const cursor of [[0, 1000], null, [1001, 0], ["unexpected", 2]]) {
    const content = [
      {
        type: "text",
        text: JSON.stringify({ cursor, coordinate_system: "normalized_1000" }),
      },
      { type: "image_url" },
    ];
    annotateFrame([{ role: "user", content }]);
    if (cursor?.[0] === 0) assert.match(content.at(-1).text, /0,1000/);
    else assert.equal(content.length, 2);
  }
});

const { Pilot } = require("../app/pilot/session");
const { ControlHistory } = require("../app/control-history");
const headers = { "Content-Type": "text/event-stream" };
const usage = {
  prompt_tokens: 1491,
  completion_tokens: 196,
  total_tokens: 1687,
};
const packet = (delta = {}, finish_reason = null) => ({
  id: "gen",
  choices: [{ index: 0, delta, finish_reason }],
});
const part = (args, id = "cmd") => ({
  tool_calls: [
    {
      id,
      index: 0,
      type: "function",
      function: { name: "desktop", arguments: args },
    },
  ],
});
const data = (x) => "data: " + JSON.stringify(x) + "\n\n";
const sse = (...chunks) =>
  new Response(chunks.map(data).join("") + "data: [DONE]\n\n", { headers });
const done = () =>
  Response.json({
    choices: [
      {
        message: { role: "assistant", content: "complete" },
        finish_reason: "stop",
      },
    ],
    usage,
  });
const move = () =>
  packet(part(JSON.stringify({ commands: "move 250,750" })), "tool_calls");
function setupInk(responses, target = route, options = {}) {
  const sent = [],
    actions = [],
    errors = [],
    answers = [],
    events = [];
  const wire = new DeepSeekTransport(
    "fixture",
    async (_, opts) => {
      sent.push(JSON.parse(opts.body));
      const response = responses.shift();
      if (!response) throw Error("unexpected request");
      return response();
    },
    false,
    null,
    target,
  );
  let sequence = 0;
  const pilot = new Pilot(
    {
      model: target.model,
      preferences: "",
      arm() {},
      status() {},
      translate: (t) => t,
      done: (t) => answers.push(t),
      fail: (t) => errors.push(t),
    },
    {
      wire,
      options,
      audit: () => (event) => events.push(event),
      capture: {
        select() {},
        stop() {},
        fence() {},
        async frame() {
          return {
            meta: { coordinate_system: "normalized_1000", cursor: [200, 300] },
            images: ["data:image/jpeg;base64,frame" + ++sequence],
          };
        },
      },
      prepare() {},
      disarm() {},
      controls: () => ({}),
      preview: () => false,
      async execute(steps, ctx, signal, receipt) {
        for (const item of steps) {
          signal.throwIfAborted();
          actions.push(item.action);
          receipt.completed++;
        }
      },
    },
  );
  return { pilot, sent, actions, errors, answers, events };
}
test("Inkling reads trailing stream usage, budgets real tokens and records both counts", async () => {
  const t = setupInk(
    [
      () => sse(move(), packet({}, "tool_calls"), { usage }),
      () => sse(packet({ content: "ok" }, "stop"), { choices: [], usage }),
    ],
    route,
    { tokens: 4000 },
  );
  await t.pilot.ask("move");
  assert.deepEqual(t.actions, ["move"]);
  assert.deepEqual(t.answers, ["ok"]);
  assert.deepEqual(
    t.sent.map((s) => s.stream_options),
    [{ include_usage: true }, { include_usage: true }],
  );
  assert.match(t.sent[0].tools[0].function.description, /X\+W/);
  const records = t.events.filter((x) => x.tokens);
  const history = new ControlHistory("", {
    isAsyncEncryptionAvailable: async () => false,
  });
  const row = history.start("move", route.model);
  for (const event of records) history.event(row, event);
  assert.deepEqual(
    row.events.map((x) => x.tokens),
    [1687, 1687],
  );
  assert.equal(row.events[0].estimated, false);
  assert.equal(row.events[0].inputTokens, 1491);
  assert.equal(row.events[0].outputTokens, 196);
});
test("Inkling usage can still stop an over-budget batch; absent counts are estimated", async () => {
  const t = setupInk([() => sse(move(), { choices: [], usage })], route, {
    tokens: 1687,
  });
  await t.pilot.ask("move");
  assert.deepEqual(t.actions, []);
  assert.match(t.errors[0], /budget/);
  const u = setupInk([() => sse(packet({ content: "ok" }, "stop"))]);
  await u.pilot.ask("test");
  assert.ok(u.events.at(-1).estimated);
});
test("Malformed Inkling stream retries once on a fresh frame, then restores streaming", async () => {
  const t = setupInk([
    () => new Response("data: {broken\n\n", { headers }),
    () =>
      Response.json({
        choices: [
          {
            message: part(
              JSON.stringify({ commands: ["inspect 20,30,100,140"] }),
            ),
            finish_reason: "tool_calls",
          },
        ],
        usage,
      }),
    () => sse(packet({ content: "ok" }, "stop"), { choices: [], usage }),
  ]);
  await t.pilot.ask("look");
  assert.deepEqual(
    t.sent.map((r) => r.stream),
    [true, false, true],
  );
  assert.equal(t.sent[1].stream_options, undefined);
  assert.match(JSON.stringify(t.sent[1]), /frame2/);
  assert.match(
    t.sent[2].messages.at(-1).content.at(-1).text,
    /Recently inspected.*20,30,100,140/,
  );
  assert.equal(
    t.events.find((e) => e.state === "executed").inklingMode,
    "fallback",
  );
  assert.deepEqual(t.actions, ["inspect"]);
  assert.deepEqual(t.answers, ["ok"]);
});
test("Inkling early move is issued before EOF, interrupted tail never becomes a click", async () => {
  let ctrl;
  const t = setupInk([
    () =>
      new Response(
        new ReadableStream({
          start(c) {
            ctrl = c;
            c.enqueue(
              new TextEncoder().encode(
                data(packet(part('{"commands":"move 1,2\\nclick 9,'))),
              ),
            );
          },
        }),
        { headers },
      ),
    done,
  ]);
  const ask = t.pilot.ask("move");
  await new Promise((resolve) => setImmediate(resolve));
  const early = t.actions.slice();
  ctrl.close();
  await ask;
  assert.deepEqual(early, ["move"]);
  assert.deepEqual(t.actions, ["move"]);
  assert.deepEqual(
    t.sent.map((s) => s.stream),
    [true, false],
  );
  assert.match(t.sent[1].messages[1].content, /completed prefix/);
  assert.equal(t.events.find((x) => x.state === "replan").completed, 1);
  assert.deepEqual(t.answers, ["complete"]);
});
test("Inkling retry cannot loop and does not retry refusal, cancellation, HTTP failures or ambiguous actions", async () => {
  for (const response of [
    () => sse(packet({ refusal: "declined" }, "stop")),
    () => sse(packet({}, "content_filter")),
    () => new Response("", { status: 401 }),
    () => sse(move(), packet(part("{}"))),
    () => sse({ choices: [{}, {}] }),
  ]) {
    const t = setupInk([response, done]);
    await t.pilot.ask("move");
    assert.equal(t.sent.length, 1);
    assert.deepEqual(t.actions, []);
    assert.equal(t.errors.length, 1);
  }
  const t = setupInk([() => sse(), () => sse(), done]);
  await t.pilot.ask("action");
  assert.equal(t.sent.length, 2);
  assert.equal(t.errors.length, 1);
  const stop = setupInk([
    () => {
      stop.pilot.pause();
      return sse();
    },
    done,
  ]);
  await stop.pilot.ask("cancel before tool");
  assert.equal(stop.sent.length, 1);
});
test("Other models retain request, prompt, error handling and tool definition", async () => {
  for (const target of [
    { ...route, model: "other" },
    { ...route, host: "direct", model: "deepseek-flash" },
  ]) {
    const t = setupInk([() => sse(), done], target);
    await t.pilot.ask("test");
    assert.equal(t.sent.length, 1);
    assert.equal(t.sent[0].stream, true);
    assert.equal(!!t.sent[0].stream_options, target.host === "direct");
    assert.match(
      t.sent[0].tools[0].function.description,
      /inspect \[X,Y,W,H\] for HD/,
    );
    assert.doesNotMatch(t.sent[0].messages[0].content, /A crop costs/);
    assert.equal(t.events.at(-1).inklingMode, undefined);
  }
});

test("Only the compatible Inkling route defaults to Minimal, with explicit choices preserved", async () => {
  const rules = require("../app/pilot/reasoning");
  const { resolveVision } = require("../app/pilot/routes");
  const target = { ...route, effort: undefined };
  assert.equal(resolveVision(target).effort, "minimal");
  assert.deepEqual(rules.describe(target.host, target.model).levels, [
    "minimal",
    "low",
    "medium",
    "high",
  ]);
  for (const effort of [
    undefined,
    "minimal",
    "auto",
    "none",
    "low",
    "medium",
    "high",
  ]) {
    const t = setupInk([done], { ...route, effort });
    await t.pilot.ask("test");
    assert.equal(
      t.sent[0].reasoning_effort,
      effort === "auto" ? undefined : (effort ?? "minimal"),
    );
    if (!effort || effort === "minimal")
      assert.equal(t.sent[0].max_tokens, 2048);
    assert.equal(t.sent[0].stream, true);
  }
  for (const other of [
    { ...target, model: "other" },
    { ...target, host: "gateway" },
  ]) {
    assert.equal(resolveVision(other).effort, "auto");
    assert.throws(() => resolveVision({ ...other, effort: "minimal" }));
  }
});
test("Inkling preserves reported reasoning in stream and fallback history without double-counting", async () => {
  const u = { ...usage, completion_tokens_details: { reasoning_tokens: 154 } };
  const t = setupInk(
    [
      () => sse(move(), { choices: [], usage: u }),
      () => sse(),
      () =>
        Response.json({
          choices: [{ message: { content: "ok" }, finish_reason: "stop" }],
          usage: {
            ...usage,
            completion_tokens_details: { reasoning_tokens: 0 },
          },
        }),
    ],
    { ...route, effort: "minimal" },
    { tokens: 3400 },
  );
  await t.pilot.ask("move");
  const h = new ControlHistory("", {
    isAsyncEncryptionAvailable: async () => false,
  });
  const row = h.start("move", route.model);
  for (const e of t.events) h.event(row, e);
  const used = row.events.filter((e) => e.tokens);
  assert.deepEqual(
    used.map((e) => [
      e.inklingMode,
      e.reasoningTokens,
      e.outputTokens,
      e.tokens,
    ]),
    [
      ["stream", 154, 196, 1687],
      ["fallback", 0, 196, 1687],
    ],
  );
  assert.deepEqual(
    t.sent.map((s) => s.reasoning_effort),
    ["minimal", "minimal", "minimal"],
  );
  assert.deepEqual(t.actions, ["move"]);
  assert.deepEqual(t.answers, ["ok"]);
  const other = setupInk(
    [() => sse(packet({ content: "ok" }, "stop"), { choices: [], usage: u })],
    { ...route, model: "other" },
  );
  await other.pilot.ask("test");
  assert.equal(other.events.at(-1).reasoningTokens, undefined);
});
test("Missing or impossible reasoning is unknown and is never inferred from output", () => {
  const { reasoningTokens } = require("../app/inkling");
  for (const n of [undefined, null, -1, 1.25, "6", 197])
    assert.equal(
      reasoningTokens(
        { completion_tokens_details: { reasoning_tokens: n } },
        { output_tokens: 196, total_tokens: 1687 },
      ),
      undefined,
    );
  assert.equal(
    reasoningTokens({ reasoning_tokens: 12 }, { output_tokens: 196 }),
    12,
  );
});
test("History UI labels known, partial and zero reasoning and leaves other models alone", async () => {
  const vm = require("node:vm");
  const code = require("node:fs").readFileSync(
    require.resolve("../app/history-view.js"),
    "utf8",
  );
  const elements = new Map();
  const item = () => ({
    textContent: "",
    children: [],
    setAttribute() {},
    append(x) {
      this.children.push(x);
    },
    replaceChildren() {
      this.children = [];
    },
  });
  const $ = (k) => {
    if (!elements.has(k)) elements.set(k, item());
    return elements.get(k);
  };
  const texts = (e) => [e.textContent, ...e.children.flatMap(texts)].join(" ");
  const render = async (events, lang = "zh-CN") => {
    const row = {
      input: "mock",
      model: route.model,
      time: 1,
      state: "done",
      events,
    };
    await vm.runInNewContext(code + "\nshowControlHistory()", {
      $,
      document: { createElement: item },
      uiLanguage: lang,
      anydive: { invoke: async () => ({ enabled: true, rows: [row] }) },
      page: "History",
      resizeBar() {},
    });
    return texts($("historyRows"));
  };
  const known = {
    tokens: 1687,
    inklingMode: "stream",
    inputTokens: 1491,
    outputTokens: 196,
    reasoningTokens: 154,
  };
  assert.match(await render([known, known]), /3374 tokens · 其中推理 308/);
  assert.match(
    await render([known, { ...known, reasoningTokens: undefined }]),
    /已知推理 154.*推理用量未知/,
  );
  assert.match(
    await render([{ ...known, reasoningTokens: 0 }], "en"),
    /Out 196 · Of which reasoning 0/,
  );
  assert.doesNotMatch(await render([{ tokens: 2 }]), /推理/);
});
