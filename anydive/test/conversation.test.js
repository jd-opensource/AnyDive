const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { Conversation } = require("../app/pilot/conversation");
const { size } = require("../app/pilot/memory");
const { DeepSeekTransport } = require("../app/deepseek");
const { Transport } = require("../app/pilot/transport");
const now = 1700000000000;
const add = (c, q, a = "answer", params = {}) =>
  c.finish(c.start(), q, a, "answered", params);
function disk(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pilot-memory-"));
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
  return {
    file: path.join(dir, "memory.bin"),
    settings: { restore: true },
    scope: "a",
    storage: {
      async isAsyncEncryptionAvailable() {
        return true;
      },
      async encryptStringAsync(v) {
        return Buffer.from(v).reverse();
      },
      async decryptStringAsync(b) {
        return { result: Buffer.from(b).reverse().toString() };
      },
    },
  };
}
const ids = (first, count = 30) =>
  Array.from({ length: count }, (_, i) => first + i);

test("the last 30 turns are in chronological order even without shared words or smart memory", () => {
  for (const summarize of [true, false]) {
    const c = new Conversation({ settings: { summarize } });
    add(c, "打开微信，找到小林", "已打开聊天窗口");
    for (let i = 2; i <= 30; i++) add(c, "日程 " + i, "空闲 " + i);
    for (const query of ["告诉他我晚到十分钟", "", "日程", "微信"]) {
      const turns = c.context(query).previousTurns;
      assert.deepEqual(
        turns.map((t) => t.id),
        ids(1),
      );
      assert.equal(turns[0].request, "打开微信，找到小林");
      assert.equal(turns[29].answer, "空闲 30");
    }
    assert.equal(c.info().queued, 0);
    add(c, "下一步");
    assert.deepEqual(
      c.context().previousTurns.map((t) => t.id),
      ids(2),
    );
    assert.deepEqual(
      c.context().earlierExcerpts.map((t) => t.id),
      [1],
    );
    c.clear();
  }
});
test("long Chinese messages fit a reduced budget without changing the stored transcript", () => {
  const c = new Conversation();
  add(c, "查一下创智学院", "招生活动");
  for (let i = 0; i < 29; i++)
    add(c, "问题" + i + "中文".repeat(1300), "长文本".repeat(800));
  assert.equal(c.info().count, 30);
  const original = structuredClone(c.turns);
  assert.deepEqual(
    c.context("打开微信").previousTurns.map((t) => t.id),
    ids(1),
  );
  const ctx = c.context("之前说的创智学院怎么样");
  assert.equal(ctx.previousTurns[0].answer, "招生活动");
  assert(size(ctx) <= 16000);
  assert.deepEqual(c.turns, original);
  assert.deepEqual(c.context("", undefined, 300000).previousTurns, original);
  add(c, "第31次");
  assert.equal(c.info().count, 30);
  assert.equal(c.info().queued, 1);
  assert.equal(c.context().earlierExcerpts[0].answer, "招生活动");
  c.clear();
});
test("old excerpts and notes cannot crowd out recent turns in a small context", () => {
  const c = new Conversation();
  const long = "长文本".repeat(120);
  for (const i of ids(1, 45))
    add(c, "第" + i + long, long, { observations: [long, long] });
  c.notes = ids(1, 10).map((id) => ({
    id,
    status: "answered",
    text: long.slice(0, 130),
  }));
  const result = c.context("", undefined, 8000);
  assert(size(result) <= 8000);
  assert.deepEqual(
    result.previousTurns.map((t) => t.id),
    ids(16),
  );
  assert.equal(c.context().earlierExcerpts.length, 5);
  assert.equal(c.context().earlierNotes.length, 10);
  c.clear();
});
test("idle retention checks elapsed time on wake, never expires active input", () => {
  for (const minutes of [30, 60]) {
    let time = now;
    const c = new Conversation({ now: () => time, settings: { minutes } });
    add(c, "first");
    for (const secs of [89, 91, 1200, minutes * 60 - 1]) {
      time = now + secs * 1000;
      assert.equal(c.context().previousTurns[0].request, "first");
    }
    time += 1000;
    assert.equal(c.context(), undefined);
    add(c, "active");
    const turn = c.start();
    time += 2 * 60 * 60 * 1000;
    assert(c.context());
    c.finish(turn, "long", "ok", "answered");
    assert.equal(c.info().count, 2);
    c.clear();
  }
});
test("encrypted, scoped restart does not renew TTL or preserve commands, images or injected credentials", async (t) => {
  const args = disk(t);
  let time = now;
  args.now = () => time;
  const c = new Conversation(args);
  const paused = {
    id: "test",
    frame: 5,
    round: 3,
    progress: 1,
    revision: 4,
    uncertain: true,
    updates: [{ revision: 4, text: "use Chrome" }],
    milestones: [
      {
        frame: 3,
        actions: ["press", "type", "command"],
        effect: "unknown",
        secret: "hidden",
      },
    ],
    images: ["fake-image"],
    clickPoint: [128, 970],
  };
  c.finish(
    c.start(),
    "use Chrome",
    'type "secrettext"\nclick 128,970\nkey-MOCK123',
    "paused",
    { paused, key: "key-MOCK123" },
  );
  await c.writing;
  const bytes = fs.readFileSync(args.file);
  assert(!bytes.includes("Chrome"));
  const decoded = (await args.storage.decryptStringAsync(bytes)).result;
  assert.doesNotMatch(
    decoded,
    /secrettext|128,970|key-MOCK123|fake-image|hidden/,
  );
  time += 20 * 60000;
  const reload = new Conversation(args);
  await reload.ready;
  assert.equal(reload.paused.updates[0].text, "use Chrome");
  assert.equal(reload.context().previousTurns[0].status, "paused");
  assert.deepEqual(reload.paused.milestones[0].actions, ["press", "type"]);
  const other = new Conversation({ ...args, scope: "b" });
  await other.ready;
  assert.equal(other.context(), undefined);
  time = now + 3600000;
  assert.equal(reload.context(), undefined);
  assert.equal(reload.paused, undefined);
  c.clear();
});
test("no plaintext fallback, no late encrypted writes after clearing or opting out", async (t) => {
  const args = disk(t);
  const blocked = new Conversation({
    ...args,
    storage: { isAsyncEncryptionAvailable: async () => false },
  });
  add(blocked, "private");
  await blocked.writing;
  assert(!fs.existsSync(args.file));
  assert(blocked.context());
  assert(blocked.info().unavailable);
  for (const clear of [true, false]) {
    const gate = Promise.withResolvers();
    const c = new Conversation({
      ...args,
      storage: { ...args.storage, encryptStringAsync: () => gate.promise },
    });
    add(c, "private");
    await Promise.resolve();
    if (clear) c.clear();
    else c.configure({ restore: false });
    gate.resolve(Buffer.from("ciphertext"));
    await c.writing;
    assert(!fs.existsSync(args.file));
    assert.equal(!!c.context(), !clear);
    c.clear();
  }
  fs.writeFileSync(args.file, "bad");
  const corrupt = new Conversation(args);
  await corrupt.ready;
  assert(!corrupt.context());
  assert(corrupt.info().unavailable);
});
test("summary accepts only sourced notes, survives invalid output, abort and clearing", async () => {
  const c = new Conversation();
  for (let i = 0; i < 34; i++) add(c, "用户偏好 " + i, "api_key=private-123");
  const run = async (text) =>
    c.summarize(
      {
        summarize: async (model, rules, data) => {
          assert(!data.includes("private-123"));
          return { tokens: 41, text };
        },
      },
      "fixture",
    );
  await run('[{"id":999,"text":"not real"}]');
  assert.equal(c.info().queued, 4);
  await run('[{"id":4,"text":"最新偏好"}]');
  assert.equal(c.info().queued, 0);
  assert.equal(c.info().tokens, 82);
  assert.equal(c.context().earlierNotes[0].id, 4);
  add(c, "new");
  const gate = Promise.withResolvers();
  const r = c.summarize({ summarize: () => gate.promise }, "fixture");
  c.clear();
  gate.resolve({ text: '[{"id":5,"text":"stale"}]' });
  await r;
  assert.equal(c.info().notes, 0);
  assert.equal(c.context(), undefined);
});
test("provider summaries are isolated, text-only, tool-free and keep the online response chain", async () => {
  const route = {
    host: "compatible",
    model: "thinkingmachines/Inkling-2-Small",
    base: "https://example.org/v1",
  };
  const req = async (url, o) => {
    const body = JSON.parse(o.body);
    assert.equal(o.redirect, "error");
    assert(!body.tools);
    assert(!body.previous_response_id);
    assert(!o.body.includes("desktop"));
    if (body.messages) {
      assert.equal(body.stream, false);
      assert.equal(body.messages[1].content, "fixture");
      return Response.json({
        choices: [{ message: { content: "[]" } }],
        usage: { total_tokens: 7 },
      });
    }
    assert.equal(body.store, false);
    return Response.json({
      status: "completed",
      output: [
        { type: "message", content: [{ type: "output_text", text: "[]" }] },
      ],
      usage: { total_tokens: 7 },
    });
  };
  for (const wire of [
    new DeepSeekTransport("key", req, false, null, route),
    new Transport("key", { request: req }),
  ]) {
    wire.previous = "keep-me";
    const result = await wire.summarize(
      "test",
      "summarize",
      "fixture",
      new AbortController().signal,
    );
    assert.equal(result.text, "[]");
    assert.equal(wire.previous, "keep-me");
  }
});
test("display and target scope hints; saved text never contains raw click coordinates", () => {
  const c = new Conversation();
  add(c, "Chrome");
  c.rememberApp("Chrome", [685, 965], "display-A");
  assert.equal(c.context("Safari", "display-A").visualHints, undefined);
  assert.equal(c.context("Chrome", "display-B").visualHints, undefined);
  const view = c.context("Chrome", "display-A");
  assert.equal(view.visualHints[0].hits, 1);
  assert.doesNotMatch(JSON.stringify(view), /685|965/);
  c.clear();
});
test("history UI updates only conversation settings and disables disk recovery with paused logging", async () => {
  const vm = require("node:vm");
  const elements = new Map();
  const rendered = [];
  const item = () => ({
    setAttribute() {},
    append(el) {
      rendered.push(el.textContent);
    },
    replaceChildren() {},
  });
  const $ = (k) => {
    if (!elements.has(k)) elements.set(k, item());
    return elements.get(k);
  };
  let saved;
  const render = vm.runInNewContext(
    fs.readFileSync(require.resolve("../app/history-view"), "utf8") +
      "\nshowControlHistory",
    {
      $,
      document: { createElement: item },
      uiLanguage: "zh-Hans",
      resizeBar() {},
      page: "History",
      anydive: {
        invoke: async (name, op) => {
          assert.equal(name, "history");
          saved = op?.memory;
          return {
            enabled: op !== false,
            durable: true,
            rows: [
              {
                input: "fixture",
                time: now,
                events: [],
                state: "done",
                memory: {
                  context: { references: 1, notes: 0 },
                  references: {
                    status: "success",
                    count: 3,
                    elapsed: 85,
                    tokens: 150,
                    estimated: true,
                  },
                  summary: { status: "preempted" },
                },
              },
            ],
            memory: {
              minutes: 60,
              summarize: true,
              restore: false,
              count: 7,
              ...saved,
            },
          };
        },
      },
    },
  );
  await render();
  assert.match(rendered.join(" "), /本轮注入指代 1 · 注入摘要 0/);
  assert.match(
    rendered.join(" "),
    /后台指代整理 · 成功 · 85 ms · 保留 3 · ≈150 tokens/,
  );
  assert.match(rendered.join(" "), /旧对话摘要 · 已让位给前台/);
  assert.equal($("memoryMinutes").value, "60");
  assert.equal($("memoryRestore").disabled, false);
  assert.match($("memoryCount").textContent, /7\/30/);
  $("memoryMinutes").value = "30";
  $("memorySummary").checked = false;
  $("memoryRestore").checked = true;
  $("memoryRestore").onchange();
  await Promise.resolve();
  assert.deepEqual(
    { ...saved },
    { minutes: 30, summarize: false, restore: true },
  );
  await render(false);
  assert($("memoryRestore").disabled);
});
test("summary jobs yield to a new turn and do not extend its lifetime", async () => {
  const c = new Conversation();
  for (let n = 0; n < 31; n++) add(c, "item" + n);
  const done = Promise.withResolvers();
  let signal;
  const pending = c.summarize(
    {
      summarize: async (_, r, d, s) => {
        signal = s;
        return done.promise;
      },
    },
    "stub",
  );
  const next = c.start();
  assert(signal.aborted);
  done.resolve({ text: '[{"id":1,"text":"stale"}]' });
  await pending;
  assert.equal(c.info().notes, 0);
  assert.equal(c.info().queued, 1);
  c.finish(next, "new", "yes", "answered");
  c.clear();
});
test("working references are selected from redacted source spans only; transient display evidence expires separately", async () => {
  let time = now;
  const c = new Conversation({ now: () => time });
  add(c, "打开笔记，查期刊，只看标题", "期刊列表", {
    dispatched: true,
    screen: { app: "笔记", display: "A", time },
    observations: ["已选中论文A", "期刊列表"],
  });
  const app = { id: 1, field: "request", kind: "app", quote: "笔记" };
  const fact = {
    id: 1,
    field: "observation",
    kind: "object",
    quote: "期刊列表",
  };
  const rule = {
    id: 1,
    field: "request",
    kind: "constraint",
    quote: "只看标题",
  };
  let passed;
  await c.maintain(
    {
      summarize: async (m, r, d) => {
        passed = JSON.parse(d);
        return {
          tokens: 18,
          text: JSON.stringify([
            app,
            fact,
            rule,
            { ...rule, id: 9 },
            { ...app, quote: "伪造" },
            { ...fact, kind: "constraint" },
            { ...app, kind: "command" },
            { ...app, quote: "click 2,3" },
          ]),
        };
      },
    },
    "test",
  );
  assert.equal(passed.turns.length, 1);
  const ctx = c.context("把它整理一下", "A").workingContext;
  assert.deepEqual(ctx.references, [app, fact, rule]);
  assert.deepEqual(ctx.lastSeen, { app: "笔记", secondsAgo: 0 });
  assert.match(ctx.receipt, /unverified/);
  assert(!c.context("把它整理一下", "B").workingContext.lastSeen);
  time += 46000;
  assert(!c.context("把它整理一下", "A").workingContext.lastSeen);
  assert.deepEqual(c.context().workingContext.references, [app, fact, rule]);
  assert.equal(c.info().tokens, 18);
  c.clear();
});
test("fast follow-ups, timeout and opt-out do not block or inject stale references", async () => {
  const c = new Conversation();
  add(c, "打开日历", "未完成");
  const gate = Promise.withResolvers();
  let signal,
    requests = 0;
  const w = {
    summarize: async (m, r, d, s) => {
      requests++;
      signal = s;
      return gate.promise;
    },
  };
  const p = c.maintain(w, "fixture");
  const next = c.start();
  assert(signal.aborted);
  assert.equal(
    c.context("找明天的会议").workingContext.priorRequest,
    "打开日历",
  );
  gate.resolve({
    text: '[{"id":1,"field":"request","kind":"app","quote":"日历"}]',
  });
  await p;
  assert.equal(c.info().references, 0);
  c.finish(next, "去邮箱找发件人", "未完成", "answered");
  await c.maintain(
    {
      summarize: async () => {
        throw Error("timeout");
      },
    },
    "fixture",
  );
  assert.equal(c.context().workingContext.priorRequest, "去邮箱找发件人");
  c.configure({ summarize: false });
  await c.maintain(w, "fixture");
  assert.equal(requests, 1);
  c.clear();
});
test("working references persist only with opted-in encrypted restore, last seen focus never does", async (t) => {
  let args = disk(t);
  const c = new Conversation(args);
  add(c, "打开实验报告", "ok", {
    screen: { app: "文档", display: "A", time: Date.now() },
  });
  const ref = { id: 1, field: "request", kind: "object", quote: "实验报告" };
  await c.maintain(
    { summarize: async () => ({ text: JSON.stringify([ref]) }) },
    "test",
  );
  await c.writing;
  const restarted = new Conversation(args);
  await restarted.ready;
  assert.deepEqual(restarted.context("继续", "A").workingContext.references, [
    ref,
  ]);
  assert(!restarted.context("继续", "A").workingContext.lastSeen);
  restarted.configure({ summarize: false, restore: true });
  assert.equal(restarted.info().references, 0);
  restarted.clear();
  c.clear();
});
test("untrusted text-only memory on the configured chat route never gets tools, screenshots or typed content", async () => {
  let body;
  const wire = new DeepSeekTransport(
    "fixture",
    async (url, ops) => {
      body = JSON.parse(ops.body);
      return Response.json({
        choices: [
          {
            message: {
              content:
                '[{"id":1,"field":"request","kind":"app","quote":"日历"}]',
            },
          },
        ],
        usage: { total_tokens: 9 },
      });
    },
    false,
    null,
    {
      host: "compatible",
      model: "thinkingmachines/Inkling-2-Small",
      base: "https://unit.invalid/v1",
    },
  );
  const c = new Conversation();
  add(c, "打开日历", "密码：DO_NOT_EXPOSE", {
    observations: [
      'type "HIDDEN_TEXT"',
      "click 20,30",
      "data:image/png;base64,IMAGE_BYTES",
    ],
  });
  await c.maintain(wire, "fixture");
  assert.equal(c.info().references, 1);
  assert.equal(body.tools, undefined);
  assert.equal(body.stream, false);
  assert.equal(body.previous_response_id, undefined);
  assert.doesNotMatch(
    JSON.stringify(body),
    /DO_NOT_EXPOSE|HIDDEN_TEXT|20,30|IMAGE_BYTES|image_url/,
  );
  c.clear();
});
test("reference extraction survives summary scheduling after turn 30 and respects corrections", async () => {
  const c = new Conversation();
  for (let n = 0; n < 30; n++) add(c, "history " + n);
  add(c, "打开日历");
  const updated = Promise.withResolvers();
  let signal;
  c.schedule(
    {
      summarize: async (_, r, d, s) => {
        signal = s;
        return updated.promise;
      },
    },
    "test",
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert(!signal.aborted);
  updated.resolve({
    text: '[{"id":31,"field":"request","kind":"app","quote":"日历"}]',
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(c.context().workingContext.references[0].quote, "日历");
  add(c, "改用邮件");
  assert.equal(c.context().workingContext.references, undefined);
  c.clear();
});
test("only overflow goes to the selected model in asynchronous batches, even after a burst of speech", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const c = new Conversation();
  const jobs = [];
  const wire = {
    summarize: async (model, _, json) => {
      const data = JSON.parse(json);
      if (!data.earlier) return { text: "[]" };
      jobs.push({ model, ...data });
      return {
        text: JSON.stringify([{ id: data.turns.at(-1).id, text: "早期偏好" }]),
      };
    },
  };
  for (const n of ids(1)) add(c, "record " + n);
  const advance = async (ms) => {
    t.mock.timers.tick(ms);
    await new Promise((r) => setImmediate(r));
  };
  c.schedule(wire, "selected", { voice: true });
  await advance(600);
  await advance(30000);
  assert.equal(jobs.length, 0);
  for (const n of ids(31, 15)) {
    add(c, "record " + n);
    c.schedule(wire, "selected", { voice: true });
  }
  assert.equal(c.info().queued, 15);
  assert.deepEqual(
    c.context().previousTurns.map((t) => t.id),
    ids(16),
  );
  await advance(600);
  await advance(2499);
  assert.equal(jobs.length, 0);
  await advance(1);
  assert.equal(jobs[0].model, "selected");
  assert.deepEqual(
    jobs[0].turns.map((t) => t.id),
    ids(1, 12),
  );
  assert.equal(c.info().queued, 3);
  await advance(30000);
  assert.equal(jobs.length, 2);
  assert.deepEqual(
    jobs[1].turns.map((t) => t.id),
    ids(13, 3),
  );
  assert.equal(jobs[1].earlier[0].id, 12);
  assert.equal(c.info().queued, 0);
  const result = c.context();
  assert.equal(result.earlierNotes[0].id, 15);
  assert.equal(result.earlierExcerpts, undefined);
  assert.deepEqual(
    result.previousTurns.map((t) => t.id),
    ids(16),
  );
  c.clear();
});
test("a reference timeout still allows a queued overflow summary, with no retry loop on failure", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const c = new Conversation();
  for (const n of ids(1, 31)) add(c, "record " + n);
  let calls = 0;
  c.schedule(
    {
      summarize: async (_, rules, json) => {
        calls++;
        if (JSON.parse(json).earlier) throw Error("offline");
        return new Promise(() => {});
      },
    },
    "selected",
  );
  t.mock.timers.tick(0);
  t.mock.timers.tick(12000);
  t.mock.timers.tick(2500);
  await new Promise((r) => setImmediate(r));
  t.mock.timers.tick(60000);
  assert.equal(calls, 2);
  assert.equal(c.info().queued, 1);
  assert.equal(c.context().earlierExcerpts[0].id, 1);
  c.clear();
});
test("memory updates share one slot, preserve excerpts, and yield a running summary to speech", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const c = new Conversation();
  for (let i = 0; i < 31; i++) add(c, "turn " + i);
  const gate = Promise.withResolvers();
  const jobs = [],
    events = [];
  const report = (kind, stats) => events.push({ kind, ...stats });
  c.schedule(
    {
      summarize: (model, r, d, signal) => {
        jobs.push({ model, signal, body: JSON.parse(d) });
        return jobs.length === 1 ? gate.promise : new Promise(() => {});
      },
    },
    "selected",
    { voice: true, report },
  );
  t.mock.timers.tick(600);
  t.mock.timers.tick(5000);
  assert.equal(jobs.length, 1);
  gate.resolve({ text: "```json\n[]\n```", tokens: 7 });
  await new Promise((r) => setImmediate(r));
  assert.equal(events.at(-2).status, "success");
  assert.equal(events.at(-2).count, 0);
  t.mock.timers.tick(2500);
  assert.equal(jobs.length, 2);
  assert.equal(jobs[1].model, "selected");
  assert.equal(jobs[1].body.turns[0].id, 1);
  c.cancelBackground("preempted");
  assert(jobs[1].signal.aborted);
  assert.equal(events.at(-1).kind, "summary");
  assert.equal(events.at(-1).status, "preempted");
  assert.equal(c.info().queued, 1);
  c.clear();
});

