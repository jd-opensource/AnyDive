const { test } = require("node:test");
const assert = require("node:assert/strict");
const { query, DeepSeek } = require("../app/deepseek");
const { saveConfig } = require("../app/providers");
const response = ({
  steps,
  targets = steps.filter((s) => s.action === "open").map((s) => s.text),
}) =>
  Response.json({
    choices: [{ message: { content: JSON.stringify({ targets, steps }) } }],
  });
const { Catalog, installed } = require("../app/applications");
const { randomUUID } = require("node:crypto");
const name = randomUUID(),
  another = randomUUID();
installed.names = new Catalog(
  [name, another].map((path) => ({ names: [path], path })),
).names;
const ask = (steps) =>
  query("test", "x", new AbortController().signal, async () =>
    response({ steps }),
  );
test(
  "text planning uses only the requested text and generic schema; preserves order and file references",
  { skip: process.platform === "win32" },
  async () => {
    const steps = [
      { action: "create_text", text: "新内容" },
      ...[another, name].map((text) => ({
        action: "open",
        text,
        document: true,
      })),
    ];
    const events = [];
    const client = new DeepSeek(
      "test",
      {
        arm() {},
        status() {},
        act: async (batch) => {
          events.push(batch);
          return "preview";
        },
        done: (value) => events.push(value),
      },
      async (url, options) => {
        assert.equal(url, "https://api.deepseek.com/chat/completions");
        const body = JSON.parse(options.body);
        assert.equal(body.messages[1].content, "request");
        assert.equal(body.model, "deepseek-flash");
        assert.equal(body.stream, true);
        assert.equal(body.response_format.type, "json_object");
        assert(!options.body.includes(name));
        return response({ steps });
      },
    );
    await client.ask("request");
    assert.deepEqual(events[0], steps);
    assert.match(events[1], /preview.*Response headers/s);
    client.close();
    assert.equal(client.key, null);
  },
);
test("invalid later steps block the entire batch, including paths and coordinates", async () => {
  for (const step of [
    { action: "open", text: "/tmp" },
    { action: "open_url", text: "file:///tmp/private" },
    { action: "open", text: name, document: true },
    { action: "open", text: another, path: "a" },
    { action: "open", text: randomUUID() },
    { action: "click", x: 500, y: 500 },
    { action: "click" },
    { action: "record", seconds: 3 },
    { action: "create_text", text: "" },
    { action: "constructor" },
  ]) {
    await assert.rejects(ask([{ action: "open", text: name }, step]));
  }
  await assert.rejects(
    query(
      "test",
      "x",
      new AbortController().signal,
      async () => new Response("secret", { status: 401 }),
    ),
    { message: "DeepSeek HTTP 401" },
  );
});
test("interrupted responses never execute", async () => {
  const client = new DeepSeek(
    "test",
    { arm() {}, status() {}, cancel() {}, act: assert.fail, done: assert.fail },
    async () => response({ steps: [{ action: "open", text: name }] }),
  );
  const pending = client.ask("request");
  client.interrupt();
  await assert.rejects(pending, { name: "AbortError" });
});
test("named controls can be composed with keyboard and scroll steps", async () => {
  const steps = [
    { action: "click", text: randomUUID() },
    { action: "type", text: "hello" },
    { action: "press", text: "tab" },
    { action: "scroll", dy: 100 },
  ];
  assert.deepEqual((await ask(steps)).steps, steps);
});
test("DeepSeek configuration disables auto listening and label sharing and encrypts saved keys", () => {
  const config = saveConfig(
    {},
    {
      provider: "deepseek",
      model: "deepseek-flash",
      preferences: "",
      key: "dummy-key",
      shareControls: true,
      autoListen: true,
    },
    {
      isEncryptionAvailable: () => true,
      encryptString: (value) => Buffer.from(value).reverse(),
    },
    {},
  );
  assert.equal(config.shareControls, false);
  assert.equal(config.autoListen, false);
  assert(!JSON.stringify(config).includes("dummy-key"));
});
test("incomplete declared targets trigger one fresh plan before any action", async () => {
  let requests = 0;
  const steps = [name, another].map((text) => ({ action: "open", text }));
  const result = await query(
    "test",
    "x",
    new AbortController().signal,
    async () => {
      requests++;
      return response({
        targets: [name, another],
        steps: requests === 1 ? steps.slice(0, 1) : steps,
      });
    },
  );
  assert.equal(requests, 2);
  assert.equal(result.metrics.requests, 2);
  assert.deepEqual(result.steps, steps);
  requests = 0;
  await assert.rejects(
    query("test", "x", new AbortController().signal, async () => {
      requests++;
      return response({ targets: [], steps });
    }),
    /launch target/,
  );
  assert.equal(requests, 2);
});

