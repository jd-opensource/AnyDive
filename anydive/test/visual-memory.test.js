const test = require("node:test");
const assert = require("node:assert/strict");
const { setImmediate: tick } = require("node:timers/promises");
const { DeepSeekTransport } = require("../app/deepseek");
const { Transport } = require("../app/pilot/transport");
const { Conversation } = require("../app/pilot/conversation");
const { Pilot } = require("../app/pilot/session");
const { VisualMemory, visualWindow } = require("../app/pilot/visual-memory");
const { pilotSampler } = require("../app/pilot/capture");
const { presets, resolveVision } = require("../app/pilot/routes");
const { size } = require("../app/pilot/memory");

const gray = (n) => new Uint8Array(5760).fill(12 * n);
const pair = (v) => ({
  recent: "large-" + v[0] / 12,
  older: "small-" + v[0] / 12,
});
function extractImages(parts) {
  return parts
    .filter((p) => p.image_url)
    .map((p) => p.image_url.url ?? p.image_url);
}

test("full display is decoded once and both historical sizes keep aspect ratio", () => {
  const seen = [];
  let decoded = 0;
  const image = {
    getSize: () => ({ width: 1600, height: 1000 }),
    resize(opts) {
      seen.push(opts);
      return this;
    },
    toBitmap: () => Buffer.alloc(96 * 60 * 4),
    isEmpty: () => false,
    toJPEG(q) {
      seen.push(q);
      return Buffer.from([q]);
    },
  };
  const env = pilotSampler({
    createFromDataURL: () => {
      decoded++;
      return image;
    },
  });
  const view = env.sample("test");
  assert.equal(view.length, 5760);
  const { recent, older } = env.compactFrame(view);
  assert.notEqual(recent, older);
  assert.equal(decoded, 1);
  assert.deepEqual(seen.slice(1), [
    { width: 1120, quality: "good" },
    80,
    { width: 560, quality: "good" },
    55,
  ]);
  assert.equal(env.compactFrame(view), undefined);
});

test("three recent and seven older distinct past screens, oldest first, no current duplicate or cross-display leak", async () => {
  const v = new VisualMemory({ compactFrame: pair });
  let parts;
  for (let i = 1; i <= 12; i++) {
    parts = v.observe(i, "full-" + i, gray(i), "A");
    await tick();
  }
  assert.deepEqual(extractImages(parts), [
    "small-2",
    "small-3",
    "small-4",
    "small-5",
    "small-6",
    "small-7",
    "small-8",
    "large-9",
    "large-10",
    "large-11",
  ]);
  assert(
    parts.filter((p) => p.text).every((p) => JSON.parse(p.text).referenceOnly),
  );
  assert.equal(v.frames.length, 11);
  const same = gray(12);
  same[1] = 0;
  assert.deepEqual(v.observe(13, "same", same, "A"), parts);
  const back = extractImages(v.observe(14, "revisit", gray(8), "A"));
  assert(!back.includes("large-8") && !back.includes("small-8"));
  assert.equal(back.at(-1), "large-12");
  v.facts.push({ frame: 1, text: "old" });
  assert.deepEqual(v.observe(15, "fresh", gray(5), "B"), []);
  assert.deepEqual(v.facts, []);
  v.reset();
  await tick();
  assert.equal(v.frames.length, 0);
});

