const test = require("node:test");
const assert = require("node:assert/strict");
const { setTimeout: delay } = require("node:timers/promises");
const { Pilot } = require("../app/pilot/session");
const { parse } = require("../app/pilot/dsl");
const { Capture } = require("../app/pilot/capture");
const { VisualSession, settle } = require("../app/pilot/visual-session");
const {
  recovery,
  retryAfter,
  watch,
  counts,
} = require("../app/pilot/recovery");
const { ControlHistory } = require("../app/control-history");
const { ChatTransport } = require("../app/windows/chat");
const { Transport } = require("../app/pilot/transport");
const gray = (n = 0) => new Uint8Array(5760).fill(n);
function batch(id, input) {
  return {
    status: "completed",
    id: "r" + id,
    output: [
      {
        type: "custom_tool_call",
        name: "desktop",
        call_id: "c" + id,
        status: "completed",
        input,
      },
    ],
  };
}
function setup(...commands) {
  const dialogue =
    commands[0] instanceof require("../app/pilot/conversation").Conversation
      ? commands.shift()
      : undefined;
  let n = 0,
    point = { x: 10, y: 20 };
  const requests = [],
    events = [],
    actions = [],
    errors = [],
    messages = [],
    saved = [];
  const audit = Object.assign((e) => events.push(e), {
    checkpoint: (s) => saved.push(structuredClone(s)),
  });
  const wire = {
    close() {},
    async send(base, delta, cp, signal, times, status, stream) {
      const frames = cp();
      requests.push({
        base,
        delta,
        info: JSON.parse(frames[0].content),
        meta: JSON.parse(frames[1].content[0].text),
      });
      const command = commands.shift();
      if (typeof command === "function") return command(stream, signal);
      if (command instanceof Error) throw command;
      if (!command) throw Error("Unexpected request");
      return batch(requests.length, command);
    },
  };
  const pilot = new Pilot(
    {
      translate: (t) => t,
      model: "stub",
      preferences: "",
      arm() {},
      status() {},
      done: (t) => messages.push(t),
      fail: (t) => errors.push(t),
    },
    {
      visualSession: true,
      dialogue,
      wire,
      prepare() {},
      disarm() {},
      preview: () => false,
      sample: () => gray(),
      audit: () => audit,
      capture: {
        select() {},
        stop() {},
        fence() {},
        async frame() {
          return {
            images: ["mock-" + ++n],
            meta: { time: n },
            metrics: { encode: 1 },
          };
        },
      },
      controls: () => ({
        point: () => point,
        bounds: { x: 0, y: 0, width: 1000, height: 1000 },
        taken: () => false,
        driver: {
          move: (p) => {
            point = p;
          },
          click: (p) => actions.push(p),
          press: (key) => actions.push(key),
          scroll: (dy) => actions.push(dy),
          type: (t) => actions.push(t),
        },
        approve: () => assert.fail("no routine prompts"),
      }),
    },
  );
  return { pilot, requests, actions, errors, events, messages, saved };
}
test("macOS click hints reach both paths before click three and never block input", async () => {
  const t = setup(
    "click 128,967",
    "click 128,970",
    "click 128,970",
    'done "verified"',
  );
  await t.pilot.ask("Open browser");
  assert.deepEqual(t.errors, []);
  assert.equal(t.actions.length, 3);
  const f = t.requests[2].meta.visualFeedback;
  assert.equal(f.similarClicks, 2);
  assert.equal(f.screenChanged, false);
  assert.match(f.hint, /switch visual/);
  assert.equal(
    t.requests[2].delta[1].content[0].text,
    JSON.stringify(t.requests[2].meta),
  );
  assert.equal(
    t.events.find((e) => e.state === "executed").timing.dispatch,
    "sent",
  );
  assert.equal(
    t.events.find((e) => e.timing?.similarClicks === 2).timing.afterFrame,
    2,
  );
  assert.doesNotMatch(JSON.stringify(t.saved), /mock-|128,970/);
});
test("streamed move plus implicit click uses actual landing and preserves prefix", async () => {
  const t = setup(
    "click 128,967",
    async (stream) => {
      const cmd = "move 128,970 fast\nclick";
      stream.feed("c2", cmd + "\n");
      return batch(2, cmd);
    },
    'done "ok"',
  );
  await t.pilot.ask("open");
  assert.deepEqual(t.errors, []);
  assert.equal(t.actions.length, 2);
  assert.equal(t.requests[2].meta.visualFeedback.similarClicks, 2);
});
test("small changed content resets clicks, overlapping inspections get hints", () => {
  const v = new VisualSession("search");
  for (let n = 1; n <= 2; n++) {
    v.complete({ frame: n, completed: 1 }, parse("click 128,970"), gray());
    const f = v.feedback(n === 1 ? gray() : gray().fill(200, 12, 18));
    assert.equal(f.screenChanged, n === 2);
    assert.equal(f.similarClicks, undefined);
  }
  for (const cmd of ["inspect 650,940,180,55", "inspect 650,930,180,70"])
    v.complete({ frame: 4, completed: 1 }, parse(cmd), gray());
  assert.equal(v.feedback(gray()).overlappingCrops, 2);
  v.correct("switch");
  assert.equal(v.feedback(gray()), undefined);
});
test("superseded version cannot send old actions, repeat history or commit twice", async () => {
  const start = Promise.withResolvers(),
    old = Promise.withResolvers();
  const t = setup(() => {
    start.resolve();
    return old.promise;
  }, 'done "updated"');
  const original = t.pilot.ask("Safari");
  await start.promise;
  await t.pilot.ask("Chrome instead");
  old.resolve(batch(1, "press enter"));
  await original;
  assert.equal(t.requests[1].info.task.revision, 2);
  assert.equal(t.requests[1].info.request, "Chrome instead");
  assert.equal(
    t.requests[1].info.conversation.previousTurns[0].request,
    "Safari",
  );
  assert.equal(
    t.requests[1].info.conversation.previousTurns[0].status,
    "paused",
  );
  assert.deepEqual(t.actions, []);
  assert.deepEqual(t.messages, ["updated"]);
});
test("cancel during an in-flight batch saves only dispatched progress and no suffix", async () => {
  const t = setup("press tab\npress enter", 'done "ok"');
  const entered = Promise.withResolvers();
  t.pilot.env.execute = async (steps, ctx, signal, receipt) => {
    receipt.completed++;
    entered.resolve();
    await delay(500, null, { signal });
  };
  const before = t.pilot.ask("focus");
  await entered.promise;
  t.pilot.pause();
  await t.pilot.ask("now stop typing");
  await before;
  assert.deepEqual(t.requests[1].info.task.priorInputs[0].actions, ["press"]);
  assert.equal(t.requests[1].info.task.priorInputs[0].effect, "unknown");
  assert.equal(t.requests[1].info.history[0].remaining, 1);
  assert.deepEqual(t.messages, ["ok"]);
});
test("retry budgets and cancellation keep a new frame without duplicate submission", async () => {
  const error = Object.assign(Error("busy"), { status: 503 });
  const t = setup("press enter", error, 'done "ok"');
  await t.pilot.ask("submit");
  assert.deepEqual(t.actions, ["enter"]);
  assert.equal(t.requests[2].meta.time, 3);
  assert.equal(t.events.find((e) => e.state === "answer").timing.attempt, 2);
  assert.deepEqual(t.requests[2].delta, []);
  const u = setup(error, error, 'done "unreachable"');
  await u.pilot.ask("find");
  assert.equal(u.requests.length, 2);
  assert.equal(u.errors.length, 1);
  for (const e of [
    { status: 429, retryMs: 5000 },
    { status: 401 },
    { code: "ERR_TLS_CERT_ALTNAME_INVALID" },
  ])
    assert.equal(recovery(e, {}, {}), undefined);
  assert.equal(retryAfter("12"), 12000);
  assert.equal(
    recovery(
      error,
      { started: true, receipt: { completed: 1, remaining: 1 } },
      {},
    ),
    undefined,
  );
  assert.equal(recovery(error, {}, { aborted: true }), undefined);
});
test("no model replay if abort happens while waiting for another attempt", async () => {
  const t = setup(
    Object.assign(Error("busy"), { status: 429, retryMs: 500 }),
    "press enter",
  );
  const p = t.pilot.ask("go");
  await delay(20);
  t.pilot.pause();
  await p;
  assert.equal(t.requests.length, 1);
  assert.deepEqual(t.actions, []);
});
test("stream timeout re-arms on packets and never leaks timers after completion", async () => {
  const times = {},
    signal = new AbortController().signal,
    w = watch(signal, times, 500, 25);
  times.received();
  await delay(45);
  assert.equal(w.signal.reason.code, "PILOT_IDLE");
  w.close();
  const clean = watch(signal, times, 10, 10);
  clean.close();
  await delay(20);
  assert(!clean.signal.aborted);
});
test("recovery is scoped, encrypted, explicit and never stores screen or typed body", async (t) => {
  const fs = require("node:fs"),
    os = require("node:os"),
    path = require("node:path");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pilot-checkpoint-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "history");
  const storage = {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (s) => Buffer.from(s).reverse(),
    decryptStringAsync: async (b) => ({
      result: Buffer.from(b).reverse().toString(),
    }),
  };
  const h = new ControlHistory(file, storage);
  await h.ready;
  const row = h.start("find", "model"),
    v = new VisualSession("find");
  v.correct("search in Chrome");
  v.complete({ frame: 2, completed: 1 }, parse('type "secretxyz"'), gray());
  h.remember(row, { ...v.snapshot(), progress: 1, frame: 2 }, "a");
  await h.flush();
  assert(!fs.readFileSync(file).includes("Chrome"));
  const other = new ControlHistory(file, storage);
  await other.ready;
  assert.equal(other.recovery("b"), undefined);
  const saved = other.recovery("a");
  assert.doesNotMatch(JSON.stringify(saved), /secretxyz|mock-|image_url/);
  const f = setup('done "ok"');
  assert(f.pilot.restore(saved));
  assert.equal(f.requests.length, 0);
  await f.pilot.ask("resume");
  assert.match(f.requests[0].info.request, /Chrome/);
  assert.match(f.requests[0].info.task.restored, /Verify/);
  assert.deepEqual(f.actions, []);
  other.forget();
  assert.equal(other.recovery("a"), undefined);
  h.remember(
    row,
    new VisualSession("open https://private.example").snapshot(),
    "a",
  );
  assert(!row.recovery);
  h.clear();
  other.clear();
});
test("WS continuation requires matching tool, options, screen and task", async () => {
  const t = new Transport("test");
  const calls = [];
  t.connect = async () => {};
  t.exchange = async (body) => {
    calls.push(body);
    return batch(calls.length, "inspect");
  };
  for (const [i, revision] of [1, 1, 2, 2, 2].entries()) {
    const times = { taskId: "abc", revision, screen: i === 4 ? 2 : 1 };
    await t.send(
      { model: i < 3 ? "a" : "b" },
      i ? [{ call_id: "c" + i }] : [],
      () => ["full"],
      new AbortController().signal,
      times,
    );
  }
  assert.equal(calls[1].previous_response_id, "r1");
  for (const index of [0, 2, 3, 4])
    assert.deepEqual(calls[index].input, ["full"]);
  assert.equal(new Set(calls.map((c) => c.prompt_cache_key)).size, 1);
});
test("Chat usage distinguishes zero, absent, reasoning and cached counts", async () => {
  const wire = new ChatTransport("https://example.org/v1", "", async () =>
    Response.json({
      choices: [{ message: { content: "verified" } }],
      usage: {
        prompt_tokens: 300,
        completion_tokens: 100,
        prompt_cache_hit_tokens: 200,
        completion_tokens_details: { reasoning_tokens: 9 },
      },
    }),
  );
  const r = await wire.send(
    { model: "demo", instructions: "ok" },
    [],
    () => [],
    new AbortController().signal,
    {},
  );
  assert.equal(counts(r.usage).cachedTokens, 200);
  assert.equal(counts(r.usage).reasoningTokens, 9);
  assert.equal(r.usage.total_tokens, 400);
  assert.equal(
    counts({ input_tokens: 5, input_tokens_details: { cached_tokens: 0 } })
      .cachedTokens,
    0,
  );
  assert.equal(
    counts({ input_tokens: 5, input_tokens_details: { cached_tokens: 6 } })
      .cachedTokens,
    undefined,
  );
});
test("adaptive capture ends on stable changed frames and obeys cancellation", async () => {
  const cap = {
    fence() {},
    async frame() {
      return { images: [gray(90)], metrics: { encode: 4 } };
    },
  };
  const signal = new AbortController(),
    start = { images: [gray(90)], metrics: { encode: 3 } };
  const got = await settle(
    cap,
    start,
    gray(),
    (v) => v,
    performance.now() + 1000,
    signal.signal,
    () => true,
  );
  assert.equal(got.frame.metrics.probes, 1);
  assert.equal(got.frame.metrics.encode, 7);
  signal.abort();
  await assert.rejects(
    settle(
      cap,
      start,
      gray(),
      (v) => v,
      performance.now() + 900,
      signal.signal,
      () => true,
    ),
    /abort/i,
  );
  assert.equal(parse("observe 1500")[0].ms, 1500);
  assert.equal(parse("click 30,50\nobserve 1500")[1].observeBudget, 1500);
});
test(
  "native overview and detail share one timestamp and one read",
  { skip: process.platform !== "darwin" },
  async () => {
    let calls = 0;
    const display = {
      id: 1,
      bounds: { x: 0, y: 0, width: 1000, height: 1000 },
    };
    const cap = new Capture({
      screen: {
        getPrimaryDisplay: () => display,
        getAllDisplays: () => [display],
        getCursorScreenPoint: () => ({ x: 0, y: 0 }),
      },
      api: {
        start() {},
        time: () => 100,
        pair: {
          async: (id, fence, x, y, w, h, buf, size, cb) => {
            calls++;
            buf.writeDoubleLE(100);
            buf.writeDoubleLE(1, 8);
            buf.writeUInt32LE(2, 16);
            buf.write("abcd", 20);
            cb(null, 4);
          },
        },
      },
    });
    cap.select();
    const result = await cap.frame(
      { x: 1, y: 2, w: 300, h: 300 },
      new AbortController().signal,
    );
    assert.equal(calls, 1);
    assert.deepEqual(
      result.images.map((v) =>
        Buffer.from(v.split(",")[1], "base64").toString(),
      ),
      ["ab", "cd"],
    );
  },
);