test("vision restricts the shared desktop tool to visual actions and sends a fresh image after the action", async () => {
  const { DeepSeekVision, model } = require("../app/deepseek");
  const { tool, instructions } = require("../app/vision-desktop");
  const properties = tool.parameters.properties.steps.items.properties;
  assert(!properties.action.enum.includes("open"));
  assert(!properties.action.enum.includes("create_text"));
  assert(!properties.document);
  assert.doesNotMatch(JSON.stringify(tool), /installed application/);
  assert.doesNotMatch(instructions, /Use open/);
  const requests = [],
    actions = [],
    results = [],
    errors = [];
  const frames = [
    "data:image/jpeg;base64,Zmlyc3Q=",
    "data:image/jpeg;base64,bmV4dA==",
  ];
  const steps = [{ action: "click", x: 218, y: 681 }];
  const client = new DeepSeekVision(
    "test",
    {
      model,
      preferences: "",
      arm() {},
      cancel() {},
      status() {},
      frame: async () => frames[requests.length],
      act: async (batch) => {
        actions.push(batch);
        return "Observed change";
      },
      done: (result) => results.push(result),
      error: (message) => errors.push(message),
    },
    async (url, init) => {
      const request = JSON.parse(init.body);
      requests.push({ url, request });
      const message =
        requests.length === 1
          ? {
              role: "assistant",
              tool_calls: [
                {
                  id: "test-call",
                  type: "function",
                  function: {
                    name: tool.name,
                    arguments: JSON.stringify({ steps }),
                  },
                },
              ],
            }
          : { role: "assistant", content: "Verified" };
      return Response.json({ choices: [{ message }] });
    },
  );
  await client.ask("task");
  assert.deepEqual(errors, []);
  assert.deepEqual(results, ["Verified"]);
  assert.deepEqual(actions, [steps]);
  assert.equal(requests.length, 2);
  for (const [i, { url, request }] of requests.entries()) {
    assert.equal(url, "https://api.deepseek.com/chat/completions");
    assert.equal(request.model, "deepseek-flash");
    assert.equal(request.thinking.type, "disabled");
    assert.equal(request.messages[0].content.trim(), instructions.trim());
    assert.deepEqual(request.tools[0].function.parameters, tool.parameters);
    assert.equal(tool.parameters.properties.steps.maxItems, 8);
    assert.deepEqual(
      request.messages.flatMap((m) =>
        Array.isArray(m.content)
          ? m.content
              .filter((c) => c.type === "image_url")
              .map((c) => c.image_url.url)
          : [],
      ),
      [frames[i]],
    );
  }
  assert.equal(requests[1].request.messages.at(-2).content, "Observed change");
  client.close();
});