const fixture = "synthetic headline about the morning train";
const output = JSON.stringify([
  { frame: 1, text: fixture },
  { frame: 1, text: fixture },
  { frame: 1, text: "hotkey cmd+tab" },
  { frame: 12, text: "unknown source" },
  { frame: 2, text: "api_key: fake-secret" },
]);
function message(api, content, step, commands = "hotkey cmd+tab") {
  const tool = step && {
    name: "desktop",
    arguments: JSON.stringify({ commands }),
  };
  const usage = { total_tokens: 39 };
  return Response.json(
    api
      ? {
          status: "completed",
          output: [
            tool
              ? { ...tool, type: "function_call", call_id: "t" + step }
              : {
                  type: "message",
                  content: [{ type: "output_text", text: content }],
                },
          ],
          usage,
        }
      : {
          choices: [
            {
              message: {
                role: "assistant",
                ...(tool
                  ? {
                      tool_calls: [
                        { id: "t" + step, type: "function", function: tool },
                      ],
                    }
                  : { content }),
              },
              finish_reason: tool ? "tool_calls" : "stop",
            },
          ],
          usage,
        },
  );
}
async function run(host, model, opts = {}) {
  const api = host === "responses";
  const route =
    !api &&
    resolveVision({
      host,
      model,
      base: host === "compatible" ? "https://mock.invalid/v1" : undefined,
    });
  const dialogue = new Conversation({
    settings: { summarize: opts.enabled !== false },
  });
  for (const [question, answer] of opts.history ?? [])
    dialogue.finish(dialogue.start(), question, answer, "answered");
  const foreground = [],
    background = [],
    summaries = [],
    states = [],
    failures = [],
    audit = [],
    inputs = [];
  let n = 0,
    pilot;
  const done = Promise.withResolvers();
  const request = async (url, options) => {
    if (String(url).endsWith("/api/show"))
      return Response.json({ capabilities: ["vision", "tools"] });
    const body = JSON.parse(options.body);
    if (!body.tools) {
      const input = api ? body.input : body.messages[1].content;
      if (!Array.isArray(input)) {
        const data = JSON.parse(input);
        if (data.batches) {
          summaries.push(body);
          return message(
            api,
            JSON.stringify({
              first: data.first,
              through: data.through,
              summary: "earlier navigation, unverified",
            }),
          );
        }
        if (!data.earlier) return message(api, "[]");
        summaries.push(body);
        return message(api, '[{"id":1,"text":"小林"}]');
      }
      background.push({ body, signal: options.signal });
      if (opts.blocked) return opts.blocked.promise;
      return message(api, output);
    }
    foreground.push(body);
    const index = foreground.length;
    await tick();
    if (opts.commands)
      return message(
        api,
        "ok",
        index <= opts.commands.length ? index : 0,
        opts.commands[index - 1],
      );
    if (opts.requests)
      return message(
        api,
        "ok",
        [1, 3, 5].includes(index) ? index : 0,
        "press tab",
      );
    if (opts.reject && index === 2)
      return Response.json({ error: {} }, { status: 413 });
    if (index === 2 && opts.enabled !== false) await done.promise;
    if (index === 3 && opts.blocked) {
      assert.equal(background[0].signal.aborted, false);
      pilot.candidate(0.9);
      assert.equal(background[0].signal.aborted, true);
      opts.blocked.resolve(message(api, output));
      await tick();
    }
    return message(
      api,
      "ok",
      index < (opts.steps ?? 3) ? index : 0,
      opts.command,
    );
  };
  const wire = api
    ? new Transport("fixture", {
        request,
        Socket: class {
          constructor() {
            throw Error("No real connection");
          }
        },
      })
    : new DeepSeekTransport("fixture", request, false, null, route);
  if (api) {
    wire.http = true;
    wire.warm = () => {};
    wire.connect = async () => {
      throw Error("test HTTP only");
    };
  }
  pilot = new Pilot(
    {
      model,
      ...(opts.requests && {
        askUser: () => assert.fail("unexpected clarification"),
      }),
      preferences: "",
      translate: (s) => s,
      arm() {},
      status() {},
      done() {},
      fail: (s) => failures.push(s),
    },
    {
      platform: "darwin",
      visualSession: true,
      wire,
      dialogue,
      prepare() {},
      preview: () => false,
      disarm() {},
      audit: () =>
        Object.assign((e) => audit.push(e), {
          checkpoint: (c) => audit.push(c),
          memory: (k, v) => {
            states.push({ k, ...v });
            if (
              k === "visual" &&
              v.status === (opts.blocked ? "running" : "success")
            )
              done.resolve();
          },
        }),
      capture: {
        select() {},
        stop() {},
        fence() {},
        async frame() {
          return {
            images: ["full-" + ++n, ...(n === opts.crop ? ["detail"] : [])],
            meta: { time: n },
            metrics: {},
          };
        },
      },
      sample: () => gray(n),
      compactFrame: pair,
      controls: () => ({ driver: {}, taken: () => false }),
      execute: (steps, c, s, r) => {
        inputs.push(steps.map((step) => step.text));
        r.completed = steps.length;
      },
    },
  );
  if (opts.voice) pilot.listen();
  const timeout = setTimeout(
    () => done.reject(Error("No background request")),
    3000,
  );
  try {
    for (const text of opts.requests ?? ["Summarize the news in my notes"]) {
      if (opts.voice) pilot.env.voiceMetrics = { start: performance.now() };
      await pilot.ask(text);
    }
    assert.deepEqual(failures, []);
    if (opts.clock) {
      clearTimeout(timeout);
      opts.clock.tick(600);
      await tick();
      opts.clock.tick(2500);
      await tick();
    }
    const result = {
      foreground,
      summaries,
      background,
      states,
      inputs,
      audit,
      turns: dialogue.turns,
    };
    result.images = foreground.map((b) =>
      extractImages((b.input ?? b.messages).at(-1).content),
    );
    return result;
  } finally {
    clearTimeout(timeout);
    pilot.close();
    dialogue.clear();
  }
}

