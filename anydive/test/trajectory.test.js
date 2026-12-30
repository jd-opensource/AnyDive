const test = require("node:test");
const assert = require("node:assert/strict");
const { Conversation, safeText } = require("../app/pilot/conversation");
const { buildHistory } = require("../app/pilot/context-builder");
const { compact, snapshot } = require("../app/pilot/compaction");
const {
  Trajectory,
  weight,
  summaryBudget,
} = require("../app/pilot/trajectory");
const { size } = require("../app/pilot/memory");
const { parse } = require("../app/pilot/dsl");
const { VisualMemory } = require("../app/pilot/visual-memory");
const scope = {
  task: "t",
  turn: 1,
  display: "D",
  revision: 1,
  goal: "collect",
};
function add(t, n = 1, count = 1, enabled = true) {
  for (let i = 0; i < n; i++) {
    const frame = t.serial + 1;
    const images = ["private-frame-" + frame];
    t.observe("t", "D", frame, images);
    t.record(
      { ...scope, images },
      { frame, completed: count },
      Array(count).fill({ action: "click", x: 123 }),
      enabled,
    );
  }
}
const reply = (input, summary = "outcome unclear") => {
  const { first, through } = JSON.parse(input);
  return JSON.stringify({ first, through, summary });
};
test("the 30-action boundary extends to whole batches, and only actual input counts", () => {
  const t = new Trajectory();
  const receipt = {
    frame: 1,
    completed: 4,
    partialCharacters: 2,
    interrupted: true,
  };
  const steps = [
    { action: "wait" },
    { action: "click" },
    { action: "inspect" },
    { action: "press" },
    { action: "type", text: "a😀b" },
  ];
  for (let i = 0; i < 2; i++)
    t.record({ ...scope, images: ["frame"] }, receipt, steps, true);
  assert.equal(t.serial, 3);
  assert.equal(t.recent[0].actions[2].text, "a😀");
  add(t, 29);
  assert.equal(weight(t.recent), 32);
  assert.equal(t.recent[0].after.images, t.recent[1].images);
  add(t);
  assert.equal(weight(t.recent), 30);
  assert.equal(weight(t.pending), 3);
  const h = buildHistory(t, scope);
  assert.equal(h.pendingActions[0].effect, "unknown");
  assert.equal(h.pendingActions[0].partialCharacters, 2);
  assert.doesNotMatch(JSON.stringify(h), /private-frame|😀|123/);
  assert.equal(snapshot(t), undefined);
  assert(snapshot(t, true));
});
test("over 100 actions keep continuous coverage through compaction and stale or invalid replies", () => {
  const t = new Trajectory();
  add(t, 108);
  const plan = snapshot(t);
  assert.throws(() =>
    plan.commit('{"first":1,"through":99,"summary":"bad"}', safeText, []),
  );
  assert.throws(() =>
    plan.commit(reply(plan.input, "click 10,10"), safeText, []),
  );
  assert.equal(t.version, 0);
  plan.commit(reply(plan.input), safeText, []);
  assert.throws(() => plan.commit(reply(plan.input), safeText, []));
  while (t.pending.length) {
    const job = snapshot(t, true);
    assert.equal(JSON.parse(job.input).first, t.summaries.at(-1).through + 1);
    job.commit(reply(job.input), safeText, []);
  }
  assert.equal(t.summaries.at(-1).through, 78);
  assert.equal(t.recent[0].first, 79);
  assert.equal(t.picture(1, "D"), undefined);
  assert.equal(t.picture(79, "D"), "private-frame-79");
});
test("summary target is 32768 estimated tokens including conversation notes, separate from working material", () => {
  const t = new Trajectory();
  const notes = [{ text: "字".repeat(1500) }];
  t.keep("t", "D", 1, { kind: "item", frame: 1, text: "source" }, "image1");
  for (let n = 0; n < 24; n++) {
    add(t, 8);
    const job = snapshot(t, true);
    if (job) job.commit(reply(job.input, "试".repeat(1300)), safeText, notes);
  }
  assert.equal(summaryBudget, 32768);
  assert(size(t.summaries) + size(notes) <= 32768);
  assert(size(t.summaries) > 25500);
  assert(t.expiredThrough > 0);
  assert.equal(t.picture(1, "D"), "image1");
  assert.equal(
    buildHistory(t, { ...scope, requested: "W1" }).recalledMaterial.text,
    "source",
  );
});
test("same-model read-only summary yields to speech, backs off on failure and never commits after clear", async () => {
  const d = new Conversation();
  const t = d.trajectory;
  add(t, 36);
  const delayed = Promise.withResolvers();
  let data, signal;
  const wire = {
    summarize(model, policy, input, s) {
      assert.equal(model, "selected");
      assert.match(policy, /Read-only/);
      assert.doesNotMatch(input, /private-frame|123/);
      signal = s;
      data = input;
      return delayed.promise;
    },
  };
  const first = compact(d, wire, "selected");
  assert.equal(compact(d, wire, "selected"), undefined);
  const turn = d.start();
  assert(signal.aborted);
  delayed.resolve({ text: reply(data) });
  await first;
  assert.equal(t.version, 0);
  await compact(d, { summarize: async () => ({ text: "bad" }) }, "selected", {
    turn,
  });
  assert.equal(t.pending.length, 6);
  assert(t.retryAt > Date.now());
  t.retryAt = 0;
  const last = compact(d, wire, "selected", { turn });
  d.clear();
  await last;
  assert.equal(t.version, 0);
  assert.equal(d.trajectory.serial, 0);
});
test("idle queue flushes a short range without tools, switch off protects recent steps, clear removes all", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const d = new Conversation();
  const turn = d.start();
  add(d.trajectory, 31);
  d.finish(turn, "go", "ok", "answered");
  const requests = [];
  d.schedule(
    {
      summarize: async (model, _, input) => {
        requests.push(JSON.parse(input));
        return {
          text: requests.length === 1 ? "[]" : reply(input),
          tokens: 11,
        };
      },
    },
    "model",
  );
  for (const ms of [0, 600]) {
    t.mock.timers.tick(ms);
    await new Promise((r) => setImmediate(r));
  }
  assert.equal(requests[1].through, 1);
  assert.equal(d.trajectory.version, 1);
  assert.equal(d.trajectory.pending.length, 0);
  assert.equal(d.summaryTokens, 22);
  add(d.trajectory, 3);
  d.configure({ summarize: false });
  assert.equal(d.trajectory.pending.length, 0);
  assert.equal(d.trajectory.recent.length, 30);
  assert.equal(d.trajectory.unavailableThrough, 4);
  assert.doesNotMatch(JSON.stringify(d), /private-frame/);
  d.clear();
  assert.equal(d.trajectory.recent.length, 0);
});
test("versioned draft reads and explicit image recall stay scoped across tasks; no control operations", () => {
  const d = new Conversation();
  const turn = d.start();
  const v = new VisualMemory({ dialogue: d, turn, taskId: "t" });
  v.display = "D";
  const cmd = (s) => parse(s, "darwin")[0];
  assert.throws(() => parse('remember ["doc","value"]', "win32"));
  assert.throws(() => cmd('remember ["doc","value"]\nclick'));
  assert.equal(
    v.workspace(cmd('remember ["doc","password: TOPSECRET"]'), 1),
    undefined,
  );
  for (const [frame, body] of [
    [1, "first"],
    [2, "second"],
  ])
    assert.equal(
      v.workspace(cmd('remember ["doc","' + body + '"]'), frame, "img" + frame),
      "W" + frame,
    );
  assert.equal(v.workspace(cmd('recall "first"')), "W1");
  assert.equal(v.workspace(cmd("recall W2")), "W2");
  const h = buildHistory(d.trajectory, {
    ...scope,
    task: "next",
    requested: v.material,
  });
  assert.equal(h.recalledMaterial.version, 2);
  assert.equal(h.recalledMaterial.text, "second");
  assert.equal(h.workspace[1].status, "superseded");
  assert.equal(d.trajectory.serial, 0);
  assert.equal(v.recall([1]), true);
  assert.equal(v.picture(1), "img1");
  v.display = "elsewhere";
  assert(!v.recall([1]));
  assert(!v.workspace(cmd("recall W2")));
  assert.equal(
    buildHistory(d.trajectory, { display: "elsewhere", requested: "W1" }),
    undefined,
  );
  d.clear();
});
