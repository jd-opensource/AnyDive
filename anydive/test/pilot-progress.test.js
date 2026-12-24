const test = require("node:test");
const assert = require("node:assert/strict");
const {
  setTimeout: wait,
  setImmediate: tick,
} = require("node:timers/promises");
const { Conversation } = require("../app/pilot/conversation");
const { VisualMemory } = require("../app/pilot/visual-memory");
const { Evidence, additions } = require("../app/pilot/evidence");
const { Pilot } = require("../app/pilot/session");
const { parse } = require("../app/pilot/dsl");
const { execute } = require("../app/pilot/execute");
const { observeMotion } = require("../app/pilot/motion");
const gray = (n) => new Uint8Array(5760).fill(n * 9);
const frame = (n) => ({ frame: n, source: "image-" + n });
const sample = (id) => gray(Number(id.split("-").at(-1)));
const reply = (x) => ({ text: JSON.stringify(x), tokens: 10 });
const verified = { status: "verified", note: "Visible and complete." };
const news = Array.from({ length: 10 }, (_, i) => ({
  frame: 1,
  text: "Title " + (i + 1),
  kind: "item",
  key: "Event " + (i + 1),
}));
function memory(summarize, retained) {
  const dialogue = new Conversation();
  const v = new VisualMemory({
    turn: dialogue.start(),
    model: "selected",
    dialogue,
    wire: { summarize },
    goal: "collect ten records",
    signal: new AbortController().signal,
    busy: () => false,
    retained,
  });
  return v;
}
async function extract(v) {
  v.next = 0;
  const done = v.schedule();
  await wait(10);
  await done;
}
test("ten requested records stay intact through supplements, incidental churn and near-duplicate titles", () => {
  const e = new Evidence();
  e.commit([frame(1)], news);
  e.commit(
    [frame(2)],
    Array.from({ length: 20 }, (_, i) => ({
      frame: 2,
      text: "detail " + i,
      kind: "detail",
    })),
  );
  e.commit(
    [frame(3)],
    [
      {
        frame: 3,
        text: "same event in other words",
        kind: "item",
        key: "EVENT-7",
      },
    ],
  );
  for (let i = 4; i <= 56; i++)
    e.commit(
      [frame(i)],
      [{ frame: i, text: "observation " + i, kind: "observation" }],
    );
  assert.deepEqual(e.items, news);
  assert.equal(e.notes.length, 24);
  assert.equal(e.archive.size, 32);
  assert.equal(e.archive.get(1), "image-1");
  assert.equal(e.revision, 31);
  assert.throws(() =>
    additions(JSON.stringify([{ frame: 4, text: "private" }]), [frame(1)]),
  );
});
test("the extraction cursor commits FIFO, including preempted and temporarily rejected work", async () => {
  const calls = [],
    hold = Promise.withResolvers();
  const v = memory(async (model, prompt, input, signal) => {
    const ids = input.filter((p) => p.image_url).map((p) => p.image_url);
    calls.push(ids);
    if (calls.length === 1) return hold.promise;
    if (calls.length === 2)
      throw Object.assign(Error("one image only"), { status: 413 });
    return reply([]);
  });
  for (let i = 1; i <= 5; i++) v.observe(i, "image-" + i, gray(i), "d");
  v.schedule();
  await wait(10);
  v.dialogue.cancelBackground("preempted");
  await extract(v);
  hold.resolve(reply(news));
  await tick();
  assert.equal(v.facts.length, 0);
  assert.equal(v.evidence.queue.length, 5);
  for (let i = 1; i <= 5; i++) await extract(v);
  assert.deepEqual(calls.slice(0, 2), [
    ["image-1", "image-2"],
    ["image-1", "image-2"],
  ]);
  assert.deepEqual(
    calls.slice(2).flat(),
    [1, 2, 3, 4, 5].map((i) => "image-" + i),
  );
  assert.equal(v.evidence.queue.length, 0);
});
test("unreadable evidence cannot block later pages indefinitely; overload is visible and bounded", async () => {
  const v = memory(async () => reply([{ frame: 999, text: "no" }]));
  for (let i = 1; i <= 35; i++) v.observe(i, "image-" + i, gray(i), "d");
  assert.equal(v.evidence.queue.length, 32);
  assert.equal(v.evidence.skipped, 3);
  for (let i = 0; i < 3; i++) await extract(v);
  assert.equal(v.evidence.skipped, 5);
  assert.equal(v.evidence.queue.length, 30);
  assert.equal(v.facts.length, 0);
});
test("explicit recall recovers an evicted source, never crosses displays and stays within ten history images", async () => {
  const v = memory(async () => reply(news));
  v.observe(1, "image-1", gray(1), "d");
  await extract(v);
  for (let i = 2; i <= 14; i++) v.observe(i, "image-" + i, gray(i), "d");
  assert(!v.frames.some((f) => f.frame === 1));
  assert(!v.recall([500]));
  assert(v.recall([1]));
  const parts = v.observe(15, "image-15", gray(15), "d");
  assert.equal(parts.length, 20);
  assert.equal(parts[1].image_url, "image-1");
  assert(JSON.parse(parts[0].text).recalled);
  v.observe(16, "image-16", gray(16), "other");
  assert(!v.recall([1]));
  assert.equal(v.facts.length, 0);
});
test("cycles use repeated visual outcomes without progress, not repeated scroll distances", () => {
  const e = new Evidence();
  let n = 0;
  const feed = (i, op = "scroll") =>
    e.check(gray(i), { screenChanged: true }, { frame: ++n, operation: op });
  for (let i = 1; i < 11; i++) assert(!feed(i));
  for (const i of [1, 2, 1]) assert(!feed(i, "hotkey"));
  assert.match(feed(2, "hotkey"), /recurred/);
  e.commit([frame(1)], news);
  assert(!feed(1, "hotkey"));
  assert(!feed(2, "hotkey"));
});
test("targeted scroll binds a guarded move and wheel in one command, preserving old syntax and direction", async () => {
  const moves = [];
  let p = { x: 1, y: 1 };
  const ctx = {
    bounds: { x: 30, y: 0, width: 500, height: 1000 },
    point: () => p,
    taken: () => false,
    driver: {
      move: (q) => moves.push((p = q)),
      pilotScroll: (dy, dx) => moves.push([dy, dx]),
    },
  };
  const receipt = { completed: 0 };
  p = { x: 31, y: 1 };
  await execute(
    parse("scroll -450,20 at 500,600", "darwin"),
    ctx,
    new AbortController().signal,
    receipt,
  );
  assert.deepEqual(moves, [{ x: 280, y: 600 }, [-450, 20]]);
  assert.equal(receipt.completed, 1);
  assert.throws(() => parse("scroll -10 at 1001,0", "darwin"));
  assert.throws(() => parse("scroll -10 at 10,0", "win32"));
  assert.deepEqual(parse("scroll -450", "darwin"), [
    { action: "scroll", dy: -450, dx: 0 },
  ]);
  assert.throws(() => parse("recall 1\npress return", "darwin"));
  assert.throws(() => parse("recall 1,2,3", "darwin"));
});
test("capture while thinking keeps distinct frames only and ignores late pixels on cancellation", async () => {
  const ctrl = new AbortController(),
    hold = Promise.withResolvers();
  const seen = [],
    inputs = ["image-1", "image-2", "image-2", "image-3"];
  const started = Promise.withResolvers();
  const cap = {
    peek: async () => {
      if (inputs.length) return inputs.shift();
      started.resolve();
      return hold.promise;
    },
  };
  const observer = observeMotion(
    cap,
    ctrl.signal,
    gray(1),
    sample,
    () => true,
    (url) => seen.push(url),
    1,
  );
  const timeout = setTimeout(() => started.reject(Error("No probe")), 1500);
  try {
    await started.promise;
  } finally {
    clearTimeout(timeout);
  }
  ctrl.abort();
  hold.resolve("image-5");
  await tick();
  assert(observer.changed);
  assert.deepEqual(seen, ["image-2", "image-3"]);
});
function setup(dialogue, commands, review = async () => reply(verified)) {
  let n = 0;
  const inputs = [],
    calls = [],
    answers = [],
    errors = [],
    reviews = [],
    records = [];
  const wire = {
    close() {},
    async summarize(model, instructions, input, signal) {
      if (!Array.isArray(input)) return reply([]);
      if (instructions.startsWith("Read-only")) {
        reviews.push({ model, input, signal });
        return review(signal);
      }
      const number = JSON.parse(input[1].text).frame;
      return reply(number === 1 ? news : []);
    },
    async send(base, delta, checkpoint, signal, metrics, status, stream) {
      const [task, screen] = checkpoint();
      const meta = JSON.parse(
        screen.content.findLast((p) => p.type === "input_text").text,
      );
      calls.push({
        info: JSON.parse(task.content),
        meta,
        parts: screen.content,
      });
      const command = commands.shift();
      if (!command) throw Error("Unexpected request");
      if (calls.length === 2) await wait(15);
      if (typeof command === "function") return command(signal, stream);
      return {
        status: "completed",
        output: [
          {
            type: "custom_tool_call",
            name: "desktop",
            input: command,
            call_id: "id-" + calls.length,
          },
        ],
      };
    },
  };
  const pilot = new Pilot(
    {
      model: "selected",
      preferences: "",
      arm() {},
      status() {},
      translate: (t) => t,
      done: (t) => answers.push(t),
      fail: (t) => errors.push(t),
    },
    {
      platform: "darwin",
      visualSession: true,
      dialogue,
      wire,
      prepare() {},
      preview: () => false,
      disarm() {},
      sample,
      audit: () =>
        Object.assign((row) => records.push(row), {
          checkpoint: (s) => records.push(s),
        }),
      capture: {
        select() {},
        stop() {},
        fence() {},
        async frame() {
          return { images: ["image-" + ++n], meta: { time: n }, metrics: {} };
        },
      },
      controls: () => ({ driver: {}, taken: () => false }),
      execute: (steps, ctx, signal, r) => {
        inputs.push(...steps.map((s) => s.action));
        r.completed += steps.length;
      },
    },
  );
  return { pilot, inputs, calls, answers, errors, reviews, records };
}
test("pause, reconnect, correction and recall retain the original goal and task evidence only in RAM", async () => {
  const d = new Conversation();
  const a = setup(d, [
    "scroll -450",
    async () => {
      a.pilot.pause();
      throw Error("interrupted");
    },
  ]);
  await a.pilot.ask("collect ten stories");
  a.pilot.close();
  assert(d.paused);
  assert.doesNotMatch(
    JSON.stringify([d.paused, a.records, d.turns]),
    /Title 1|image-1/,
  );
  // A text-only answer on a fresh connection must leave the evidence
  // available for the next actual instruction, even after another reconnect.
  const aside = setup(d, [
    () => ({
      status: "completed",
      output: [
        { type: "message", content: [{ text: "Ten stories found so far." }] },
      ],
    }),
  ]);
  await aside.pilot.ask("现在进度怎么样？");
  assert.equal(aside.calls[0].meta.progress.items, 10);
  assert.deepEqual(aside.inputs, []);
  assert.equal(aside.reviews.length, 0);
  assert.equal(d.paused.updates.length, 1);
  assert.equal(d.paused.updates[0].text, "collect ten stories");
  aside.pilot.close();
  const b = setup(d, ["recall 1", 'done "ok"']);
  await b.pilot.ask("put them in the team chat");
  assert.deepEqual(b.errors, []);
  assert.deepEqual(b.calls[0].info.task.objective, [
    "collect ten stories",
    "put them in the team chat",
  ]);
  assert.equal(b.calls[0].meta.progress.items, 10);
  assert(b.calls[1].parts.some((p) => p.text && JSON.parse(p.text).recalled));
  assert.deepEqual(b.inputs, []);
  assert(!d.takeEvidence(a.pilot.session?.id));
  const c = setup(d, ['done "new"']);
  await c.pilot.ask("open calendar");
  assert(!c.calls[0].meta.pastVisualFacts);
  d.clear();
});
test("an uncertain write requires fresh visual verification and rejects a second submit", async () => {
  const d = new Conversation();
  const t = setup(
    d,
    ["press return", 'done "sent"', "press return"],
    async () =>
      reply({ status: "uncertain", note: "No visible delivery evidence" }),
  );
  await t.pilot.ask("deliver draft");
  assert.deepEqual(t.errors, []);
  assert.deepEqual(t.inputs, ["press"]);
  assert(t.calls[2].meta.checkOnly);
  assert.equal(t.reviews.length, 1);
  assert.match(t.answers[0], /Could not verify/);
  d.clear();
});
test("a missing part triggers another visual decision, never an executable verifier plan", async () => {
  const d = new Conversation();
  const t = setup(
    d,
    ["hotkey cmd+s", 'done "all"', "scroll -500", 'done "partial"'],
    async () =>
      reply({
        status: "missing",
        note: "Only eight rows visible",
        recall: [1],
      }),
  );
  await t.pilot.ask("complete report");
  assert.deepEqual(t.errors, []);
  assert.equal(t.calls[2].meta.review.status, "missing");
  assert(t.calls[2].parts.some((p) => p.text && JSON.parse(p.text).recalled));
  assert.equal(t.reviews[0].model, "selected");
  assert.deepEqual(t.inputs, ["hotkey", "scroll"]);
  d.clear();
});
test("a hung verifier yields synchronously to speech; stale reply cannot dispatch or commit", async () => {
  const d = new Conversation(),
    hold = Promise.withResolvers(),
    started = Promise.withResolvers();
  const t = setup(d, ["press return", 'done "sent"'], async (signal) => {
    started.resolve(signal);
    return hold.promise;
  });
  const pending = t.pilot.ask("send draft");
  const timeout = setTimeout(
    () => started.reject(Error("missing verifier")),
    2000,
  );
  const signal = await started.promise;
  clearTimeout(timeout);
  t.pilot.candidate(0.8);
  assert(signal.aborted);
  t.pilot.pause();
  await pending;
  hold.resolve(reply({ status: "missing", note: "stale" }));
  await tick();
  assert.deepEqual(t.inputs, ["press"]);
  assert.equal(t.answers.length, 0);
  assert.equal(t.errors.length, 0);
  d.clear();
});