function variantsOfPilot() {
  const variants = [["responses", "gpt-4.1"]];
  for (const [host, p] of Object.entries(presets)) {
    const models = p.models.length
      ? p.models
      : host === "compatible"
        ? ["thinkingmachines/Inkling-2-Small", "fixture-vision"]
        : ["local:1b"];
    for (const model of models) variants.push([host, model]);
  }
  return variants;
}
function checkpoint(body) {
  const msg = (body.input ?? body.messages).find(
    (m) => m.role === "user" && typeof m.content === "string",
  );
  return JSON.parse(msg.content);
}
test("every Mac Pilot route sends the rolling 30 turns on text and voice requests, including follow-up frames", async () => {
  const history = Array.from({ length: 30 }, (_, i) =>
    i ? ["日程 " + i, "空闲 " + i] : ["打开微信，找到小林", "已打开聊天窗口"],
  );
  const requests = ["告诉他我晚到十分钟", "他叫什么名字"];
  for (const voice of [false, true])
    await Promise.all(
      variantsOfPilot().map(async ([host, model]) => {
        const r = await run(host, model, { voice, requests, history });
        assert.equal(r.foreground.length, 4, host + " " + model);
        for (const [index, body] of r.foreground.entries()) {
          const info = checkpoint(body);
          const offset = Math.floor(index / 2);
          const turns = info.conversation.previousTurns;
          assert.equal(info.request, requests[offset]);
          assert.deepEqual(
            turns.map((t) => t.id),
            history.map((_, i) => i + 1 + offset),
          );
          assert.deepEqual(
            turns.slice(0, 30 - offset).map((t) => [t.request, t.answer]),
            history.slice(offset),
          );
          if (offset) {
            assert.equal(turns.at(-1).request, requests[0]);
            assert.deepEqual(
              info.conversation.earlierExcerpts.map((t) => t.id),
              [1],
            );
          }
        }
      }),
    );
});
test("all Mac Pilot routes summarize only evicted turns on the selected model in a separate request", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const history = Array.from({ length: 30 }, (_, i) => [
    "联系人 " + i,
    i ? "空闲" : "小林",
  ]);
  for (const [host, model] of variantsOfPilot()) {
    const r = await run(host, model, {
      history,
      voice: true,
      steps: 1,
      clock: t.mock.timers,
    });
    assert.equal(r.foreground.length, 1);
    assert.equal(r.summaries.length, 1, host + " " + model);
    const [body] = r.summaries;
    assert.equal(body.model, model);
    assert.equal(body.tools, undefined);
    assert.equal(body.previous_response_id, undefined);
    const data = JSON.parse(body.input ?? body.messages[1].content);
    assert.deepEqual(
      data.turns.map((t) => [t.id, t.request, t.answer]),
      [[1, ...history[0]]],
    );
    assert(r.states.some((x) => x.k === "summary" && x.status === "success"));
  }
});
test("all Mac Pilot routes let the model investigate polite follow-ups or give a direct answer in one pass", async () => {
  const requests = [
    "应该是fakereview.net上的",
    "你实际去看一下这个paper看看是什么情况",
    "你去找一下这个paperok吗",
    "为什么你不能点开",
  ];
  for (const voice of [false, true])
    await Promise.all(
      variantsOfPilot().map(async ([host, model]) => {
        const r = await run(host, model, { voice, requests, enabled: false });
        assert.equal(r.foreground.length, 7, host + " " + model);
        assert.equal(r.inputs.length, 3);
        assert.equal(r.background.length, 0);
        assert.deepEqual(
          r.turns.map((t) => t.status),
          requests.map(() => "answered"),
        );
        for (const [i, b] of r.foreground.entries()) {
          assert(
            b.tools.some((t) => (t.name ?? t.function?.name) === "desktop"),
          );
          assert.notEqual(b.tool_choice, "none");
          const info = checkpoint(b);
          assert.equal(info.request, requests[Math.floor(i / 2)]);
          assert(!("pausedGoal" in info));
          assert(!("followUpPolicy" in info));
        }
      }),
    );
});
test("Mac Pilot accepts a foreground completion after Return on every route, without a separate result check", async () => {
  for (const voice of [false, true])
    await Promise.all(
      variantsOfPilot().map(async ([host, model]) => {
        const r = await run(host, model, {
          command: "press return",
          steps: 2,
          voice,
        });
        assert.equal(r.inputs.length, 1);
        assert.equal(r.foreground.length, 2);
        assert.equal(r.turns.at(-1).answer, "ok");
        assert.equal(r.background.length, 1);
        const { body } = r.background[0];
        assert.match(
          body.instructions ?? body.messages[0].content,
          /Extract NEW facts/,
        );
        assert.equal(body.model, model);
        assert.equal(body.tools, undefined);
        assert.equal(body.previous_response_id, undefined);
        assert(!body.stream);
      }),
    );
});
test("all Mac Pilot routes use the selected model, no tools, no continuation for visual memory, for voice and text", async () => {
  const variants = variantsOfPilot();
  for (const voice of [false, true])
    await Promise.all(
      variants.map(async ([host, model]) => {
        const r = await run(host, model, { voice });
        for (const request of r.foreground) {
          const instructions =
            request.instructions ?? request.messages[0].content;
          assert.match(
            instructions,
            /scroll DY\[,DX\] uses signed pixel distances/,
          );
          assert.match(instructions, /300-600 pixels at a time/);
          assert.match(
            instructions,
            /scroll -450 to go down or scroll 450 to go up/,
          );
          assert.doesNotMatch(instructions, /Never output pixels/);
        }
        assert.equal(r.background.length, 1);
        const { body } = r.background[0];
        assert.equal(body.model, model);
        assert.equal(body.tools, undefined);
        assert.equal(body.previous_response_id, undefined);
        assert(!body.stream);
        if (host === "responses") assert.equal(body.store, false);
        assert.deepEqual(
          extractImages((body.input ?? body.messages).at(-1).content),
          ["full-1", "full-2"],
        );
        assert.deepEqual(r.images, [
          ["full-1"],
          ["large-1", "full-2"],
          ["large-1", "large-2", "full-3"],
        ]);
        assert(!JSON.stringify(r.foreground[1]).includes(fixture));
        const last = JSON.stringify(r.foreground[2]);
        assert(last.includes(fixture));
        assert.doesNotMatch(last, /unknown source|fake-secret/);
        assert(
          r.states.some(
            (x) =>
              x.k === "visual" &&
              x.status === "success" &&
              x.count === 1 &&
              x.tokens === 39,
          ),
        );
        assert.doesNotMatch(
          JSON.stringify([r.turns, r.audit]),
          /synthetic headline|full-1|large-1|small-1/,
        );
      }),
    );
});
const ink = ["compatible", "thinkingmachines/Inkling-2-Small"];
test("facts survive original frame eviction and current detail always follows the full screen", async () => {
  const r = await run(...ink, { steps: 12, crop: 12 });
  assert.deepEqual(r.images[11], [
    "small-2",
    "small-3",
    "small-4",
    "small-5",
    "small-6",
    "small-7",
    "small-8",
    "large-9",
    "large-10",
    "large-11",
    "full-12",
    "detail",
  ]);
  assert(JSON.stringify(r.foreground.at(-1)).includes(fixture));
});
test("a hanging memory provider cannot block control or speech, and late facts are discarded", async () => {
  const r = await run(...ink, {
    blocked: Promise.withResolvers(),
    voice: true,
    steps: 4,
  });
  assert.equal(r.inputs.length, 3);
  assert(r.states.some((x) => x.k === "visual" && x.status === "preempted"));
  assert(!JSON.stringify(r.foreground).includes(fixture));
});
test("disabling smart memory stops all extra calls, and multi-image rejection retries without replay", async () => {
  for (const [host, model] of [ink, ["responses", "gpt-4.1"]]) {
    const history = Array.from({ length: 30 }, (_, i) => [
      "第" + i + "轮",
      "长文".repeat(400),
    ]);
    const r = await run(host, model, { enabled: false, reject: true, history });
    const full = checkpoint(r.foreground[0]).conversation;
    const reduced = checkpoint(r.foreground[2]).conversation;
    assert.equal(full.previousTurns[0].answer, history[0][1]);
    assert.deepEqual(
      reduced.previousTurns.map((t) => t.id),
      full.previousTurns.map((t) => t.id),
    );
    assert(size(reduced) <= 16000);
    assert.equal(r.background.length, 0);
    assert.deepEqual(r.images, [["full-1"], ["large-1", "full-2"], ["full-3"]]);
    assert.equal(r.inputs.length, 1);
  }
});
test("256K is a local context target independent of cumulative task spend", () => {
  const dialogue = new Conversation();
  for (let i = 0; i < 30; i++)
    dialogue.finish(
      dialogue.start(),
      "search " + i,
      "新闻".repeat(800),
      "answered",
    );
  const v = new VisualMemory({ goal: "search" });
  const room = v.dialogueBudget({ instructions: "use only the screen" });
  assert.equal(visualWindow, 256000);
  const result = dialogue.context("search", undefined, room);
  assert(size(result) > 16000);
  assert(size(result) <= room);
  assert.equal(result.previousTurns.length, 30);
  assert(room < visualWindow);
  dialogue.clear();
});