test("timeouts, invalid source spans, provider failure and opt-out never inject stale results", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const c = new Conversation();
  add(c, "open Calendar");
  const events = [];
  const report = (kind, stats) => events.push(stats);
  const late = Promise.withResolvers();
  let signal;
  const p = c.maintain(
    {
      summarize: (_, r, d, s) => {
        signal = s;
        return late.promise;
      },
    },
    "model",
    report,
  );
  t.mock.timers.tick(12000);
  assert(signal.aborted);
  assert.equal(events.at(-1).status, "timeout");
  late.resolve({
    text: '[{"id":1,"field":"request","kind":"app","quote":"Calendar"}]',
  });
  await p;
  assert.equal(events.at(-1).status, "timeout");
  await c.maintain(
    {
      summarize: async () => ({
        text: '[{"id":1,"field":"request","kind":"app","quote":"Invented"}]',
        tokens: 23,
      }),
    },
    "model",
    report,
  );
  assert.equal(events.at(-1).status, "invalid");
  assert.equal(events.at(-1).tokens, 23);
  await c.maintain(
    {
      summarize: async () => {
        throw Error("private provider details");
      },
    },
    "model",
    report,
  );
  assert.equal(events.at(-1).status, "failed");
  assert.doesNotMatch(JSON.stringify(events), /private|Calendar|Invented/);
  assert.equal(c.context().workingContext.references, undefined);
  let calls = 0;
  c.schedule(
    {
      summarize: async () => {
        calls++;
      },
    },
    "model",
    { voice: true, report },
  );
  c.configure({ summarize: false });
  t.mock.timers.tick(1000);
  assert.equal(events.at(-1).status, "cancelled");
  assert.equal(calls, 0);
  c.clear();
});