test("Pilot reconnects without replay, accepts a fresh goal and retains earlier dialogue for questions", async () => {
  const { Conversation } = require("../app/pilot/conversation");
  let time = 1700000000000;
  const memory = new Conversation({ now: () => time });
  const entered = Promise.withResolvers();
  const a = setup(memory, "click 119,968", (_, signal) => {
    entered.resolve();
    return delay(2000, null, { signal });
  });
  const asking = a.pilot.ask("打开 Safari");
  await entered.promise;
  a.pilot.close();
  await asking;
  assert.equal(memory.paused.progress, 1);
  assert.equal(memory.turns.length, 1);
  assert.equal(memory.turns[0].status, "paused");
  time += 20 * 60 * 1000;
  const b = setup(memory, 'done "微信已打开"', 'done "Safari 未核实"');
  b.pilot.c.askUser = () => assert.fail();
  await b.pilot.ask("打开微信");
  const info = b.requests[0].info;
  assert.equal(info.request, "打开微信");
  assert.deepEqual(info.history, []);
  assert.doesNotMatch(JSON.stringify(info), /119,968/);
  assert.equal(info.conversation.previousTurns[0].request, "打开 Safari");
  assert.equal(memory.paused, undefined);
  await b.pilot.ask("为什么刚才 Safari 没打开");
  assert.equal(b.requests[1].base.tool_choice, undefined);
  assert(!("pausedGoal" in b.requests[1].info));
  assert.equal(b.pilot.pending, false);
  assert.equal(b.pilot.goal, "");
  assert.equal(b.requests[1].info.conversation.previousTurns.length, 2);
  assert.equal(b.actions.length, 0);
  assert.equal(memory.turns.length, 3);
  b.pilot.close();
  memory.clear();
});
test("resume checks a new screen after closing the client, cancellation keeps text but revokes progress", async () => {
  const { Conversation } = require("../app/pilot/conversation");
  const memory = new Conversation();
  const a = setup(memory, "press enter");
  a.pilot.env.execute = async (_, ctx, signal, receipt) => {
    receipt.completed++;
    throw new (require("../app/input-guard").Takeover)(
      "Paused · Keyboard input detected",
    );
  };
  await a.pilot.ask("search");
  a.pilot.close();
  assert(memory.paused.uncertain);
  const b = setup(memory, "observe 40", new Error("offline"));
  await b.pilot.ask("继续");
  assert.equal(b.requests[0].info.request, "search");
  assert.match(b.requests[0].info.task.inFlight, /unknown/);
  assert.equal(b.requests[0].meta.time, 1);
  assert.equal(b.actions.length, 0);
  await b.pilot.ask("取消");
  assert.equal(memory.turns.at(-1).status, "cancelled");
  assert.equal(memory.paused, undefined);
  assert.equal(memory.turns[0].request, "search");
  const c = setup(memory);
  await c.pilot.ask("继续");
  assert.equal(c.requests.length, 0);
  memory.clear();
});
test("Chat screen observations only create coarse hints for the confirmed app after a changed frame", async () => {
  const { Conversation } = require("../app/pilot/conversation");
  const memory = new Conversation();
  const t = setup(memory);
  t.pilot.env.capture.display = {
    id: 1,
    bounds: { width: 1000, height: 1000 },
  };
  t.pilot.env.sample = (image) => gray(image === "mock-1" ? 0 : 90);
  let calls = 0;
  t.pilot.wire = new (require("../app/deepseek").DeepSeekTransport)(
    "mock",
    async (_, opts) => {
      const body = JSON.parse(opts.body);
      assert(body.tools[0].function.parameters.properties.focusedApp);
      calls++;
      const args =
        calls === 1
          ? { commands: "click 685,965" }
          : {
              commands: 'done "ok"',
              focusedApp: "Chrome",
              observation: "Chrome is in front",
            };
      return Response.json({
        choices: [
          {
            message: {
              tool_calls: [
                {
                  id: "id" + calls,
                  type: "function",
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
    },
  );
  await t.pilot.ask("打开 Chrome");
  assert.deepEqual(t.errors, []);
  assert.equal(calls, 2);
  assert.equal(memory.experience.length, 1);
  assert.equal(memory.turns[0].observations[0], "Chrome is in front");
  assert.deepEqual(t.actions, [{ x: 685, y: 965 }]);
  memory.clear();
});
test("repeated compound attempts across changed screens survive Esc and key input, but never retain text", () => {
  const session = new VisualSession("lookup");
  let n = 0,
    feedback;
  for (let i = 0; i < 3; i++) {
    for (const step of [
      "click " + (120 + i) + ",800",
      "hotkey cmd+a",
      'type "sensitive text"',
      "press escape",
    ]) {
      session.complete({ frame: ++n, completed: 1 }, parse(step), gray());
      feedback = session.feedback(gray(70));
      assert.equal(feedback.screenChanged, true);
    }
    assert.equal(feedback.repeatedCycles, i ? i + 1 : undefined);
  }
  assert.match(feedback.hint, /full screen/);
  assert(!JSON.stringify(session.sequence).includes("sensitive"));
  session.correct("switch");
  assert(!session.feedback(gray()));
  for (let i = 0; i < 5; i++)
    session.complete({ frame: ++n, completed: 1 }, parse("scroll -4"), gray());
  assert.equal(session.feedback(gray()).repeatedCycles, undefined);
});
test("a separate post-turn extraction informs a follow-up without changing its instruction or dispatching any action", async () => {
  const t = setup('done "已打开日历"', 'done "已找到会议"');
  let request;
  t.pilot.wire.summarize = async (_, r, d) => {
    request = JSON.parse(d);
    return { text: '[{"id":1,"field":"request","kind":"app","quote":"日历"}]' };
  };
  await t.pilot.ask("打开日历");
  await delay(0);
  assert.equal(request.turns[0].request, "打开日历");
  await t.pilot.ask("找明天上午的会议");
  const cp = t.requests[1].info;
  assert.equal(cp.request, "找明天上午的会议");
  assert.equal(cp.conversation.workingContext.references[0].quote, "日历");
  assert.equal(t.actions.length, 0);
  assert.deepEqual(t.errors, []);
  t.pilot.close();
});
test("continuous listening yields queued and running memory to speech without waiting for a provider", async (t) => {
  const { pilot, requests, errors, messages } = setup(
    'done "ok"',
    'done "ready"',
    'done "yes"',
    'done "done"',
  );
  const calls = [],
    states = [];
  const late = Promise.withResolvers();
  pilot.env.audit().memory = (kind, stats) => states.push([kind, stats.status]);
  pilot.wire.summarize = async (model, r, d, signal) => {
    calls.push(signal);
    return late.promise;
  };
  pilot.listen();
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await pilot.ask("first");
  t.mock.timers.tick(599);
  pilot.candidate(0.6, false);
  assert(!pilot.holdUntil);
  t.mock.timers.tick(601);
  assert.equal(calls.length, 0);
  assert.deepEqual(states.at(-1), ["references", "preempted"]);
  await pilot.ask("second");
  pilot.candidate(0.1);
  t.mock.timers.tick(600);
  assert.equal(calls.length, 1);
  pilot.speaking();
  assert(calls[0].aborted);
  assert.deepEqual(states.at(-1), ["references", "preempted"]);
  await pilot.ask("third");
  assert.equal(
    requests[2].info.conversation.workingContext.priorRequest,
    "second",
  );
  t.mock.timers.tick(600);
  assert.equal(calls.length, 2);
  pilot.candidate(0.92);
  assert(calls[1].aborted);
  pilot.env.transcribing = () => true;
  await pilot.ask("fourth");
  t.mock.timers.tick(1000);
  assert.equal(calls.length, 2);
  assert.equal(messages.length, 4);
  assert.deepEqual(errors, []);
  late.resolve({
    text: '[{"id":2,"field":"request","kind":"topic","quote":"second"}]',
  });
  await new Promise((r) => setImmediate(r));
  assert.equal(pilot.dialogue.info().references, 0);
  assert(!states.some(([, status]) => status === "success"));
  pilot.close();
});

test("unchanged scroll batches get hints once per receipt and reset on movement, missing samples and corrections", () => {
  const v = new VisualSession("read");
  const complete = (frame) =>
    v.complete(
      { frame, completed: 2 },
      parse("scroll 600\nscroll -3000"),
      gray(),
    );
  complete(1);
  assert.equal(v.feedback(gray()).stalledScrolls, 1);
  assert.equal(v.feedback(gray()).stalledScrolls, 1);
  complete(2);
  assert.match(v.feedback(gray()).hint, /scrollable pane/);
  complete(3);
  assert.equal(v.feedback(gray()).stalledScrolls, 3);
  assert.equal(v.feedback(gray(30)).stalledScrolls, undefined);
  assert.equal(v.stalledScrolls, 0);
  complete(4);
  assert.equal(v.feedback(gray()).stalledScrolls, 1);
  complete(5);
  assert.equal(v.feedback(undefined).stalledScrolls, undefined);
  complete(6);
  assert.equal(v.feedback(gray()).stalledScrolls, 1);
  v.correct("other page");
  assert.equal(v.feedback(gray()), undefined);
  assert.equal(v.stalledScrolls, 0);
});

test("stalled scroll hints permit a streamed prefix exactly once and then a targeted move", async () => {
  const t = setup(
    "scroll -400",
    "scroll -600",
    "scroll 700",
    (stream) => {
      stream.feed("c4", "scroll -3000\n");
      assert(stream.started);
      return batch(4, "scroll -3000\n");
    },
    "move 500,500 fast\nscroll -500",
    'done "read"',
  );
  await t.pilot.ask("read more");
  assert.deepEqual(t.errors, []);
  assert.deepEqual(t.actions, [-400, -600, 700, -3000, -500]);
  assert.equal(t.requests[3].meta.visualFeedback.stalledScrolls, 3);
  assert.equal(t.requests[4].info.history.at(-1).completed, 1);
  assert(
    t.events.some(
      (e) => e.state === "executed" && e.timing?.stalledScrolls === 3,
    ),
  );
  assert(
    !t.events.some((e) => e.state === "replan" || e.state === "interrupted"),
  );
  assert.deepEqual(t.messages, ["read"]);
});

test("the model may change direction and finish on a static page", async () => {
  const t = setup(
    "scroll -400",
    "scroll -600",
    "scroll 700",
    "scroll -800",
    "scroll -3000\nscroll -3000",
    'done "boundary"',
  );
  await t.pilot.ask("read more");
  assert.deepEqual(t.errors, []);
  assert.deepEqual(t.actions, [-400, -600, 700, -800, -3000, -3000]);
  assert.equal(t.requests.length, 6);
  assert.equal(t.requests.at(-1).meta.visualFeedback.stalledScrolls, 5);
  assert.deepEqual(t.messages, ["boundary"]);
  assert(!t.pilot.pending);
});

test("progressing pages allow repeated scrolling without a replan", async () => {
  const t = setup(...Array(7).fill("scroll -600"), 'done "read"');
  let n = 0;
  t.pilot.env.sample = () => gray(12 * n++);
  await t.pilot.ask("read more");
  assert.deepEqual(t.errors, []);
  assert.equal(t.actions.length, 7);
  assert(!t.requests.some((r) => r.meta.visualFeedback?.stalledScrolls));
  assert.deepEqual(t.messages, ["read"]);
});

test("unchanged pages allow deliberate move and scroll repetitions with feedback", async () => {
  const t = setup(
    ...Array(7).fill("move 250,300 fast\nscroll -600"),
    'done "end"',
  );
  await t.pilot.ask("read the list");
  assert.deepEqual(t.errors, []);
  assert.equal(t.actions.length, 7);
  assert.equal(t.requests.length, 8);
  assert.equal(t.requests.at(-1).meta.visualFeedback.stalledScrolls, 7);
  assert.deepEqual(t.messages, ["end"]);
  assert(!t.pilot.pending);
  t.pilot.close();
});

test("a spoken aside keeps real paused progress while completion retires it even across reconnects", async () => {
  const { Conversation } = require("../app/pilot/conversation");
  const memory = new Conversation();
  const plain = () => ({
    status: "completed",
    output: [{ type: "message", content: [{ text: "目前已切换一次焦点。" }] }],
  });
  const t = setup(
    memory,
    "press tab",
    () => {
      t.pilot.pause();
      throw Error("interrupted");
    },
    plain,
    'done "已确认"',
  );
  t.pilot.c.askUser = assert.fail;
  await t.pilot.ask("切换焦点");
  const original = structuredClone(memory.paused);
  assert.equal(original.progress, 1);
  t.pilot.env.voiceMetrics = { start: performance.now() };
  await t.pilot.ask("进度如何？");
  const { base, info } = t.requests[2];
  assert.equal(base.tool_choice, undefined);
  assert.equal(info.pausedGoal, "切换焦点");
  assert.equal(info.request, "进度如何？");
  assert.deepEqual(memory.paused.updates, original.updates);
  assert.deepEqual(t.saved.at(-1).updates, original.updates);
  assert.equal(memory.paused.id, original.id);
  assert.equal(memory.paused.progress, 1);
  assert.equal(t.pilot.goal, "切换焦点");
  assert.equal(memory.turns.at(-1).status, "answered");
  await t.pilot.ask("继续");
  assert.equal(t.requests[3].info.request, "切换焦点");
  assert.equal(memory.paused, undefined);
  assert.equal(t.pilot.pending, false);
  assert.equal(t.pilot.goal, "");
  assert.equal(t.actions.length, 1);
  assert.deepEqual(t.errors, []);
  t.pilot.close();
  const b = setup(memory, plain);
  await b.pilot.ask("为什么你不能点开");
  assert(!("pausedGoal" in b.requests[0].info));
  assert.equal(
    b.requests[0].info.conversation.previousTurns.at(-1).answer,
    "已确认",
  );
  await b.pilot.ask("继续");
  assert.equal(b.messages.at(-1), "No task is paused.");
  assert.equal(b.requests.length, 1);
  b.pilot.close();
  memory.clear();
});
test("an explicit no-action instruction rejects an unexpected click without inventing a paused task", async () => {
  const t = setup('done "已完成"', "click 10,20");
  await t.pilot.ask("打开浏览器");
  await t.pilot.ask("只回答，不要操作。当前是什么页面？");
  assert.equal(t.requests[1].base.tool_choice, "none");
  assert(!("pausedGoal" in t.requests[1].info));
  assert.equal(t.messages.at(-1), "No actions taken.");
  assert.deepEqual(t.actions, []);
  assert.equal(t.pilot.pending, false);
  t.pilot.close();
});

test("a question phrased as a new instruction can take action on a genuine pause and finish it", async () => {
  const { Conversation } = require("../app/pilot/conversation");
  const memory = new Conversation();
  const t = setup(
    memory,
    () => {
      t.pilot.pause();
      throw Error("interrupted");
    },
    "click 120,300",
    'done "已打开原文"',
  );
  t.pilot.c.askUser = assert.fail;
  await t.pilot.ask("查一下这篇论文");
  assert(memory.paused);
  await t.pilot.ask("你去找一下这个paperok吗");
  assert.equal(t.requests[1].base.tool_choice, undefined);
  assert.equal(t.requests[1].info.pausedGoal, "查一下这篇论文");
  assert.equal(t.actions.length, 1);
  assert(!("pausedGoal" in t.requests[2].info));
  assert.equal(t.pilot.pending, false);
  assert.equal(memory.paused, undefined);
  assert.deepEqual(t.errors, []);
  t.pilot.close();
  memory.clear();
});