test("Inkling checkpoints retain workspace versions and actual dispatched actions without replay or audit text", async () => {
  const r = await run(...ink, {
    enabled: false,
    commands: [
      'remember ["title","body1"]',
      'remember ["title","body2"]',
      "recall W1",
      "press tab",
      "recall 4",
    ],
  });
  assert.equal(r.inputs.length, 1);
  assert.equal(r.foreground.length, 6);
  const h = checkpoint(r.foreground.at(-1)).trajectory;
  assert.equal(h.recent.length, 1);
  assert.equal(h.recent[0].frame, 4);
  assert.equal(h.recent[0].nextFrame, 5);
  assert.deepEqual(h.recent[0].actions, ["press"]);
  assert.equal(h.recalledMaterial.text, "body1");
  assert.equal(h.recalledMaterial.status, "superseded");
  assert(r.images.at(-1).includes("full-4"));
  assert.doesNotMatch(JSON.stringify(r.audit), /body1|body2/);
});

test("Inkling compacts complete older batches in the foreground loop with a separate tool-free request", async () => {
  const batch = Array(12).fill("press tab").join("\n");
  const r = await run(...ink, {
    commands: [batch, batch, batch, batch, "observe"],
  });
  const h = checkpoint(r.foreground.at(-1)).trajectory;
  assert.equal(r.summaries.length, 1);
  assert.equal(r.summaries[0].tools, undefined);
  assert.equal(r.summaries[0].model, ink[1]);
  assert.equal(h.summaries[0].first, 1);
  assert.equal(h.summaries[0].through, 12);
  assert.equal(h.recent[0].firstAction, 13);
  assert.equal(h.recent.length, 3);
  assert.equal(h.version, 1);
});