test("vision corrects a rejected batch once, with no catalog or partial dispatch", async () => {
  const { DeepSeekVision } = require("../app/deepseek");
  for (const bad of [
    { action: "open", text: name },
    { action: "open", text: randomUUID() },
    { action: "create_text", text: "sample" },
    { action: "open_url", text: "https://scholar.google.com/" },
    { action: "click", text: "Target" },
    { action: "press", text: "cmd+" },
    { action: "type" },
  ]) {
    const calls = [],
      actions = [];
    const client = new DeepSeekVision(
      "test",
      {
        arm() {},
        status() {},
        preferences: "",
        frame: async () => "image",
        act: async (batch) => {
          actions.push(batch);
        },
        done() {},
        error: assert.fail,
      },
      async (_, init) => {
        const body = JSON.parse(init.body);
        calls.push(body);
        const steps =
          calls.length === 1
            ? [{ action: "type", text: "do not run" }, bad]
            : [{ action: "press", text: "Cmd+Space" }];
        const message =
          calls.length < 3
            ? {
                role: "assistant",
                tool_calls: [
                  {
                    id: "call-" + calls.length,
                    type: "function",
                    function: {
                      name: "desktop",
                      arguments: JSON.stringify({ steps }),
                    },
                  },
                ],
              }
            : { role: "assistant", content: "done" };
        return Response.json({ choices: [{ message }] });
      },
    );
    await client.ask("open " + name);
    assert.equal(calls.length, 3);
    assert.match(calls[1].messages.at(-2).content, /No steps in this call ran/);
    assert.deepEqual(actions, [[{ action: "press", text: "meta+space" }]]);
    client.close();
  }
});
test("vision stops after a second bad proposal or the first execution error", async () => {
  const { DeepSeekVision } = require("../app/deepseek");
  for (const valid of [false, true]) {
    let requests = 0,
      actions = 0;
    const errors = [];
    const client = new DeepSeekVision(
      "test",
      {
        arm() {},
        status() {},
        preferences: "",
        frame: async () => "image",
        act: async () => {
          actions++;
          throw Error("execution failed");
        },
        done: assert.fail,
        error: (message) => errors.push(message),
      },
      async () => {
        const steps = [{ action: "type", text: valid ? "test" : "" }];
        const message = {
          role: "assistant",
          tool_calls: [
            {
              id: "call-" + ++requests,
              type: "function",
              function: {
                name: "desktop",
                arguments: JSON.stringify({ steps }),
              },
            },
          ],
        };
        return Response.json({ choices: [{ message }] });
      },
    );
    await client.ask("task");
    assert.equal(requests, valid ? 1 : 2);
    assert.equal(actions, valid ? 1 : 0);
    assert.deepEqual(errors, [valid ? "execution failed" : "Invalid text"]);
  }
});

test("Autonomous DeepSeek can continue past 20 rounds with a new image on every turn", async () => {
  const { DeepSeekVision } = require("../app/deepseek");
  let frames = 0,
    actions = 0;
  const done = [],
    errors = [];
  const client = new DeepSeekVision(
    "test",
    {
      autonomous: () => true,
      arm() {},
      status() {},
      preferences: "",
      frame: async () => "data:image/jpeg;base64," + ++frames,
      act() {
        actions++;
        return "Executed";
      },
      done: (t) => done.push(t),
      error: (t) => errors.push(t),
    },
    async (_, options) => {
      const payload = JSON.parse(options.body);
      assert.equal(
        payload.messages.at(-1).content.at(-1).image_url.url,
        "data:image/jpeg;base64," + frames,
      );
      const message =
        frames > 21
          ? { role: "assistant", content: "done" }
          : {
              role: "assistant",
              tool_calls: [
                {
                  type: "function",
                  id: "id" + frames,
                  function: {
                    name: "desktop",
                    arguments: JSON.stringify({ steps: [{ action: "wait" }] }),
                  },
                },
              ],
            };
      return Response.json({ choices: [{ message }] });
    },
  );
  await client.ask("continue");
  assert.deepEqual(errors, []);
  assert.deepEqual(done, ["done"]);
  assert.equal(actions, 21);
  assert.equal(frames, 22);
});

test("DeepSeek website requests use the default browser without an application launch target", async () => {
  const requests = [],
    actions = [],
    replies = [];
  const steps = [{ action: "open_url", text: "https://scholar.google.com/" }];
  const client = new DeepSeek(
    "synthetic-test-key",
    {
      arm() {},
      status() {},
      cancel() {},
      act: async (batch) => {
        actions.push(batch);
        return "Requested website open in the default browser";
      },
      done: (message) => replies.push(message),
      error: assert.fail,
    },
    async (_, init) => {
      requests.push(JSON.parse(init.body));
      return response({ steps, targets: [] });
    },
  );
  await client.ask("打开谷歌学术");
  assert.deepEqual(actions, [steps]);
  assert.equal(requests.length, 1);
  assert.match(requests[0].messages[0].content, /default browser/);
  assert.match(replies[0], /Requested website open/);
});