test("loop review in the running Pilot is followed by a fresh view and never executes its note", async () => {
  const d = new Conversation();
  const t = setup(
    d,
    [...Array(6).fill("hotkey cmd+tab"), 'done "observed"', 'done "report"'],
    async () =>
      reply({
        status: "missing",
        note: "Two pages keep alternating",
        nextCheck: "Find remaining records",
      }),
  );
  t.pilot.env.sample = (url) => gray((Number(url.split("-").at(-1)) % 2) + 1);
  await t.pilot.ask("gather records");
  assert.deepEqual(t.errors, []);
  assert(
    t.reviews.some((r) =>
      JSON.parse(r.input[0].text).reason.includes("recurred"),
    ),
  );
  const next = t.calls.find((c) => c.meta.review);
  assert(next.meta.review.nextCheck === "Find remaining records");
  assert.notEqual(
    t.reviews[0].input.at(-1).image_url,
    next.parts.at(-1).image_url,
  );
  assert.equal(t.inputs.length, 6);
  assert.match(t.answers[0], /Could not verify/);
  d.clear();
});
test("successive corrections survive another disconnect and repeated voice resume until cancellation", async () => {
  const d = new Conversation();
  const pause = (p) => {
    p.pilot.pause();
    throw Error("interrupted");
  };
  const a = setup(d, ["scroll -450", async () => pause(a)]);
  await a.pilot.ask("collect ten stories");
  a.pilot.close();
  const b = setup(d, [async () => pause(b)]);
  await b.pilot.ask("put them in notes instead");
  b.pilot.close();
  const id = d.paused.id;
  const c = setup(d, [async () => pause(c)]);
  await c.pilot.ask("继续，继续");
  assert.deepEqual(c.calls[0].info.task.objective, [
    "collect ten stories",
    "put them in notes instead",
  ]);
  assert.equal(c.calls[0].meta.progress.items, 10);
  await c.pilot.ask("取消任务");
  assert.equal(d.takeEvidence(id), undefined);
  assert.equal(d.paused, undefined);
  d.clear();
});
test("a stale batch after a major screen change is retired before its first click", async () => {
  const d = new Conversation();
  const t = setup(d, [
    async () => {
      await wait(1080);
      return {
        status: "completed",
        output: [
          {
            type: "custom_tool_call",
            name: "desktop",
            input: "click 200,300",
            call_id: "old",
          },
        ],
      };
    },
    'done "fresh"',
  ]);
  t.pilot.env.capture.peek = async () => "image-10";
  await t.pilot.ask("inspect the page");
  assert.deepEqual(t.errors, []);
  assert.deepEqual(t.inputs, []);
  assert.equal(t.calls.length, 2);
  const parts = t.calls[1].parts
    .filter((p) => p.image_url)
    .map((p) => p.image_url);
  assert.deepEqual(parts, ["image-1", "image-10", "image-2"]);
  d.clear();
});
