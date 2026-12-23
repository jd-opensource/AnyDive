const { test } = require("node:test");
const assert = require("node:assert/strict");
const { DeepSeekVision, DeepSeekTransport } = require("../app/deepseek");
const { OpenAIResponses } = require("../app/vercel");
const { Transport } = require("../app/pilot/transport");
const { Conversation } = require("../app/pilot/conversation");
const { presets, resolveVision } = require("../app/pilot/routes");

const selection = [{ id: 1, field: "request", kind: "app", quote: "日历" }];
async function simulate(host, model, mic) {
  const api = host === "responses";
  const route = api
    ? undefined
    : resolveVision({
        host,
        model,
        base: host === "compatible" ? "https://mock.invalid/v1" : undefined,
      });
  const dialogue = new Conversation();
  const memory = [],
    control = [],
    fail = [],
    log = [];
  const completed = Promise.withResolvers();
  const request = async (url, opts) => {
    if (String(url).endsWith("/api/show"))
      return Response.json({ capabilities: ["vision", "tools"] });
    const data = JSON.parse(opts.body);
    const usage = { total_tokens: 73 };
    if (data.tools) {
      control.push({
        model: data.model,
        checkpoint: JSON.parse(
          (api ? data.input[0] : data.messages[1]).content,
        ),
      });
      return Response.json(
        api
          ? {
              status: "completed",
              id: "r" + control.length,
              output: [
                {
                  type: "message",
                  content: [{ type: "output_text", text: "ok" }],
                },
              ],
              usage,
            }
          : {
              choices: [{ message: { role: "assistant", content: "ok" } }],
              usage,
            },
      );
    }
    memory.push(data);
    const parts = ["[", JSON.stringify(selection[0]), "]"].map((text) => ({
      type: api ? "output_text" : "text",
      text,
    }));
    return Response.json(
      api
        ? {
            status: "completed",
            output: [
              { type: "reasoning" },
              { type: "message", content: parts },
            ],
            usage,
          }
        : {
            choices: [{ message: { role: "assistant", content: parts } }],
            usage,
          },
    );
  };
  const wire = api
    ? new Transport("fixture", {
        request,
        Socket: class {
          constructor() {
            throw Error("Unexpected socket");
          }
        },
      })
    : new DeepSeekTransport("fixture", request, false, null, route);
  const client = new (api ? OpenAIResponses : DeepSeekVision)(
    "fixture",
    {
      model,
      preferences: "",
      pilotRoute: route,
      translate: (s) => s,
      arm() {},
      status() {},
      done() {},
      fail: (s) => fail.push(s),
      cancel() {},
      pilotEnv: {
        platform: "darwin",
        visualSession: true,
        wire,
        dialogue,
        prepare() {},
        disarm() {},
        preview: () => false,
        audit: () =>
          Object.assign(() => {}, {
            memory: (kind, stats) => {
              log.push({ kind, ...stats });
              if (
                kind === "references" &&
                !["queued", "running"].includes(stats.status)
              )
                completed.resolve(stats);
            },
          }),
        sample: () => new Uint8Array(5760),
        capture: {
          select() {},
          stop() {},
          fence() {},
          frame: async () => ({
            images: ["mock"],
            meta: { time: 0 },
            metrics: {},
          }),
        },
      },
    },
    request,
  );
  try {
    if (mic) client.pilot.listen();
    wire.http = true;
    await client.ask("打开日历");
    assert.deepEqual(fail, []);
    assert.equal(control.length, 1);
    assert.equal(memory.length, 0);
    assert.equal(log.at(-1)?.status, "queued");
    const result = await completed.promise;
    assert.equal(result.status, "success", host + " " + model);
    assert.equal(result.tokens, 73);
    assert.equal(result.count, 1);
    assert.equal(memory.length, 1);
    const body = memory[0];
    assert.equal(body.model, model);
    assert.equal(body.model, control[0].model);
    assert(!body.stream && !body.tools && !body.previous_response_id);
    assert.doesNotMatch(
      JSON.stringify(body),
      /input_image|image_url|desktop\.commands/,
    );
    assert.equal(
      api ? body.instructions : body.messages[0].content,
      require("../app/pilot/references").instructions,
    );
    assert.equal(
      JSON.parse(api ? body.input : body.messages[1].content).turns[0].request,
      "打开日历",
    );
    wire.http = true;
    await client.ask("找明天的会议");
    assert.deepEqual(fail, []);
    const context = control[1].checkpoint.conversation;
    assert.equal(context.previousTurns[0].request, "打开日历");
    assert.deepEqual(context.workingContext.references, selection);
    assert.deepEqual(
      log.filter((e) => e.kind === "context").map((e) => e.references),
      [0, 1],
    );
  } finally {
    client.close();
    dialogue.clear();
  }
}

test("all Pilot routes use the selected model and the same text-only protocol for voice and typed turns", async () => {
  // Run in parallel with a real quiet period. The timer also keeps this test
  // alive if the only remaining tasks are unreferenced background jobs.
  const watchdog = setTimeout(() => {}, 10000);
  try {
    const jobs = [];
    for (const mic of [false, true]) {
      for (const [host, preset] of Object.entries(presets)) {
        const models = preset.models.length
          ? preset.models
          : host === "compatible"
            ? ["thinkingmachines/Inkling-2-Small", "fixture-vision"]
            : ["local:1b"];
        for (const model of models) jobs.push(simulate(host, model, mic));
      }
      jobs.push(simulate("responses", "gpt-4.1", mic));
    }
    await Promise.all(jobs);
  } finally {
    clearTimeout(watchdog);
  }
});

test("tool or refusal content cannot become a memory update on either API", async () => {
  const request = async () =>
    Response.json({
      choices: [
        {
          message: { content: "[]", tool_calls: [{ type: "function" }] },
          finish_reason: "tool_calls",
        },
      ],
      status: "completed",
      output: [
        {
          type: "message",
          content: [{ type: "output_text", text: "[]" }, { type: "refusal" }],
        },
      ],
    });
  for (const wire of [
    new DeepSeekTransport("fixture", request),
    new Transport("fixture", { request }),
  ]) {
    wire.previous = "original";
    await assert.rejects(
      wire.summarize("fixture", "memory", "{}", new AbortController().signal),
    );
    assert.equal(wire.previous, "original");
  }
});
