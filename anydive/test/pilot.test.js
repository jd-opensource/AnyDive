const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { parse } = require("../app/pilot/dsl");
const { execute, location, duration } = require("../app/pilot/execute");
const { Pilot, summary } = require("../app/pilot/session");
const { Capture } = require("../app/pilot/capture");
const { ChatTransport } = require("../app/windows/chat");
const {
  PointerAlignmentError,
  WindowsInputError,
} = require("../app/input-guard");
const { endpoint } = require("../app/local-services");
const { OpenAIResponses } = require("../app/vercel");
const bounds = { x: 0, y: 0, width: 1000, height: 1000 };
function env() {
  let pointer = { x: 20, y: 20 };
  const events = [];
  const driver = {
    move: (p, d) => {
      pointer = p;
      events.push(["move", p.x, p.y, d]);
    },
    click: (p, b, n) => events.push(["click", p.x, p.y, b, n]),
    type: (t) => events.push(["type", t]),
    press: (k) => events.push(["key", k]),
    modifier: (k, d) => events.push([k, d]),
    mouseButton: (p, d) => events.push(["down", d]),
    scroll: (dy, dx) => events.push(["scroll", dy, dx]),
  };
  return {
    point: () => pointer,
    driver,
    events,
    bounds,
    mode: "standard",
    speed: "fast",
    taken: () => false,
    approve: async (d) => {
      events.push(["approve", d]);
      return true;
    },
    mark: (s) => events.push([s.action]),
  };
}
async function run(
  text,
  ctx,
  control = new AbortController(),
  receipt = { completed: 0 },
) {
  await execute(parse(text), ctx, control.signal, receipt);
  return receipt;
}
test("quoted input is inert, complete batches are validated before dispatch", async () => {
  const ctx = env();
  await run(
    'type "hello\\nclick 2,1"\nhotkey cmd+space\npress enter\nscroll -25,10',
    ctx,
  );
  assert.deepEqual(ctx.events, [
    ["type", "hello\nclick 2,1"],
    ["key", "meta+space"],
    ["key", "enter"],
    ["scroll", -25, 10],
  ]);
  for (const row of [
    "open Mail",
    "type hi",
    "down",
    "inspect 990,0,11,10",
    "keydown cmd",
    "up",
    "sleep 6000",
    "click 1001,1",
    "press cmd+",
    "move 100,50 instantly",
    'paste "sudo ls"',
    'type "su"\ntype "do ls"',
    'delete "x"',
    "inspect\nclick",
    'done "bad"',
  ]) {
    const ctx = env();
    await assert.rejects(run("click 5,5\n" + row, ctx));
    assert.equal(ctx.events.length, 0);
  }
});
test("manual approval only for marked deletion and deletion keys", async () => {
  const ctx = env();
  await run(
    'type "ok"\npress enter\ndelete "file A"\nclick 10,30\nhotkey cmd+backspace',
    ctx,
  );
  assert.deepEqual(
    ctx.events.filter((e) => e[0] === "approve"),
    [
      ["approve", "file A"],
      ["approve", "cmd+backspace"],
    ],
  );
  ctx.events.length = 0;
  ctx.approve = async () => false;
  await assert.rejects(
    run('delete "file B"\nclick 12,34\npress enter', ctx),
    /cancelled/,
  );
  assert.deepEqual(ctx.events, []);
});
test("smooth drag supports negative display origins and releases on cancellation", async () => {
  const ctx = env();
  assert.deepEqual(
    location({ x: 500, y: 500 }, null, { ...bounds, x: -1000 }),
    { x: -500, y: 500 },
  );
  assert.equal(duration(600, "fast"), 80);
  await run("move +10,+15 fast\ndrag 55,55 fast", ctx);
  assert.deepEqual(ctx.point(), { x: 55, y: 55 });
  assert(ctx.events.some((e) => e[0] === "move" && e[3]));
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 12);
  await assert.rejects(
    run(
      "keydown shift\ndown\nmove 900,800 deliberate\nup\nkeyup shift",
      ctx,
      ac,
    ),
    { name: "AbortError" },
  );
  assert.deepEqual(ctx.events.slice(-2), [
    ["down", false],
    ["shift", false],
  ]);
});
test("physical takeover cancels pending actions with partial receipts", async () => {
  const ctx = env(),
    receipt = { completed: 0 };
  ctx.taken = () => ctx.events.length > 0;
  await assert.rejects(
    run("click\npress enter", ctx, undefined, receipt),
    /took control/,
  );
  assert.equal(receipt.completed, 1);
  assert.equal(ctx.events.length, 1);
});
test("fresh stream buffers and high-res crop use the same display fence", async () => {
  let t = 10;
  const reads = [];
  const cap = new Capture({
    screen: {
      getPrimaryDisplay: () => ({ id: 1, bounds }),
      getAllDisplays: () => [{ id: 2, bounds: { ...bounds, x: -1000 } }],
      getCursorScreenPoint: () => ({ x: -900, y: 10 }),
    },
    api: {
      start() {},
      stop() {},
      time: () => t,
      read: {
        async: (id, f, ...args) => {
          reads.push([id, f, ...args.slice(0, 4)]);
          const data = args[4];
          data.writeDoubleLE(++t);
          data.writeDoubleLE(t, 8);
          data[16] = 9;
          args.at(-1)(null, 1);
        },
      },
    },
  });
  cap.select(2);
  t = 25;
  cap.fence();
  const f = await cap.frame(
    { x: 100, y: 50, w: 300, h: 500 },
    new AbortController().signal,
  );
  assert.deepEqual(f.meta.cursor, [100, 10]);
  assert.equal(f.images.length, 2);
  assert.deepEqual(reads, [
    [2, 25, 0, 0, 0, 0],
    [2, 25, 100, 50, 300, 500],
  ]);
  assert.throws(() => cap.select(3), /not available/);
});
const batch = (id, input) => ({
  status: "completed",
  id: "r" + id,
  output: [
    {
      type: "custom_tool_call",
      name: "desktop",
      call_id: "id" + id,
      status: "completed",
      input,
    },
  ],
});
function setup(outputs) {
  const requests = [],
    messages = [],
    errors = [],
    ctx = env();
  let frames = 0;
  const wire = {
    close() {},
    async send(base, items, snapshot) {
      requests.push([items, snapshot()]);
      return outputs.shift();
    },
  };
  const capture = {
    select() {},
    stop() {},
    fence() {},
    async frame() {
      frames++;
      return { meta: {}, images: ["data:image/jpeg;base64,a"] };
    },
  };
  const pilot = new Pilot(
    {
      model: "gpt-6.1-sol",
      preferences: "",
      arm() {},
      status() {},
      translate: (t) => t,
      done: (t) => messages.push(t),
      fail: (t) => errors.push(t),
    },
    {
      wire,
      capture,
      prepare() {},
      disarm() {},
      controls: () => ctx,
      preview: () => false,
    },
  );
  return { pilot, requests, messages, errors, ctx, frames: () => frames };
}
test("long tasks keep a bounded text history and identical screens pass through", async () => {
  const f = setup([
    ...Array.from({ length: 23 }, (_, i) => batch(i, "inspect")),
    batch(25, 'done "ok"'),
  ]);
  await f.pilot.ask("observe");
  assert.deepEqual(f.errors, []);
  assert.deepEqual(f.messages, ["ok"]);
  assert.equal(f.frames(), 24);
  assert.equal(f.requests[1][0][0].type, "custom_tool_call_output");
  assert.equal(f.pilot.log.length, 12);
  assert(!JSON.stringify(summary()).includes("base64"));
});
test("a completed Windows task leaves the same Pilot able to execute a later task", async () => {
  const f = setup([
    batch(1, 'done "first task complete"'),
    batch(2, "click 10,20"),
    batch(3, 'done "second task complete"'),
  ]);
  f.pilot.env.platform = "win32";
  await f.pilot.ask("open the first page");
  await f.pilot.ask("click the next result");
  assert.deepEqual(f.errors, []);
  assert.deepEqual(f.messages, ["first task complete", "second task complete"]);
  assert.deepEqual(
    f.ctx.events.filter(([name]) => name === "click"),
    [["click", 10, 20, "left", 1]],
  );
  assert.equal(f.requests.length, 3);
});
test("malformed, duplicate and interrupted tool calls cannot run twice", async () => {
  const f = setup([
    batch(1, "click\nunknown"),
    batch(2, 'type "test"'),
    batch(2, 'type "test"'),
  ]);
  await f.pilot.ask("task");
  assert.deepEqual(f.ctx.events, [["type", "test"]]);
  assert.match(f.errors[0], /Duplicate/);
  const preview = setup([batch(1, "click\npress enter")]);
  preview.pilot.env.preview = () => true;
  await preview.pilot.ask("task");
  assert.equal(preview.ctx.events.length, 0);
});
function chatCall(commands, usage) {
  return Response.json({
    choices: [
      {
        finish_reason: "tool_calls",
        message: {
          tool_calls: [
            {
              type: "function",
              id: require("node:crypto").randomUUID(),
              function: {
                name: "desktop",
                arguments: JSON.stringify({ commands }),
              },
            },
          ],
        },
      },
    ],
    usage,
  });
}
function chatFixture(...outputs) {
  const f = setup([]);
  const trace = [],
    messages = [];
  f.pilot.env.trace = (row) => trace.push(row);
  f.pilot.env.capture.frame = async () => ({
    images: ["frame-" + (messages.length + 1)],
    meta: {},
  });
  f.pilot.wire = new ChatTransport(
    endpoint("studio", {}),
    "",
    async (_, { body }) => {
      const request = JSON.parse(body);
      assert.deepEqual(
        request.tools[0].function,
        require("../app/pilot/dsl").desktopFunction,
      );
      messages.push(request.messages);
      if (!outputs.length) throw Error("Unexpected request");
      const next = outputs.shift();
      return typeof next === "string" ? chatCall(next) : next;
    },
  );
  return { ...f, trace, requests: messages };
}
test("Windows shares passive screen-change evidence with the next model decision", async () => {
  const f = chatFixture(
    "observe 20",
    "observe 20",
    "observe 20",
    'done "checked"',
  );
  Object.assign(f.pilot.env, {
    platform: "win32",
    sample: (image) => {
      const frame = Number(image.slice("frame-".length));
      return new Uint8Array(96 * 60).fill(frame >= 3 ? 80 : 0);
    },
  });
  await f.pilot.ask("Check the page and continue when it changes");
  assert.deepEqual(f.errors, []);
  assert.equal(f.requests.length, 4);
  const state = (index) => JSON.parse(f.requests[index][1].content);
  for (const [index, expected] of [
    [
      1,
      { afterFrame: 2, consecutiveNoObviousChange: 1, meanPixelDifference: 0 },
    ],
    [
      2,
      { afterFrame: 3, consecutiveNoObviousChange: 0, meanPixelDifference: 80 },
    ],
    [
      3,
      { afterFrame: 4, consecutiveNoObviousChange: 1, meanPixelDifference: 0 },
    ],
  ]) {
    const progress = state(index).screenProgress;
    assert.deepEqual(
      Object.fromEntries(
        Object.keys(expected).map((key) => [key, progress[key]]),
      ),
      expected,
    );
    assert(progress.lastPassiveActionDurationMs > 0);
    assert(
      progress.comparisonIntervalMs >= progress.lastPassiveActionDurationMs,
    );
    assert.equal(
      progress.totalPassiveActionDurationMs,
      progress.consecutiveNoObviousChange
        ? progress.lastPassiveActionDurationMs
        : 0,
    );
    assert.equal(
      progress.totalLowDifferenceComparisonIntervalMs,
      progress.consecutiveNoObviousChange ? progress.comparisonIntervalMs : 0,
    );
    assert.equal(progress.noObviousChange, index !== 2);
  }
  const traced = new Map();
  for (const row of f.trace)
    if (row.screenProgress)
      traced.set(row.frame, row.screenProgress.consecutiveNoObviousChange);
  assert.deepEqual([...traced.values()], [1, 0, 1]);
  assert.deepEqual(f.ctx.events, []);
});
test("Windows accumulates consecutive low-difference passive intervals", async () => {
  const f = chatFixture("observe 20", "observe 20", 'done "checked"');
  let frameTime = 1000;
  Object.assign(f.pilot.env, {
    platform: "win32",
    sample: () => new Uint8Array(96 * 60).fill(0),
  });
  f.pilot.env.capture.frame = async () => ({
    images: ["static-frame"],
    meta: { frameTime: (frameTime += 250) },
  });
  await f.pilot.ask("Wait for the page to change");
  assert.deepEqual(f.errors, []);
  assert.equal(f.requests.length, 3);
  const first = JSON.parse(f.requests[1][1].content).screenProgress;
  const second = JSON.parse(f.requests[2][1].content).screenProgress;
  assert.equal(first.consecutiveNoObviousChange, 1);
  assert.equal(second.consecutiveNoObviousChange, 2);
  assert.equal(
    second.totalPassiveActionDurationMs,
    first.lastPassiveActionDurationMs + second.lastPassiveActionDurationMs,
  );
  assert.equal(
    second.totalLowDifferenceComparisonIntervalMs,
    first.comparisonIntervalMs + second.comparisonIntervalMs,
  );
});
test("Windows passive comparison uses the captured frame timestamp", async () => {
  const f = chatFixture("observe 20", 'done "checked"');
  let frame = 0;
  Object.assign(f.pilot.env, {
    platform: "win32",
    sample: () => new Uint8Array(96 * 60).fill(0),
  });
  f.pilot.env.capture.frame = async () => ({
    images: ["timed-frame"],
    meta: { frameTime: (frame += 1) === 1 ? 1000 : 1250 },
  });
  await f.pilot.ask("Wait for the page to change");
  assert.deepEqual(f.errors, []);
  const progress = JSON.parse(f.requests[1][1].content).screenProgress;
  assert.equal(progress.comparisonIntervalMs, 250);
  assert(progress.comparisonIntervalMs >= progress.lastPassiveActionDurationMs);
});
test("Windows DeepSeek and Kimi use current centers and inspect focus before more input", async () => {
  for (const model of [
    "deepseek/deepseek-v4.1-flash-1214",
    "moonshotai/kimi-k3.1-pro",
  ]) {
    const f = chatFixture(
      'click 820,230\npaste "private"\npress enter',
      'done "checked"',
    );
    f.pilot.c.model = model;
    let n = 0;
    Object.assign(f.pilot.env, {
      platform: "win32",
      controlHints: async () => (++n === 1 ? [["Button", 820, 230]] : []),
    });
    await f.pilot.ask("Select the button");
    assert.deepEqual(f.errors, []);
    assert.equal(f.requests.length, 2);
    const view = (i) => JSON.parse(f.requests[i].at(-1).content[0].text);
    assert.deepEqual(view(0).controlCenters, [["Button", 820, 230]]);
    assert(!view(1).controlCenters);
    assert.equal(f.requests[1].at(-1).content[1].image_url.url, "frame-2");
    assert.deepEqual(
      f.ctx.events.filter(([name]) => name !== "move"),
      [["click", 820, 230, "left", 1]],
    );
    assert.doesNotMatch(f.requests[1][1].content, /private/);
    assert.match(f.requests[1][1].content, /Stopped after the click/);
  }
});
test("Windows retains the original request when focus is denied before frame one", async () => {
  const f = chatFixture('done "ok"');
  const pauses = [];
  let attempts = 0;
  Object.assign(f.pilot.env, {
    platform: "win32",
    activateTarget: async () => {
      if (!attempts++) throw Error("Focus unavailable");
    },
    recover: (message) => pauses.push(message),
  });
  await f.pilot.ask("Find the current version");
  assert.deepEqual(pauses, ["Focus unavailable"]);
  assert(f.pilot.pending);
  assert.equal(f.requests.length, 0);
  assert.equal(f.ctx.events.length, 0);
  await f.pilot.ask("continue");
  assert.equal(attempts, 2);
  assert.equal(
    JSON.parse(f.requests[0][1].content).request,
    "Find the current version",
  );
  assert(!f.pilot.pending);
});

test("Visual click rechecks local pixels and withholds stale or unstable targets", async () => {
  for (const repeats of [1, 3]) {
    const f = chatFixture(
      ...Array(repeats).fill("click 20,20"),
      'done "changed"',
    );
    f.pilot.c.model = "deepseek-flash";
    const pauses = [];
    const sample = Buffer.alloc(320 * 200 * 4);
    const fresh = { sample, centers: [[40, 40]] };
    Object.assign(f.pilot.env, {
      platform: "win32",
      foreground: () => 1,
      analyzeView: (image) => image,
      recover: (message) => pauses.push(message),
    });
    f.pilot.env.capture.frame = async () => ({
      meta: {},
      images: ["stub"],
      analysis: { centers: [[20, 20]], sample },
    });
    f.pilot.env.capture.snapshot = async () => fresh;
    await f.pilot.ask("Select");
    assert.deepEqual(f.errors, []);
    assert(!f.ctx.events.some(([op]) => op === "click"));
    assert.match(f.requests[1][1].content, /Visual target changed/);
    assert.equal(f.requests[0][2].content[0].text.includes("sample"), false);
    if (repeats === 3) {
      assert.equal(f.requests.length, 3);
      assert.match(pauses[0], /target keeps changing/);
      assert(f.pilot.pending);
    }
  }
});

test("Windows assisted clicks with a stale foreground are withheld", async () => {
  const f = chatFixture("click 20,20", 'done "changed"');
  f.pilot.c.model = "deepseek-flash";
  let handle = 1;
  Object.assign(f.pilot.env, {
    platform: "win32",
    foreground: () => handle,
    controlHints: async () => {
      handle = 2;
      return [["Button", 20, 20]];
    },
  });
  await f.pilot.ask("Select");
  assert.deepEqual(f.errors, []);
  assert(!f.ctx.events.some(([name]) => name === "click"));
  assert.equal(f.requests.length, 2);
  assert.match(f.requests[1][1].content, /Foreground window changed/);
});
test("Beta reobserves instead of clicking a stale control in the same window", async () => {
  for (const updated of [[], [["Button", 40, 40]], [["Edit", 20, 20]]]) {
    const f = chatFixture("click 20,20", 'done "moved"');
    f.pilot.c.model = "deepseek-flash";
    let calls = 0;
    Object.assign(f.pilot.env, {
      platform: "win32",
      beta: true,
      foreground: () => 1,
      controlHints: async () =>
        ++calls === 1 ? [["Button", 20, 20]] : updated,
    });
    await f.pilot.ask("Click");
    assert.deepEqual(f.errors, []);
    assert(!f.ctx.events.some(([op]) => op === "click"));
    assert.match(f.requests[1][1].content, /Control center changed/);
  }
});
test("Assisted clicks stay guarded when a window switch leaves no control centers", async () => {
  const f = chatFixture("click 20,20", 'done "changed"');
  f.pilot.c.model = "deepseek-flash";
  let handle = 1;
  Object.assign(f.pilot.env, {
    platform: "win32",
    foreground: () => handle,
    controlHints: async () => {
      handle = 2;
      return [];
    },
  });
  await f.pilot.ask("Select");
  assert.deepEqual(f.errors, []);
  assert(!f.ctx.events.some(([name]) => name === "click"));
  assert.match(f.requests[1][1].content, /Foreground window changed/);
});
test("Assisted click checks window bounds again after inference", async () => {
  const f = chatFixture("click 20,20", 'done "moved"');
  f.pilot.c.model = "deepseek-flash";
  Object.assign(f.pilot.env, {
    platform: "win32",
    foreground: () => 1,
    windowState: () => f.requests.length,
    controlHints: async () => [["Button", 20, 20]],
  });
  await f.pilot.ask("click");
  assert.deepEqual(f.errors, []);
  assert(!f.ctx.events.some(([op]) => op === "click"));
  assert.match(f.requests[1][1].content, /Foreground window changed/);
});
test("Windows transient gateway failures retry once then pause and resume with receipts", async () => {
  const failure = () => new Response("", { status: 503 });
  const f = chatFixture("press tab", failure(), failure(), 'done "ok"');
  const paused = [];
  Object.assign(f.pilot.env, {
    platform: "win32",
    recover: (message) => paused.push(message),
  });
  await f.pilot.ask("Check focus");
  assert.equal(f.requests.length, 3);
  assert.equal(paused.length, 1);
  assert.match(paused[0], /503/);
  assert(f.pilot.pending);
  await f.pilot.ask("continue");
  assert.deepEqual(f.messages, ["ok"]);
  assert.deepEqual(f.ctx.events, [["key", "tab"]]);
  for (let i = 1; i < 4; i++) {
    const state = JSON.parse(f.requests[i][1].content);
    assert.equal(state.request, "Check focus");
    assert.equal(state.history.at(-1).completed, 1);
    assert.equal(
      f.requests[i].at(-1).content[1].image_url.url,
      "frame-" + (i + 1),
    );
  }
});
test("Windows authentication errors pause without retry; cancel removes the checkpoint", async () => {
  const f = chatFixture(new Response("", { status: 401 }));
  const paused = [];
  Object.assign(f.pilot.env, {
    platform: "win32",
    recover: (m) => paused.push(m),
  });
  await f.pilot.ask("test");
  assert.equal(f.requests.length, 1);
  assert.match(paused[0], /401/);
  assert.equal(f.pilot.suspendedTask().goal, "test");
  await f.pilot.ask("cancel");
  assert.equal(f.pilot.suspendedTask(), undefined);
});
test("Windows deduplicates tool calls across resume but accepts reused IDs on a fresh task", async () => {
  const f = setup([
    batch(1, "press enter"),
    batch(1, "press enter"),
    batch(1, "press enter"),
    batch(1, 'done "after cancel"'),
    batch(1, 'done "new task"'),
  ]);
  Object.assign(f.pilot.env, {
    platform: "win32",
    recover: (message) => f.errors.push(message),
  });
  await f.pilot.ask("submit");
  await f.pilot.ask("continue");
  assert.equal(f.errors.length, 2);
  assert(f.errors.every((e) => /Duplicate/.test(e)));
  assert.deepEqual(f.ctx.events, [["key", "enter"]]);
  await f.pilot.ask("cancel");
  await f.pilot.ask("read");
  await f.pilot.ask("read another");
  assert.deepEqual(f.messages.slice(-2), ["after cancel", "new task"]);
  assert.equal(f.errors.length, 2);
});
test("Windows lock snapshot preserves an in-flight Enter once, even after history rolls over", async () => {
  const f = setup([batch(1, "press enter\npress tab")]);
  f.pilot.env.platform = "win32";
  const sent = Promise.withResolvers();
  f.ctx.driver.press = (key) => {
    f.ctx.events.push(key);
    sent.resolve();
  };
  const first = f.pilot.ask("submit once");
  await sent.promise;
  const saved = f.pilot.suspendedTask(true);
  assert.deepEqual(saved, f.pilot.suspendedTask(true));
  assert.equal(f.pilot.progress, 0);
  f.pilot.close();
  await first;
  assert.equal(saved.progress, 1);
  assert.equal(saved.log[0].completed, 1);
  assert.equal(saved.log[0].remaining, 1);
  assert.equal(saved.log[0].interrupted, true);
  assert.deepEqual(f.ctx.events, ["enter"]);
  const g = setup([
    ...Array.from({ length: 12 }, (_, i) => batch(i + 2, "inspect")),
    batch(14, 'done "checked"'),
  ]);
  g.pilot.env.platform = "win32";
  g.pilot.restoreTask(saved);
  await g.pilot.ask("continue");
  assert.equal(JSON.parse(g.requests[0][1][0].content).completedSteps, 1);
  const final = JSON.parse(g.requests.at(-1)[1][0].content);
  assert.equal(final.cumulativeInputs.enter.count, 1);
  assert.deepEqual(final.earlierActions, [
    { frame: 1, actions: ["press enter"], interrupted: true },
  ]);
  assert.deepEqual(g.ctx.events, []);
  assert.deepEqual(g.errors, []);
});
test("Windows immediate correction carries partial text progress without counting the unsent tail", async () => {
  const f = setup([
    batch(1, 'press tab\ntype "' + "x".repeat(150) + '"\npress enter'),
    batch(2, 'done "paused"'),
  ]);
  f.pilot.env.platform = "win32";
  const typed = Promise.withResolvers();
  f.ctx.driver.type = (value) => {
    f.ctx.events.push(["type", value.length]);
    typed.resolve();
  };
  const first = f.pilot.ask("write");
  await typed.promise;
  f.pilot.pause();
  await f.pilot.ask("do not submit");
  await first;
  const next = JSON.parse(f.requests[1][1][0].content);
  assert.equal(next.request, "write\nUser update: do not submit");
  assert.equal(next.completedSteps, 1);
  assert.equal(next.history[0].remaining, 2);
  assert.equal(next.history[0].partialCharacters, 60);
  assert.equal(next.history[0].interrupted, true);
  assert.equal(f.pilot.progress, 1);
  assert.deepEqual(f.pilot.taskMemory.edits, [
    {
      frame: 1,
      actions: ["press tab"],
      partialCharacters: 60,
      interrupted: true,
    },
  ]);
  assert.deepEqual(f.ctx.events, [
    ["key", "tab"],
    ["type", 60],
  ]);
  assert.deepEqual(f.errors, []);
});
test("Windows superseded streams retain progress and never poison a fresh task's call IDs", async () => {
  const f = setup([batch(2, 'done "paused"'), batch(1, 'done "new task"')]);
  f.pilot.env.platform = "win32";
  const ready = Promise.withResolvers(),
    late = Promise.withResolvers();
  const send = f.pilot.wire.send;
  f.pilot.wire.send = async (...args) => {
    const stream = args.at(-1);
    stream.feed("id1", "scroll -10\n");
    await stream.queue;
    ready.resolve();
    return late.promise;
  };
  const first = f.pilot.ask("read");
  await ready.promise;
  assert(f.pilot.suspendedTask(true).seen.has("id1"));
  f.pilot.wire.send = send;
  await f.pilot.ask("keep still");
  assert.equal(JSON.parse(f.requests[0][1][0].content).completedSteps, 1);
  await f.pilot.ask("cancel");
  f.pilot.wire.send = async (...args) => {
    late.resolve(batch(1, "scroll -10\npress enter"));
    await first;
    return send(...args);
  };
  await f.pilot.ask("next");
  assert.equal(f.messages.at(-1), "new task");
  assert.deepEqual(f.ctx.events, [["scroll", -10, 0]]);
  assert.deepEqual(f.errors, []);
});
test("Windows compact progress survives long runs without retaining old typed text", async () => {
  const f = chatFixture(
    'type "sensitive"',
    ...Array(13).fill("inspect"),
    'done "ok"',
  );
  f.pilot.env.platform = "win32";
  await f.pilot.ask("check");
  const state = JSON.parse(f.requests.at(-1)[1].content);
  assert.deepEqual(state.earlierActions, [{ frame: 1, actions: ["type"] }]);
  assert(!JSON.stringify(state).includes("sensitive"));
  assert.equal(state.history.length, 12);
});
test("Windows keeps an acknowledged correction across questions, retries and a settings round trip", async () => {
  const reply = (content) =>
    Response.json({ choices: [{ message: { content } }] });
  const f = chatFixture(
    reply("Which folder should I use?"),
    new Response("", { status: 401 }),
    new Response("", { status: 503 }),
    reply("收到。"),
    reply("当前是记事本。"),
    reply("Which folder should I use?"),
    ...Array(15).fill("inspect"),
    'done "已检查"',
  );
  const answers = ["April", "June"];
  f.pilot.c.askUser = async () => answers.shift();
  const paused = [];
  Object.assign(f.pilot.env, {
    platform: "win32",
    recover: (m) => paused.push(m),
  });
  await f.pilot.ask("把汇总放好");
  assert.match(paused[0], /401/);
  await f.pilot.ask("只准备草稿，不要发送");
  await f.pilot.ask("当前页面是什么？");
  const task = f.pilot.suspendedTask();
  assert.equal(task.goal, "把汇总放好\nUser update: 只准备草稿，不要发送");
  f.pilot.close();
  f.pilot.restoreTask(task);
  await f.pilot.ask("换一个目录");
  assert.deepEqual(f.errors, []);
  const state = JSON.parse(f.requests.at(-1)[1].content);
  assert.deepEqual(state.requestRevisions, [
    { revision: 0 },
    { revision: 1, afterFrame: 2 },
    { revision: 3, afterFrame: 5 },
  ]);
  assert.match(state.request, /只准备草稿，不要发送.*换一个目录/s);
  assert.equal(state.answeredUpdates[0].text, "当前页面是什么？");
  assert.equal(state.earlierChoices[0].userAnswer, "April");
  assert.equal(state.earlierChoices[0].afterUpdate, 0);
  assert.equal(state.clarification.userAnswer, "June");
  assert.equal(state.clarification.afterUpdate, 3);
  assert.deepEqual(f.ctx.events, []);
  assert.equal(f.pilot.suspendedTask(true).taskMemory, undefined);
});
test("Windows desktop done can acknowledge a correction or answer an aside without ending the paused task", async () => {
  const f = chatFixture(
    new Response("", { status: 401 }),
    'done "收到。"',
    'done "当前是记事本。"',
    "press tab",
    'done "已切换焦点。"',
    'done "当前是记事本。"',
  );
  Object.assign(f.pilot.env, { platform: "win32", recover: () => {} });
  await f.pilot.ask("定位到编辑区");
  await f.pilot.ask("不要提交，只切换焦点");
  await f.pilot.ask("当前页面是什么？");
  assert.deepEqual(f.ctx.events, []);
  const saved = f.pilot.suspendedTask();
  assert.equal(saved.goal, "定位到编辑区\nUser update: 不要提交，只切换焦点");
  await f.pilot.ask("按 Tab");
  assert.equal(f.pilot.pending, false);
  const state = JSON.parse(f.requests[3][1].content);
  assert.equal(state.request, saved.goal + "\nUser update: 按 Tab");
  assert.equal(state.answeredUpdates[0].text, "当前页面是什么？");
  await f.pilot.ask("当前页面是什么？");
  assert.equal(f.pilot.pending, false);
  assert.deepEqual(f.ctx.events, [["key", "tab"]]);
  assert.deepEqual(f.errors, []);
});
test("Windows desktop done can finish an updated task after a new clarification without input", async () => {
  const f = chatFixture(
    new Response("", { status: 401 }),
    'done "你想选择哪个目录？"',
    'done "四月目录中有两项。"',
  );
  Object.assign(f.pilot.env, { platform: "win32", recover: () => {} });
  f.pilot.c.askUser = async () => "四月";
  await f.pilot.ask("查看目录");
  await f.pilot.ask("只看条目数");
  assert.equal(f.pilot.pending, false);
  assert.equal(f.pilot.suspendedTask(), undefined);
  assert.equal(f.pilot.memory.turns.at(-1).answer, "四月目录中有两项。");
  assert.deepEqual(f.ctx.events, []);
  assert.deepEqual(f.errors, []);
});
test("Windows preserves short constraints between large updates in a resumed request", async () => {
  const pause = () => new Response("", { status: 401 });
  const f = chatFixture(pause(), pause(), pause(), 'done "ok"');
  Object.assign(f.pilot.env, { platform: "win32", recover: () => {} });
  await f.pilot.ask("汇总报告" + "甲".repeat(9000));
  await f.pilot.ask("不要提交，只在本地预览");
  await f.pilot.ask("乙".repeat(9000) + "改成中文");
  await f.pilot.ask("继续");
  assert.deepEqual(f.errors, []);
  const state = JSON.parse(f.requests.at(-1)[1].content);
  assert.equal(state.userContextIncomplete, true);
  assert.deepEqual(state.requestRevisions, [
    { revision: 0, clipped: true },
    { revision: 1, afterFrame: 1 },
    { revision: 2, afterFrame: 2, clipped: true },
  ]);
  assert(state.request.length <= 12000);
  assert.match(state.request, /^汇总报告.*不要提交，只在本地预览.*改成中文$/s);
  assert.deepEqual(f.ctx.events, []);
});
test("Windows 80 navigation batches, two choices, connection loss and a settings round trip", async () => {
  const ask = (question) =>
    Response.json({ choices: [{ message: { content: question } }] });
  const f = chatFixture(
    ask("Which folder should I use?"),
    'type "private draft"\npress enter',
    ...Array(40).fill("scroll -120"),
    ask("Which format should I use?"),
    ...Array(40).fill("scroll -120"),
    new Response("", { status: 401 }),
    "press tab",
    'done "checked"',
    'done "next"',
  );
  const answers = ["April", "PDF"];
  f.pilot.c.askUser = async () => answers.shift();
  const paused = [];
  Object.assign(f.pilot.env, {
    platform: "win32",
    recover: (m) => paused.push(m),
  });
  f.pilot.settings.tokens = 5000000;
  await f.pilot.ask("Prepare an export without sending it");
  assert.match(paused[0] ?? "", /401/);
  const task = f.pilot.suspendedTask();
  f.pilot.close();
  f.pilot.restoreTask(task);
  await f.pilot.ask("Leave the filename unchanged");
  assert.deepEqual(f.errors, []);
  const state = JSON.parse(f.requests.at(-1)[1].content);
  assert.equal(state.history.length, 12);
  assert(
    state.history.every(
      (r) => r.commands === "scroll -120" || r.commands === "press tab",
    ),
  );
  assert.deepEqual(state.earlierActions, [
    { frame: 2, actions: ["type", "press enter"] },
  ]);
  assert.equal(state.earlierChoices[0].userAnswer, "April");
  assert.equal(state.clarification.userAnswer, "PDF");
  assert.match(state.request, /without sending it[\s\S]*filename unchanged/);
  assert.doesNotMatch(JSON.stringify(state), /private draft/);
  assert.equal(
    f.ctx.events.filter(([op, key]) => op === "key" && key === "enter").length,
    1,
  );
  assert.equal(state.completedSteps, 83);
  await f.pilot.ask("another task");
  const next = JSON.parse(f.requests.at(-1)[1].content);
  assert.deepEqual(next.history, []);
  assert.equal(next.earlierActions, undefined);
  assert.equal(next.earlierChoices, undefined);
  assert.equal(next.conversation.previousTurns[0].request, state.request);
});
test("Windows compact history never marks a partial input or predicted tail as complete", () => {
  const { recordInputs, taskContext } = require("../app/pilot/task-memory");
  const memory = { edits: [], interactions: [], choices: [] };
  recordInputs(memory, parse('type "private"\npress enter'), {
    frame: 1,
    completed: 0,
    partialCharacters: 3,
    interrupted: true,
  });
  for (let i = 2; i <= 101; i++)
    recordInputs(memory, parse("press enter"), { frame: i, completed: 1 });
  const { earlierActions } = taskContext(memory, []);
  assert.equal(earlierActions.length, 12);
  assert.deepEqual(earlierActions[0], {
    frame: 1,
    actions: [],
    partialCharacters: 3,
    interrupted: true,
  });
  assert.equal(earlierActions.at(-1).frame, 101);
});
test("Pilot chat sends the upstream gateway instructions and scroll tool across fresh frames", async () => {
  const f = chatFixture("scroll -480\nobserve 1", 'done "finished"');
  f.pilot.env.platform = "win32";
  await f.pilot.ask("Search for the item and inspect the results");
  assert.deepEqual(f.errors, []);
  const { instructions, desktopFunction } = require("../app/pilot/dsl");
  assert.match(desktopFunction.description, /scroll DY\[,DX\] \(\+DY up\)/);
  assert.match(desktopFunction.description, /observe \[MS\] for a fresh frame/);
  assert.deepEqual(f.ctx.events, [["scroll", -480, 0]]);
  assert.equal(f.requests.length, 2);
  for (const [i, request] of f.requests.entries()) {
    assert.equal(
      request[0].content,
      instructions +
        "\n\nCall desktop once for the next batch only. Answer directly when verified." +
        " Verify the requested app is visible and focused before searching or typing. Stop after switching apps or searching. A new screenshot follows automatically. End immediately at the first observe, inspect or display. Never predict later actions or repeat completed actions.",
    );
    assert.equal(
      request.at(-1).content.at(-1).image_url.url,
      "frame-" + (i + 1),
    );
  }
});
test("Windows Start splits the original Notepad batch and requires new visual decisions", async () => {
  const f = chatFixture(
    'press META\n type "Notepad"',
    'type "Notepad"',
    "press ENTER",
    'type "Sample text"\nhotkey ctrl+s',
    'done "checked"',
  );
  f.pilot.env.platform = "win32";
  const inputs = [];
  f.pilot.env.execute = async (steps, ctx, signal, receipt) => {
    inputs.push([f.requests.length, ...steps.map((s) => s.text)]);
    await execute(steps, ctx, signal, receipt);
  };
  await f.pilot.ask("Write a short description in a new text document");
  assert.deepEqual(f.errors, []);
  assert.deepEqual(inputs, [
    [1, "meta"],
    [2, "Notepad"],
    [3, "enter"],
    [4, "Sample text", "ctrl+s"],
  ]);
  const receipt = JSON.parse(f.requests[1][1].content).history.at(-1);
  assert.equal(receipt.commands, "press META");
  assert.equal(receipt.completed, 1);
  assert.equal(receipt.requested, 1);
  assert.match(receipt.screenCheck, /Verify the visible target/);
  assert.equal(f.requests[1].at(-1).content.at(-1).image_url.url, "frame-2");
  assert.equal(f.trace[1].discarded.trim(), 'type "Notepad"');
  assert.equal(f.trace.at(-1).state, "answer");
});

test("Windows Start preserves scope, Preview and full batch validation", async () => {
  const { validateScope } = require("../app/windows/scope");
  for (const key of ["META", "Win", "windows"]) {
    const input = "press " + key;
    assert.throws(() => parse(input, "darwin"));
    assert.throws(() => parse(input, "linux"));
    assert.throws(
      () => validateScope(parse(input, "win32")),
      /leave the selected/,
    );
    assert.throws(() =>
      parse("keydown ctrl\n" + input + "\nkeyup ctrl", "win32"),
    );
    assert.throws(() => parse("down\n" + input + "\nup", "win32"));
  }
  for (const tail of [
    "type invalid",
    'paste "sudo ls"',
    'type "shutdown /s"',
    "keydown ctrl",
  ]) {
    assert.throws(() => parse("press meta\n" + tail, "win32"));
  }
  for (const key of ["ctrl", "shift", "alt", "cmd", "meta+", "NOTAKEY"]) {
    assert.throws(() => parse("press " + key, "win32"));
  }
  const preview = setup([batch(1, 'press META\ntype "Notepad"')]);
  preview.pilot.env.platform = "win32";
  preview.pilot.env.preview = () => true;
  await preview.pilot.ask("New document");
  assert.deepEqual(preview.ctx.events, []);
  assert.match(preview.messages[0], /Preview/);
  const scoped = setup([batch(1, 'press META\ntype "Notepad"')]);
  scoped.pilot.env.platform = "win32";
  scoped.ctx.validate = validateScope;
  await scoped.pilot.ask("New document");
  assert.deepEqual(scoped.ctx.events, []);
  assert.match(scoped.errors[0], /leave the selected/);
});

test("Windows tool mode displays command-shaped replies without sending input", async () => {
  for (const content of [
    "press enter",
    "click 12,34\npress enter",
    'done "hello"',
  ]) {
    const f = chatFixture(
      Response.json({
        choices: [{ message: { content }, finish_reason: "stop" }],
      }),
    );
    await f.pilot.ask("Read the text on screen");
    assert.deepEqual(f.ctx.events, []);
    assert.deepEqual(f.messages, [content]);
    assert.equal(f.requests.length, 1);
    assert.equal(f.trace[0].state, "answer");
  }
});
test("Windows checks the token budget before input or a follow-up request", async () => {
  for (const usage of [
    { total_tokens: 50 },
    { total_tokens: 10, prompt_tokens: -1 },
    { prompt_tokens: 7, completion_tokens: 3 },
    { prompt_tokens: 2 },
    { total_tokens: 0 },
    { total_tokens: "50" },
    undefined,
  ]) {
    const f = chatFixture(chatCall("press enter", usage));
    f.pilot.settings.tokens = 10;
    await f.pilot.ask("test");
    assert.deepEqual(f.ctx.events, []);
    assert.equal(f.requests.length, 1);
    assert.deepEqual(f.errors, ["Task token budget reached."]);
  }
  const f = chatFixture(
    chatCall("press tab", { total_tokens: 6 }),
    chatCall("press enter", { total_tokens: 4 }),
  );
  f.pilot.settings.tokens = 10;
  await f.pilot.ask("test");
  assert.deepEqual(f.ctx.events, [["key", "tab"]]);
  assert.equal(f.requests.length, 2);
  assert.deepEqual(f.errors, ["Task token budget reached."]);
});
test("Windows chat executes only the current screen's commands and replans from fresh pixels", async () => {
  for (const [at, tail] of [
    ["786,174", "observe 1000\nobserve 500\n无法确认搜索结果。"],
    [
      "815,199",
      "observe 500\nclick 446,214\nobserve 500\nobserve 500\n未能确认结果。",
    ],
  ]) {
    const first =
      "click " + at + '\nhotkey ctrl+f\npaste "sample"\nobserve 500';
    const f = chatFixture(first + "\n" + tail, 'done "verified"');
    await f.pilot.ask("Find sample");
    assert.deepEqual(f.errors, []);
    assert.deepEqual(f.messages, ["verified"]);
    assert.deepEqual(
      f.ctx.events.filter(([name]) => name !== "move"),
      [
        ["click", ...at.split(",").map(Number), "left", 1],
        ["key", "ctrl+f"],
        ["type", "sample"],
      ],
    );
    assert.deepEqual(
      f.trace.map((t) => [t.state, t.completed]),
      [
        ["running", 0],
        ["executed", 4],
        ["answer", 0],
      ],
    );
    assert.equal(f.trace[1].discarded, tail);
    assert.equal(f.trace[1].commands, first);
    assert.equal(f.requests.length, 2);
    assert.equal(f.requests[1].at(-1).content.at(-1).image_url.url, "frame-2");
    const receipt = JSON.parse(f.requests[1][1].content).history.at(-1);
    assert.equal(receipt.commands, first);
    assert.equal(receipt.completed, 4);
    assert(!JSON.stringify(f.requests[1]).includes("446,214"));
    assert(!JSON.stringify(f.pilot.log).includes("确认"));
  }
});
test("Windows chat preserves preview, batch limits and input validation across screen checks", async () => {
  for (const invalid of [
    "click 1,2\nobserve 100\nclick 1001,0",
    "click 1,2\nobserve 100\nunknown",
    'click 1,2\ninspect\npaste "sudo ls"',
    "click 1,2\nobserve 10\nkeydown ctrl",
    "down\ninspect\nup",
    'delete "file"\nobserve\nclick 1,1',
    'click 1,2\ndone "sent"',
    "click 1,2\n" + "observe\n".repeat(16),
  ]) {
    const f = chatFixture(invalid, invalid);
    await f.pilot.ask("test");
    assert.deepEqual(f.ctx.events, []);
    assert.equal(f.trace.at(-1).state, "rejected");
  }
  const f = chatFixture("click 25,90\ninspect\nclick 2,5\nobserve");
  f.pilot.env.preview = () => true;
  await f.pilot.ask("test");
  assert.deepEqual(f.ctx.events, []);
  assert.equal(f.trace[0].state, "preview");
  assert.equal(f.trace[0].discarded, "click 2,5\nobserve");
});
test("trace preserves rejected line 3, correction and actual execution separately", async () => {
  const bad = 'click 5,5\ntype "hello"\ndone "sent"';
  const f = setup([
    batch(1, bad),
    batch(2, "click 5,5"),
    batch(3, 'done "checked"'),
  ]);
  const trace = [];
  f.pilot.env.trace = (row) => trace.push(row);
  await f.pilot.ask("test");
  assert.equal(trace[0].line, 3);
  assert.equal(trace[0].commands, bad);
  assert.match(trace[0].detail, /done alone/);
  assert.match(f.requests[1][1][0].content, /done alone/);
  assert.deepEqual(
    trace.map((r) => [r.state, r.completed]),
    [
      ["retry", 0],
      ["running", 0],
      ["executed", 1],
      ["answer", 0],
    ],
  );
  assert.equal(trace.at(-1).commands, 'done "checked"');
  assert.deepEqual(
    f.ctx.events.map((e) => e[0]),
    ["move", "click"],
  );
  assert(!JSON.stringify(trace).includes("base64"));
});
test("without the Windows policy a second invalid batch still sends no input", async () => {
  const bad = "click 5,5\npress enter\ntype hello";
  const f = setup([batch(1, bad), batch(2, bad)]);
  const trace = [];
  f.pilot.env.trace = (row) => trace.push(row);
  f.pilot.c.translate = (text, values) =>
    require("../app/i18n").translate("zh-Hans", text, values);
  await f.pilot.ask("test");
  assert.deepEqual(
    trace.map((r) => r.state),
    ["retry", "rejected"],
  );
  assert.equal(trace[1].line, 3);
  assert.match(f.errors[0], /第 3 行.*双引号/);
  assert.deepEqual(f.ctx.events, []);
});
test("Windows replans from fresh frames after two format errors and a missed click", async () => {
  const f = chatFixture(
    "press tab",
    "click 534,400\npaste sample",
    "click 534,400\ntype sample",
    'click 534,400\npaste "unverified"',
    'click 540,410\npaste "sample"',
    'done "verified"',
  );
  f.pilot.env.correctionLimit = 3;
  let fences = 0;
  f.pilot.env.capture.fence = () => fences++;
  const click = f.ctx.driver.click;
  f.ctx.driver.click = () => {
    f.ctx.driver.click = click;
    throw new PointerAlignmentError();
  };
  await f.pilot.ask("test");
  assert.deepEqual(f.errors, []);
  assert.deepEqual(f.messages, ["verified"]);
  assert.equal(fences, 5);
  assert.equal(f.pilot.progress, 3);
  assert.deepEqual(
    f.requests.map((r) => r.at(-1).content.at(-1).image_url.url),
    Array.from({ length: 6 }, (_, i) => "frame-" + (i + 1)),
  );
  const miss = JSON.parse(f.requests[4][1].content).history.at(-1);
  assert.match(miss.error, /before the click/);
  assert.equal(miss.completed, 0);
  assert.equal(miss.remaining, 2);
  assert.equal(miss.interrupted, true);
  assert.deepEqual(
    f.ctx.events.filter(([event]) => event !== "move"),
    [
      ["key", "tab"],
      ["click", 540, 410, "left", 1],
      ["type", "sample"],
    ],
  );
  assert.deepEqual(
    f.trace
      .filter((t) => t.state !== "running")
      .map((t) => [t.state, t.completed]),
    [
      ["executed", 1],
      ["retry", 0],
      ["retry", 0],
      ["replan", 0],
      ["executed", 2],
      ["answer", 0],
    ],
  );
});
function stallPointer(ctx) {
  const before = ctx.point();
  ctx.driver.active = () => 7;
  ctx.driver.cursorPosition = ctx.point;
  ctx.driver.move = (target) => {
    const error = new WindowsInputError("Windows could not move the pointer.");
    error.foreground = 7;
    error.nativeDiagnostic = {
      before,
      target,
      actual: before,
      sameForeground: true,
      cursorAvailable: true,
      sendInput: { sent: true, sentCount: 1, error: 0 },
    };
    throw error;
  };
}
test("an accepted but stationary Windows move discards the click and tail and replans on a fresh frame", async () => {
  const f = chatFixture(
    'click 216,201\npaste "unverified"',
    "press tab",
    'done "checked"',
  );
  f.pilot.env.platform = "win32";
  f.ctx.smoothClicks = true;
  stallPointer(f.ctx);
  await f.pilot.ask("check for updates");
  assert.deepEqual(f.errors, []);
  assert.deepEqual(f.messages, ["checked"]);
  assert.equal(f.requests[1].at(-1).content.at(-1).image_url.url, "frame-2");
  const checkpoint = JSON.parse(f.requests[1][1].content);
  assert.equal(checkpoint.request, "check for updates");
  const receipt = checkpoint.history.at(-1);
  assert.equal(receipt.completed, 0);
  assert.equal(receipt.remaining, 2);
  assert.match(receipt.error, /No click.*keyboard navigation/);
  assert.deepEqual(f.ctx.events, [["key", "tab"]]);
  assert.equal(f.trace.filter((row) => row.state === "replan").length, 1);
});
test("streaming and final batches share one stationary-pointer replan, then pause and resume", async () => {
  const f = setup([batch(2, "click 216,201"), batch(3, 'done "verified"')]);
  f.pilot.env.platform = "win32";
  stallPointer(f.ctx);
  const send = f.pilot.wire.send;
  f.pilot.wire.send = async (...args) => {
    f.pilot.wire.send = send;
    args.at(-1).feed("id1", "move 216,201\n");
    return batch(1, "move 216,201\npress enter");
  };
  await f.pilot.ask("check");
  assert.equal(f.frames(), 2);
  assert.match(
    JSON.parse(f.requests[0][1][0].content).history[0].error,
    /pointer stayed/,
  );
  assert(f.pilot.pending);
  assert.match(f.messages[0], /stayed in place/);
  await f.pilot.ask("继续");
  assert.deepEqual(f.ctx.events, []);
  assert.equal(f.messages.at(-1), "verified");
  assert.deepEqual(f.errors, []);
});
test("a delayed physical landing completes only the intended click, and changes of focus or user input stop it", async () => {
  const ctx = env();
  const move = ctx.driver.move;
  stallPointer(ctx);
  const fail = ctx.driver.move;
  ctx.driver.move = (p) => {
    setTimeout(() => move(p, false), 5);
    fail(p);
  };
  await run("click 216,201", ctx);
  assert.deepEqual(ctx.events, [
    ["move", 216, 201, false],
    ["click", 216, 201, "left", 1],
  ]);
  const busy = env();
  stallPointer(busy);
  busy.driver.active = () => 8;
  await assert.rejects(run("click 216,201", busy), /could not move/);
  busy.driver.active = () => 7;
  busy.driver.cursorPosition = () => ({ x: 820, y: 640 });
  await assert.rejects(run("click 216,201", busy), /Pointer moved/);
  assert.deepEqual(busy.events, []);
});
test("partial input before an immobile pointer cannot be automatically replayed", async () => {
  const f = setup([batch(1, "press tab\nclick 216,201\npress enter")]);
  f.pilot.env.platform = "win32";
  stallPointer(f.ctx);
  await f.pilot.ask("check");
  assert.equal(f.frames(), 1);
  assert.equal(f.pilot.progress, 1);
  assert(f.pilot.pending);
  assert.deepEqual(f.ctx.events, [["key", "tab"]]);
});
test("a Windows pointer failure pauses before click and paste, then resumes from a new frame", async () => {
  const f = setup([
    batch(1, "press tab"),
    batch(2, 'click 381,979\npaste "sample"'),
    batch(3, 'done "verified"'),
  ]);
  const trace = [];
  f.pilot.env.trace = (row) => trace.push(row);
  f.pilot.env.platform = "win32";
  f.ctx.driver.move = () => {
    throw new WindowsInputError("Windows could not move the pointer.", 5);
  };
  await f.pilot.ask("check the selected item");
  assert(f.pilot.pending);
  assert.equal(f.frames(), 2);
  assert.equal(f.pilot.progress, 1);
  assert.equal(trace.at(-1).win32Error, 5);
  assert.equal(trace.at(-1).state, "interrupted");
  assert.equal(trace.at(-1).completed, 0);
  assert.equal(f.pilot.log.at(-1).remaining, 2);
  assert.match(f.messages[0], /pointer/);
  await f.pilot.ask("继续");
  assert.equal(f.frames(), 3);
  const context = JSON.parse(f.requests[2][1][0].content);
  assert.equal(context.request, "check the selected item");
  assert.equal(context.history[0].completed, 1);
  assert.match(context.history[1].error, /Do not replay/);
  assert.deepEqual(f.ctx.events, [["key", "tab"]]);
  assert.equal(f.messages.at(-1), "verified");
  assert.deepEqual(f.errors, []);
});
test("persistent pre-click misses pause after three corrections and retain progress for resume", async () => {
  const f = setup([
    batch(0, "press tab"),
    ...Array.from({ length: 4 }, (_, i) => batch(i + 1, "click\npress enter")),
    batch(5, 'done "verified"'),
  ]);
  f.pilot.env.correctionLimit = 3;
  f.ctx.driver.click = () => {
    throw new PointerAlignmentError();
  };
  await f.pilot.ask("test");
  assert.equal(f.requests.length, 5);
  assert.match(
    JSON.parse(f.requests[2][0][0].output).error,
    /before the click/,
  );
  assert.match(f.messages[0], /Paused.*pointer/);
  assert(f.pilot.pending);
  assert.equal(f.pilot.progress, 1);
  await f.pilot.ask("继续");
  assert.equal(f.messages.at(-1), "verified");
  assert.deepEqual(f.ctx.events, [["key", "tab"]]);
  assert.deepEqual(f.errors, []);
});
test("a partial batch, deletion, takeover, lost window and unsafe input never trigger replanning", async () => {
  for (const [commands, error] of [
    ["press tab\nclick\npress enter", new PointerAlignmentError()],
    ['delete "item"\nclick', new PointerAlignmentError()],
    ["click", Error("Paused · You took control")],
    ["click", Error("Selected window changed. Select it again.")],
    ['type "sudo ls"'],
  ]) {
    const f = setup([batch(1, commands), batch(2, "press enter")]);
    f.pilot.env.correctionLimit = 3;
    f.ctx.driver.click = () => {
      throw error;
    };
    await f.pilot.ask("test");
    assert.equal(f.requests.length, 1);
    assert(!f.ctx.events.some(([, key]) => key === "enter"));
    if (commands.startsWith("press")) {
      assert(f.pilot.pending);
      assert.equal(f.pilot.progress, 1);
      assert.deepEqual(f.ctx.events, [["key", "tab"]]);
    }
  }
});
test("a streamed prefix has an accurate partial receipt on a malformed suffix", async () => {
  const f = setup([]);
  const trace = [];
  f.pilot.env.trace = (row) => trace.push(row);
  f.pilot.wire.send = async (...args) => {
    const stream = args.at(-1);
    stream.feed("id1", "clear\nclick\nunknown");
    await stream.queue;
    return batch(1, "clear\nclick\nunknown");
  };
  await f.pilot.ask("test");
  assert.deepEqual(f.ctx.events, [["clear"]]);
  assert.equal(trace.length, 1);
  assert.equal(trace[0].state, "interrupted");
  assert.equal(trace[0].completed, 1);
  assert.equal(trace[0].line, 3);
});
test("user update supersedes an old decision, preserves goal and ignores late input", async () => {
  const f = setup([batch(2, 'done "updated"')]);
  const deferred = Promise.withResolvers(),
    started = Promise.withResolvers();
  const send = f.pilot.wire.send;
  f.pilot.wire.send = () => {
    started.resolve();
    return deferred.promise;
  };
  const first = f.pilot.ask("original");
  await started.promise;
  f.pilot.pause();
  f.pilot.wire.send = send;
  await f.pilot.ask("change");
  deferred.resolve(batch(1, "press enter"));
  await first;
  assert.match(f.requests[0][1][0].content, /original.*change/);
  assert.deepEqual(f.ctx.events, []);
  assert.deepEqual(f.messages, ["updated"]);
});
test("Windows holds streamed and final desktop commands until the draft supersedes them", async () => {
  const f = setup([
    batch(0, 'type "draft"'),
    batch(2, "press tab"),
    batch(3, 'done "updated"'),
  ]);
  f.pilot.env.platform = "win32";
  const ready = Promise.withResolvers();
  let editing = false;
  f.pilot.c.status = (s) => {
    if (s.startsWith("Send your")) ready.resolve();
  };
  f.pilot.env.holdingForCommand = () => editing;
  const send = f.pilot.wire.send;
  f.pilot.wire.send = async (...args) => {
    if (!f.requests.length) return send(...args);
    editing = true;
    args.at(-1).feed("id1", "scroll -50\n");
    return batch(1, "scroll -50\npress enter");
  };
  const first = f.pilot.ask("original");
  await ready.promise;
  assert(!f.pilot.run.signal.aborted);
  assert.deepEqual(f.ctx.events, [["type", "draft"]]);
  editing = false;
  f.pilot.wire.send = send;
  await f.pilot.ask("change");
  await first;
  const [context, screen] = f.requests[1][1];
  const checkpoint = JSON.parse(context.content);
  assert.match(checkpoint.request, /original.*change/s);
  assert.match(checkpoint.instruction, /Apply the latest user correction/);
  assert.equal(checkpoint.history.length, 1);
  assert.equal(checkpoint.history[0].completed, 1);
  assert.equal(checkpoint.history[0].commands, 'type "draft"');
  assert.equal(JSON.parse(screen.content[0].text).frame, 3);
  assert.deepEqual(f.ctx.events, [
    ["type", "draft"],
    ["key", "tab"],
  ]);
  assert.deepEqual(f.messages, ["updated"]);
});
test("Windows rechecks a repeated target with a crop and never clicks unchanged pixels again", async () => {
  const { clickLoop } = require("../app/windows/click-loop");
  const f = setup(
    ["click 105,104", "click 102,104", "double 99,104", "click 103,104"].map(
      (cmd, i) => batch(i, cmd),
    ),
  );
  const regions = [];
  f.pilot.env.platform = "win32";
  f.pilot.env.clickLoop = () => clickLoop(() => [42]);
  f.pilot.env.capture.frame = async (region) => {
    regions.push(region);
    return { meta: {}, images: region ? ["full", "crop"] : ["full"] };
  };
  await f.pilot.ask("check the accounts");
  assert.equal(f.ctx.events.filter((e) => e[0] === "click").length, 2);
  assert.deepEqual(regions.at(-1), { x: 0, y: 0, w: 250, h: 250 });
  assert.match(f.requests[3][1][0].content, /batch was skipped/);
  assert.match(f.messages[0], /Repeated clicks/);
  assert(f.pilot.pending);
  assert.deepEqual(f.errors, []);
});
test("Small changes in page content count as progress, hover and caret do not", () => {
  const { clickLoop } = require("../app/windows/click-loop");
  const check = clickLoop((gray) => gray);
  const press = (value, hover) => {
    const gray = new Uint8Array(96 * 60);
    gray.fill(value, 12 * 96 + 18, 12 * 96 + 24);
    gray.fill(hover, 48 * 96 + 60, 48 * 96 + 66);
    gray[23] = hover;
    return check(parse("click 670,800"), gray);
  };
  for (const delta of [20, 50, 80, 110, 140, 170, 200]) {
    const result = press(delta, 0);
    assert.equal(typeof result?.commit, "function");
    result.commit();
  }
  const guard = clickLoop((gray) => gray);
  const guarded = (hover) => {
    const gray = new Uint8Array(96 * 60);
    gray.fill(200, 12 * 96 + 18, 12 * 96 + 24);
    gray.fill(hover, 48 * 96 + 60, 48 * 96 + 66);
    gray[23] = hover;
    return guard(parse("click 670,800"), gray);
  };
  const first = guarded(0);
  assert.equal(typeof first?.commit, "function");
  first.commit();
  const hover = guarded(50);
  assert.equal(typeof hover?.commit, "function");
  hover.commit();
  assert(guarded(100).region);
  assert(guarded(105).pause);
});
test("Windows detects alternating click loops but allows paging through changing content", () => {
  const { clickLoop } = require("../app/windows/click-loop");
  const check = clickLoop((value) => [value]);
  const click = (xy, value) =>
    check(parse("click " + xy + "\nobserve 1000"), value);
  for (const n of [10, 20, 30, 40]) click("103,317", n).commit();
  click("113,458", 60).commit();
  click("102,317", 40).commit();
  assert.deepEqual(click("112,458", 60).region, {
    x: 0,
    y: 333,
    w: 250,
    h: 250,
  });
  click("980,990", 60).commit();
  click("980,990", 60).commit();
  assert.deepEqual(click("980,990", 60).region, {
    x: 750,
    y: 750,
    w: 250,
    h: 250,
  });
});
test("visual requests fail locally if the client has no key", () => {
  for (const key of [undefined, "", "   "]) {
    assert.throws(
      () => new OpenAIResponses(key, { pilotEnv: {} }),
      /No OpenAI API key loaded/,
    );
  }
});
test("observations after input settle once, preserving explicit sleeps and monitoring", () => {
  assert.deepEqual(
    parse("press enter\nsleep 1000\nobserve 1000")
      .slice(1)
      .map((s) => s.ms),
    [1000, 0],
  );
  assert.equal(parse("observe 1800")[0].ms, 1800);
  assert.equal(parse("observe")[0].ms, 1000);
  assert.equal(parse("click 30,60\nobserve 1800").at(-1).ms, 250);
  assert.equal(parse("press enter\nobserve 80").at(-1).ms, 80);
  assert.equal(parse("press enter\nsleep 2200").at(-1).ms, 2200);
  assert.equal(parse("wait 57000\nobserve").at(-1).ms, 0);
  assert.equal(parse('label 30,40 "A"\nobserve 900').at(-1).ms, 900);
});
test("Responses WebSocket streams decisions and reconnect fallback rebuilds from receipts", async () => {
  const sent = [];
  let sockets = 0;
  class Socket extends EventEmitter {
    constructor(url, options) {
      super();
      assert.equal(options.headers.Authorization, "Bearer test");
      assert.equal(url, "wss://api.openai.com/v1/responses");
      sockets++;
      this.readyState = 0;
      queueMicrotask(() => {
        this.readyState = 1;
        this.emit("open");
      });
    }
    terminate() {
      this.readyState = 3;
    }
    send(data, done) {
      sent.push(JSON.parse(data));
      done();
      if (sent.length === 3) return this.emit("close");
      const response = batch(sent.length, "inspect");
      for (const item of [
        { type: "response.created", response },
        { type: "response.custom_tool_call_input.delta", delta: "inspect" },
        { type: "response.custom_tool_call_input.done" },
        { type: "response.completed", response },
      ])
        this.emit("message", JSON.stringify(item));
    }
  }
  const client = new OpenAIResponses("test", { pilotEnv: {} });
  const wire = client.pilot.wire;
  wire.Socket = Socket;
  wire.request = async (url, opts) => {
    assert.equal(opts.headers.Authorization, "Bearer test");
    assert.equal(url, "https://api.openai.com/v1/responses");
    assert.deepEqual(JSON.parse(opts.body).input, ["snapshot"]);
    return Response.json(batch(3, "inspect"));
  };
  wire.warm();
  wire.warm();
  assert.equal(sent.length, 0);
  const times = {};
  for (let i = 1; i <= 3; i++) {
    const r = await wire.send(
      {},
      ["delta"],
      () => ["snapshot"],
      new AbortController().signal,
      times,
      () => {},
    );
    assert.equal(r.id, "r" + i);
  }
  assert.equal(sockets, 1);
  assert.equal(sent[1].previous_response_id, "r1");
  assert.deepEqual(sent[1].input, ["delta"]);
  assert.equal(times.transport, "HTTPS");
  assert(times.actionReady >= 0);
});

test("official credential preload is shared, URL bound, revocable and retryable", async () => {
  const { visionKeys } = require("../app/providers");
  const url = "https://api.openai.com/v1";
  const config = {
    provider: "custom",
    customBaseUrl: url,
    customSecret: "YWJj",
  };
  let calls = 0;
  const pending = Promise.withResolvers();
  const keys = visionKeys(
    {
      async decryptStringAsync() {
        calls++;
        if (calls === 1) return pending.promise;
        if (calls === 2) throw Error("locked");
        if (calls === 3) return { result: "https://example.org/v1\nwrong" };
        return { result: url + "\ntest" };
      },
    },
    {},
  );
  const preload = keys.read(config),
    concurrent = keys.read(config);
  assert.equal(calls, 1);
  keys.clear();
  pending.resolve({ result: url + "\nstale" });
  await assert.rejects(preload);
  await assert.rejects(concurrent);
  await assert.rejects(keys.read(config), /keychain/);
  assert.equal(await keys.read(config), "");
  assert.equal(await keys.read({ ...config, customSecret: "ZGVm" }), "test");
  assert.equal(await keys.read({ ...config, customSecret: "ZGVm" }), "test");
  assert.equal(calls, 4);
  await assert.rejects(
    keys.read({ ...config, customBaseUrl: "https://example.org/v1" }),
  );
  keys.clear();
});
test("a pending handshake is closed on cancellation and no command is replayed", async () => {
  const client = new OpenAIResponses("test", { pilotEnv: {} });
  const wire = client.pilot.wire;
  let closes = 0;
  wire.Socket = class extends EventEmitter {
    readyState = 0;
    terminate() {
      closes++;
      this.readyState = 3;
      this.emit("close");
    }
  };
  wire.warm();
  const pending = wire.connect(new AbortController().signal);
  wire.close();
  await assert.rejects(pending);
  assert.equal(closes, 1);
  assert.equal(wire.ws, null);
  assert.equal(wire.opening, null);
});

test("the launch guard protects the suffix after streamed moves and annotations", async () => {
  for (const prefix of ["move 20,20", "clear"]) {
    const { pilot, ctx, errors, frames } = setup([]);
    let focused = true;
    const target = (pilot.env.firstWindow = {
      check() {
        if (!focused) throw Error("lost focus");
      },
    });
    pilot.wire.send = async (...args) => {
      const stream = args.at(-1);
      stream.feed("id1", prefix + "\n");
      await stream.queue;
      focused = false;
      return batch(1, prefix + "\npress enter");
    };
    await pilot.ask("test");
    assert.deepEqual(errors, ["lost focus"]);
    assert.deepEqual(
      ctx.events.map((e) => e[0]),
      [prefix.split(" ")[0]],
    );
    assert.equal(pilot.log[0].completed, 1);
    assert.equal(pilot.env.firstWindow, target);
    assert.equal(frames(), 1);
  }
});
test("only a successful post-input screenshot releases the launch guard", async () => {
  for (const fail of [false, true]) {
    const { pilot, ctx, errors, frames } = setup([
      batch(1, "inspect"),
      batch(2, "press tab"),
      batch(3, 'done "ok"'),
    ]);
    const target = (pilot.env.firstWindow = { check() {} });
    const frame = pilot.env.capture.frame;
    pilot.env.capture.frame = async () => {
      assert.equal(pilot.env.firstWindow, target);
      if (fail && frames() === 2) throw Error("capture failed");
      return frame();
    };
    await pilot.ask("test");
    assert.deepEqual(ctx.events, [["key", "tab"]]);
    assert.deepEqual(errors, fail ? ["capture failed"] : []);
    assert.equal(pilot.env.firstWindow, fail ? target : null);
  }
});
test("stream runs complete independent lines before final, never repeats or splits a deletion", async () => {
  const { pilot, ctx, messages } = setup([]);
  let n = 0;
  pilot.env.wire.send = async (_b, _i, _c, _s, _t, _u, stream) => {
    if (n++) return batch(2, 'done "ok"');
    const input = 'clear\ndelete "file"\nclick 10,10\ninspect';
    stream.feed("id1", "cle");
    await stream.queue;
    assert.deepEqual(ctx.events, []);
    stream.feed("id1", input);
    await stream.queue;
    assert.deepEqual(ctx.events, [["clear"]]);
    return batch(1, input);
  };
  await pilot.ask("task");
  assert.deepEqual(messages, ["ok"]);
  assert.deepEqual(
    ctx.events.map((x) => x[0]),
    ["clear", "approve", "move", "click"],
  );
  assert.equal(pilot.log[0].completed, 3);
});
test("preview, changed prefix and interrupted streams cannot replay or continue", async () => {
  for (const preview of [false, true]) {
    const { pilot, ctx, messages } = setup([]);
    pilot.env.preview = () => preview;
    pilot.env.wire.send = async (...args) => {
      const stream = args.at(-1);
      stream.feed("id1", "clear\nclick");
      await stream.queue;
      return batch(1, "click 1,1");
    };
    await pilot.ask("task");
    assert.deepEqual(ctx.events, preview ? [] : [["clear"]]);
    assert.match(messages[0], preview ? /Preview/ : /Paused/);
  }
});
test("partial text receipt on barge-in, local status, resume and cancel preserve only the current task", async () => {
  const { pilot, ctx, messages } = setup([
    batch(1, 'type "' + "a".repeat(150) + '"\npress enter'),
    batch(2, 'done "ok"'),
  ]);
  pilot.env.platform = "darwin";
  ctx.driver.type = () => queueMicrotask(() => pilot.pause());
  const trace = [];
  pilot.env.trace = (row) => trace.push(row);
  await pilot.ask("original");
  assert.equal(pilot.log[0].partialCharacters, 60);
  assert.equal(trace.at(-1).state, "interrupted");
  assert.equal(trace.at(-1).partial, 60);
  assert.equal(trace.at(-1).completed, 0);
  assert.deepEqual(ctx.events, []);
  await pilot.ask("暂停。");
  await pilot.ask("进度如何？");
  assert.match(messages.at(-1), /Paused/);
  assert.equal(pilot.goal, "original");
  await pilot.ask("继续");
  assert.equal(pilot.goal, "original");
  assert.equal(messages.at(-1), "ok");
  await pilot.ask("取消");
  assert.equal(pilot.goal, "");
  assert.deepEqual(pilot.log, []);
});
test("socket loss after streamed execution blocks HTTP replay", async () => {
  const { Transport } = require("../app/pilot/transport");
  const { pilot, ctx, messages } = setup([]);
  let http = 0;
  class Socket extends EventEmitter {
    constructor() {
      super();
      this.readyState = 1;
      queueMicrotask(() => this.emit("open"));
    }
    send() {
      const emit = (e) => this.emit("message", JSON.stringify(e));
      emit({ type: "response.created", response: { id: "r" } });
      emit({
        type: "response.output_item.added",
        item: {
          type: "custom_tool_call",
          name: "desktop",
          id: "tool",
          call_id: "c",
        },
      });
      emit({
        type: "response.custom_tool_call_input.delta",
        item_id: "tool",
        delta: "cle",
      });
      emit({
        type: "response.custom_tool_call_input.delta",
        item_id: "tool",
        delta: "ar\nclick",
      });
      setImmediate(() => this.emit("close"));
    }
    terminate() {}
  }
  pilot.wire = new Transport("test", {
    Socket,
    request() {
      http++;
    },
  });
  await pilot.ask("task");
  assert.equal(http, 0);
  assert.deepEqual(ctx.events, [["clear"]]);
  assert.match(messages[0], /Paused/);
  assert(pilot.log[0].interrupted);
});

test("Windows can act on a mixed follow-up after a completed task, a question and a paused task", async () => {
  const update = "wait, 现在应该打开 wegame，看看我游戏有没有需要更新的";
  for (const paused of [false, true]) {
    const f = setup([
      batch(1, 'done "done"'),
      {
        status: "completed",
        output: [{ type: "message", content: [{ text: "Chrome" }] }],
      },
      batch(3, "press tab"),
      batch(4, 'done "checked"'),
    ]);
    f.pilot.env.platform = "win32";
    f.pilot.c.askUser = assert.fail;
    const choices = [],
      intents = [];
    const send = f.pilot.wire.send;
    f.pilot.env.trace = (row) => intents.push(row.intent);
    f.pilot.wire.send = (...args) => {
      choices.push(args[0].tool_choice);
      return send(...args);
    };
    await f.pilot.ask("打开浏览器");
    if (paused) {
      f.pilot.pending = true;
      f.pilot.goal = "整理页面";
    }
    await f.pilot.ask("当前页面是什么？");
    await f.pilot.ask(update);
    assert.deepEqual(choices, [undefined, undefined, undefined, undefined]);
    assert.equal(intents[1], paused ? "redirect" : "task");
    assert.equal(intents.at(-1), paused ? "redirect" : "task");
    const context = JSON.parse(f.requests[2][1][0].content);
    assert.equal(
      context.request,
      paused ? "整理页面\nUser update: " + update : update,
    );
    assert.deepEqual(f.ctx.events, [["key", "tab"]]);
    assert.equal(f.frames(), 4);
    assert.deepEqual(f.errors, []);
  }
});
test("Windows keeps the desktop tool available for every phrasing and a follow-up after completion", async () => {
  const inputs = [
    "当前页面是什么？",
    "说标题就行",
    "为什么无法操作？",
    "你刚才看到了什么？",
    "有没有要更新的？",
    "继续",
  ];
  const f = setup([]);
  f.pilot.env.platform = "win32";
  f.pilot.c.askUser = assert.fail;
  let calls = 0;
  f.pilot.wire.send = async (
    base,
    items,
    snapshot,
    signal,
    times,
    status,
    stream,
  ) => {
    assert.equal(base.tool_choice, undefined);
    assert.equal(base.allowQuestions, true);
    assert(stream);
    assert.doesNotMatch(base.instructions, /read-only conversation/);
    const checkpoint = JSON.parse(snapshot()[0].content);
    assert.equal(checkpoint.request, inputs[calls++]);
    assert(!checkpoint.pausedGoal);
    return {
      status: "completed",
      output: [{ type: "message", content: [{ text: "回答" }] }],
    };
  };
  for (const input of inputs) await f.pilot.ask(input);
  assert.deepEqual(f.errors, []);
  assert.equal(calls, inputs.length);
  assert.deepEqual(f.ctx.events, []);
});
test("macOS read-only questions during interruption cannot run tool output or replace the goal", async () => {
  const { pilot, ctx, messages } = setup([]);
  pilot.env.platform = "darwin";
  pilot.pending = true;
  pilot.goal = "task";
  pilot.env.wire.send = async (
    base,
    items,
    snapshot,
    signal,
    times,
    status,
    stream,
  ) => {
    assert.equal(base.tool_choice, "none");
    assert.equal(stream, undefined);
    return batch(1, "click");
  };
  await pilot.ask("你看到了什么？");
  assert.deepEqual(ctx.events, []);
  assert.match(messages[0], /still paused/);
  assert.equal(pilot.goal, "task");
  assert(pilot.pending);
});
test("microphone keeps local capture open; only an actual visual request sends onset and current frame", async () => {
  const f = setup([batch(1, 'done "ok"'), batch(2, 'done "ok"')]);
  let stopped = 0,
    frames = 0;
  const cap = f.pilot.env.capture;
  cap.stop = () => stopped++;
  cap.frame = async () => ({
    meta: { frameTime: performance.now() },
    images: ["image" + ++frames],
  });
  f.pilot.listen();
  assert.equal(frames, 0);
  f.pilot.speaking();
  await Promise.resolve();
  assert.equal(f.requests.length, 0);
  f.pilot.env.voiceMetrics = {
    start: performance.now(),
    end: performance.now(),
    endpointMs: 300,
  };
  await f.pilot.ask("read here");
  const imgs = (i) =>
    f.requests[i][1][1].content
      .filter((p) => p.type === "input_image")
      .map((p) => p.image_url);
  assert.deepEqual(imgs(0), ["image1", "image2"]);
  assert.equal(stopped, 0);
  f.pilot.speaking();
  f.pilot.pause();
  await Promise.resolve();
  await f.pilot.ask("what did I say?");
  assert.deepEqual(imgs(1), ["image4"]);
  assert.match(f.requests[1][1][0].content, /read here/);
  assert(!JSON.stringify(summary()).includes("image1"));
  f.pilot.close();
  assert.equal(stopped, 1);
});
test("dialogue retains recent exchanges and bounded older excerpts only for this session", () => {
  const { Memory, size } = require("../app/pilot/memory");
  const m = new Memory();
  for (let i = 0; i < 50; i++) m.add("request" + i, "answer" + i);
  assert.equal(m.turns.length, 30);
  assert.equal(m.turns[0].request, "request20");
  assert(m.summary.length);
  assert.equal(m.messages().at(-1).content, "answer49");
  for (let i = 0; i < 20; i++) m.add("问题".repeat(2000), "answer".repeat(500));
  assert(size(m.turns) + size(m.summary) <= 16000);
  m.clear();
  assert.equal(m.context(), undefined);
  assert.deepEqual(m.messages(), []);
});
test("provisional speech holds an input, a transient releases it and barge-in cancels it", async () => {
  const f = setup([]);
  const controller = new AbortController();
  const send = () =>
    execute(parse("press enter"), f.pilot.controls(), controller.signal, {
      completed: 0,
    });
  f.pilot.candidate(1);
  const first = send();
  assert.equal(f.ctx.events.length, 0);
  f.pilot.candidate(0);
  await first;
  assert.equal(f.ctx.events.length, 1);
  f.pilot.candidate(1);
  const second = send();
  controller.abort();
  await assert.rejects(second);
  assert.equal(f.ctx.events.length, 1);
});

test("Smart ignores a small bump during inference and keeps the original target", async () => {
  const ctx = env();
  ctx.mode = "smart";
  ctx.motion = require("../app/input-guard").watchMovement("smart");
  ctx.motion(ctx.point());
  ctx.driver.move({ x: 60, y: 20 });
  ctx.events.length = 0;
  ctx.motion(ctx.point());
  const task = run("scroll 50\nclick", ctx);
  await new Promise((resolve) => setTimeout(resolve, 35));
  assert.deepEqual(
    ctx.events,
    process.platform === "win32"
      ? [
          ["move", 20, 20, false],
          ["scroll", 50, 0],
        ]
      : [],
  );
  await task;
  assert.deepEqual(ctx.events, [
    ["move", 20, 20, false],
    ["scroll", 50, 0],
    ["click", 20, 20, "left", 1],
  ]);
});

test("Smart corrects a bump after moving and clicks the model target only once", async () => {
  const ctx = env();
  ctx.mode = "smart";
  const move = ctx.driver.move;
  let bumped = false;
  ctx.driver.move = (p, down) => {
    move(p, down);
    if (!bumped) {
      bumped = true;
      move({ x: p.x + 30, y: p.y }, false);
    }
  };
  await run("click 230,200", ctx);
  assert.deepEqual(ctx.point(), { x: 230, y: 200 });
  assert.deepEqual(
    ctx.events.filter((e) => e[0] === "click"),
    [["click", 230, 200, "left", 1]],
  );
});

test("Cancellation during Smart movement handling stops remaining actions", async () => {
  const ctx = env(),
    ac = new AbortController();
  ctx.mode = "smart";
  ctx.motion = require("../app/input-guard").watchMovement("smart");
  if (process.platform === "win32") ctx.motion(ctx.point());
  ctx.motion({ x: 60, y: 20 });
  const task = run("click\npress enter", ctx, ac);
  setTimeout(() => ac.abort(), 25);
  await assert.rejects(task, { name: "AbortError" });
  assert.deepEqual(
    ctx.events,
    process.platform === "win32" ? [["click", 20, 20, "left", 1]] : [],
  );
});

test("Smart immediately releases a held drag or modifier on drift", async () => {
  for (const [command, kind] of [
    ["down\nmove 30,40\nup", "down"],
    ["keydown shift\nmove 30,40\nkeyup shift", "shift"],
  ]) {
    const ctx = env();
    ctx.mode = "smart";
    const point = ctx.point;
    ctx.point = () => (ctx.events.length ? { x: 30, y: 20 } : point());
    await assert.rejects(run(command, ctx), /Pointer moved/);
    assert.deepEqual(ctx.events, [
      [kind, true],
      [kind, false],
    ]);
  }
});

test("A click between Tab and the next check prevents Enter after the click lookback expires", async () => {
  const ctx = env();
  ctx.mode = "smart";
  let clicks = 0;
  ctx.driver.clickCount = () => clicks;
  // The next check is 40 ms later, outside the 35 ms recent-click window.
  ctx.driver.physicalClick = () => false;
  ctx.driver.press = (key) => {
    ctx.events.push(["key", key]);
    if (key === "tab") {
      clicks++;
      ctx.driver.move({ x: 45, y: 20 }, false);
    }
  };
  const receipt = { completed: 0 };
  await assert.rejects(
    run("press tab\npress enter", ctx, undefined, receipt),
    /Mouse click detected/,
  );
  assert.equal(receipt.completed, 1);
  assert.deepEqual(ctx.events, [
    ["key", "tab"],
    ["move", 45, 20, false],
  ]);
});

test("Smart rechecks the Windows foreground during a bump before moving or clicking", async () => {
  const ctx = env();
  ctx.mode = "smart";
  ctx.motion = require("../app/input-guard").watchMovement("smart");
  ctx.motion({ x: 60, y: 20 });
  let checks = 0;
  ctx.checkTarget = () => {
    if (++checks === 2) throw Error("Selected window changed.");
  };
  ctx.driver.alignPhysical = assert.fail;
  await assert.rejects(
    run("click\npress enter", ctx),
    /Selected window changed/,
  );
  assert.equal(checks, 2);
  assert.deepEqual(ctx.events, []);
});

test("Windows hides the bar and verifies alignment before Smart pointer dispatch", async () => {
  for (const [command, event] of [
    ["click", "click"],
    ["scroll -25,10", "scroll"],
    ["drag 35,35 fast", "down"],
  ]) {
    const ctx = env();
    ctx.mode = "smart";
    ctx.beforePointer = () => {
      ctx.events.push(["park"]);
      return true;
    };
    ctx.driver.alignPhysical = () => ctx.events.push(["verified"]);
    await run(command, ctx);
    assert.deepEqual(
      ctx.events.slice(0, 3).map(([name]) => name),
      ["park", "verified", event],
    );
  }
});

test("Autonomous Pilot replans from a fresh display without replaying the first key", async () => {
  const f = setup([
    batch(1, "press tab\npress enter"),
    batch(2, 'done "updated"'),
  ]);
  let revision = 0;
  f.pilot.env.displayRevision = () => revision;
  f.ctx.mode = "autonomous";
  f.ctx.driver.press = (key) => {
    f.ctx.events.push(key);
    revision++;
  };
  await f.pilot.ask("focus next");
  assert.deepEqual(f.errors, []);
  assert.deepEqual(f.messages, ["updated"]);
  assert.deepEqual(f.ctx.events, ["tab"]);
  assert.equal(f.frames(), 2);
  const checkpoint = JSON.parse(f.requests[1][1][0].content);
  assert.equal(checkpoint.history[0].completed, 1);
  assert.match(checkpoint.history[0].error, /Display changed/);
});
test("Display changes discard obsolete streamed pointer actions and still allow the next request", async () => {
  const f = setup([]);
  let revision = 0,
    sends = 0;
  f.pilot.env.displayRevision = () => revision;
  f.ctx.mode = "autonomous";
  f.pilot.wire.send = async (...args) => {
    if (++sends > 1) return batch(2, 'done "ok"');
    const stream = args.at(-1);
    revision++;
    stream.feed("id1", "scroll -20,0\nclick");
    await stream.queue;
    return batch(1, "scroll -20,0\nclick");
  };
  await f.pilot.ask("task");
  assert.deepEqual(f.ctx.events, []);
  assert.deepEqual(f.errors, []);
  assert.deepEqual(f.messages, ["ok"]);
  assert.equal(f.frames(), 2);
});
test("Autonomous Pilot still releases buttons and modifiers on a stale frame", async () => {
  const { Reobserve } = require("../app/input-guard");
  const ctx = env();
  ctx.mode = "autonomous";
  ctx.checkTarget = () => {
    if (ctx.events.length >= 2) throw new Reobserve();
  };
  await assert.rejects(
    run("keydown shift\ndown\nmove 500,500\nup\nkeyup shift", ctx),
    Reobserve,
  );
  assert.deepEqual(ctx.events, [
    ["shift", true],
    ["down", true],
    ["down", false],
    ["shift", false],
  ]);
});

test("Autonomous Pilot detects physical takeover between Tab and Enter", async () => {
  for (const kind of ["motion", "button", "keyboard"]) {
    const ctx = env();
    ctx.mode = "autonomous";
    let clicks = 0,
      typing = false;
    ctx.driver.clickCount = () => clicks;
    ctx.taken = () => typing && "Paused · Keyboard input detected";
    ctx.driver.press = (key) => {
      ctx.events.push(key);
      if (kind === "button") clicks++;
      if (kind === "keyboard") typing = true;
    };
    const read = ctx.point;
    ctx.point = () =>
      kind === "motion" && ctx.events.length ? { x: 140, y: 20 } : read();
    await assert.rejects(
      run("press tab\npress enter", ctx),
      /Pointer moved|Mouse click|Keyboard input/,
    );
    assert.deepEqual(ctx.events, ["tab"]);
  }
});

test("a posted macOS move can finish late, but never masks takeover or cancellation", async () => {
  for (const event of [
    "arrival",
    "motion",
    "click",
    "key",
    "cancel",
    "display",
    "sync",
  ]) {
    const ctx = env();
    const ac = new AbortController();
    ctx.postedMoves = event !== "sync";
    let target,
      reads = 0;
    const original = ctx.point();
    ctx.driver.move = (p) => {
      target = p;
    };
    ctx.point = () => {
      if (!target || ++reads === 1) return original;
      if (event === "cancel") ac.abort();
      if (event === "motion") return { x: 500, y: 200 };
      return target;
    };
    ctx.driver.clickCount = () => Number(event === "click" && reads >= 2);
    ctx.taken = () => event === "key" && reads >= 2 && "Keyboard input";
    ctx.checkTarget = () => {
      if (event === "display" && reads >= 2) throw Error("Display changed");
    };
    const task = run("click 900,800", ctx, ac);
    if (event === "arrival") {
      await task;
      assert.deepEqual(ctx.events, [["click", 900, 800, "left", 1]]);
    } else {
      const reasons = {
        motion: /Pointer moved/,
        click: /Mouse click/,
        key: /Keyboard input/,
        cancel: { name: "AbortError" },
        display: /Display changed/,
        sync: /Pointer moved/,
      };
      await assert.rejects(task, reasons[event]);
      assert.deepEqual(ctx.events, []);
    }
  }
});

test("returning to the starting point after a posted move lands still stops the click", async () => {
  const ctx = env();
  ctx.postedMoves = true;
  const start = ctx.point();
  const point = ctx.point;
  let samples = 0;
  ctx.point = () => {
    if (!ctx.events.length) return start;
    return ++samples === 2 ? point() : start;
  };
  await assert.rejects(run("click 900,800", ctx), /Pointer moved/);
  assert.equal(samples, 3);
  assert.deepEqual(ctx.events, [["move", 900, 800, false]]);
});

const { DeepSeekTransport } = require("../app/deepseek");
function deepSeekFixture() {
  const f = setup([]);
  f.pilot.c.model = "deepseek-flash";
  const requests = [];
  const { promise, resolve } = Promise.withResolvers();
  const response = new Response(
    new ReadableStream({
      start(controller) {
        resolve((fragment, first = false, finish = false) => {
          const tool = {
            index: 0,
            ...(first && { type: "function", id: "move-1" }),
            function: {
              ...(first && { name: "desktop" }),
              arguments: fragment,
            },
          };
          const choice = {
            index: 0,
            delta: { tool_calls: [tool] },
            finish_reason: finish ? "tool_calls" : null,
          };
          controller.enqueue(
            Buffer.from(
              "data: " + JSON.stringify({ choices: [choice] }) + "\n\n",
            ),
          );
          if (finish) {
            controller.enqueue(
              Buffer.from(
                'data: {"choices":[],"usage":{"total_tokens":130}}\n\ndata: [DONE]\n\n',
              ),
            );
            controller.close();
          }
        });
      },
    }),
    { headers: { "Content-Type": "text/event-stream" } },
  );
  f.pilot.wire = new DeepSeekTransport("test-ds", async (url, init) => {
    assert.equal(url, "https://api.deepseek.com/chat/completions");
    assert.equal(init.headers.Authorization, "Bearer test-ds");
    requests.push(JSON.parse(init.body));
    if (requests.length === 1) return response;
    return Response.json({ choices: [{ message: { content: "done" } }] });
  });
  return { ...f, sent: requests, push: promise };
}
test("DeepSeek Pilot streams complete allowed lines, holds keys and resumes after a new frame", async () => {
  const f = deepSeekFixture();
  Object.assign(f.pilot.env, {
    platform: "win32",
    controlHints: async () => [["Button", 401, 312]],
  });
  const run = f.pilot.ask("start");
  const push = await f.push;
  push('{"commands":"clear\\', true);
  await new Promise(setImmediate);
  assert.deepEqual(f.ctx.events, []);
  push("npress enter\\n");
  await new Promise(setImmediate);
  assert.deepEqual(f.ctx.events, [["clear"]]);
  push('observe"}', false, true);
  await run;
  assert.deepEqual(f.errors, []);
  assert.deepEqual(f.ctx.events, [["clear"], ["key", "enter"]]);
  assert.equal(f.sent.length, 2);
  assert.equal(f.sent[0].stream, true);
  assert.equal(f.sent[0].tools[0].function.name, "desktop");
  assert.deepEqual(
    JSON.parse(f.sent[0].messages.at(-1).content[0].text).controlCenters,
    [["Button", 401, 312]],
  );
  assert.equal(f.sent[0].model, "deepseek-flash");
  assert.deepEqual(f.sent[0].thinking, { type: "disabled" });
  assert.equal(f.sent[0].messages.at(-1).content.at(-1).type, "image_url");
  assert.equal(
    JSON.parse(f.sent[1].messages[1].content).history[0].completed,
    3,
  );
  assert.deepEqual(f.messages, ["done"]);
});
test("Windows Beta waits for the full reading before scrolling away, including on interruption", async () => {
  for (const interrupt of [true, false]) {
    const f = deepSeekFixture();
    Object.assign(f.pilot.env, { platform: "win32", beta: true });
    f.pilot.wire.enableObservations();
    const run = f.pilot.ask("Read this heading before scrolling");
    const push = await f.push;
    push('{"commands":"scroll -600\\nobserve","observation":"Display', true);
    await new Promise(setImmediate);
    const beforeReading = [...f.ctx.events];
    if (interrupt) f.pilot.pause();
    else push(' settings"}', false, true);
    await run;
    assert.deepEqual(beforeReading, []);
    if (interrupt) await f.pilot.ask("继续");
    const state = JSON.parse(f.sent[1].messages[1].content);
    assert.deepEqual(f.ctx.events, interrupt ? [] : [["scroll", -600, 0]]);
    assert.deepEqual(
      state.screenObservations,
      interrupt
        ? undefined
        : [{ frame: 1, revision: 0, value: "Display settings" }],
    );
    assert.deepEqual(f.errors, []);
  }
});
test("DeepSeek Pilot preview never sends streamed inputs", async () => {
  const f = deepSeekFixture();
  f.pilot.env.preview = () => true;
  const run = f.pilot.ask("preview");
  (await f.push)(
    JSON.stringify({ commands: "scroll 50\npress enter" }),
    true,
    true,
  );
  await run;
  assert.deepEqual(f.ctx.events, []);
  assert.match(f.messages[0], /Preview/);
});
test("DeepSeek Pilot barge-in aborts the active SSE reader and keeps the receipt for resume", async () => {
  const f = deepSeekFixture();
  const run = f.pilot.ask("start");
  (await f.push)('{"commands":"clear\\npress enter', true);
  await new Promise(setImmediate);
  f.pilot.pause();
  await run;
  assert.deepEqual(f.ctx.events, [["clear"]]);
  assert.equal(f.pilot.log[0].interrupted, true);
  await f.pilot.ask("继续");
  const progress = JSON.parse(f.sent[1].messages[1].content);
  assert.equal(progress.request, "start");
  assert.equal(progress.history[0].completed, 1);
  assert.deepEqual(f.errors, []);
});
test("DeepSeek Pilot rejects tool downgrade and keeps plain text inert", async () => {
  for (const reject of [false, true]) {
    const f = setup([]);
    let n = 0;
    f.pilot.wire = new DeepSeekTransport("test", async () => {
      n++;
      return reject
        ? Response.json({ error: { param: "tools" } }, { status: 400 })
        : Response.json({ choices: [{ message: { content: "press enter" } }] });
    });
    await f.pilot.ask("task");
    assert.equal(n, 1);
    assert.deepEqual(f.ctx.events, []);
    if (reject) assert.match(f.errors[0], /DeepSeek returned 400/);
    else assert.deepEqual(f.messages, ["press enter"]);
  }
});
test("Pilot feeds the failed line back through both transports and runs the corrected action once", async () => {
  const f = setup([
    batch(1, "scroll down"),
    batch(2, "scroll down 2"),
    batch(3, "scroll -500"),
    batch(4, 'done "ok"'),
  ]);
  f.pilot.env.correctionLimit = 3;
  await f.pilot.ask("scroll down");
  assert.deepEqual(f.errors, []);
  const [item, checkpoint] = f.requests[1];
  assert.match(item[0].output, /line 1.*scroll down.*scroll -500/);
  assert.equal(
    JSON.parse(checkpoint[0].content).history.at(-1).error,
    item[0].output,
  );
  assert.deepEqual(f.ctx.events, [["scroll", -500, 0]]);
});
test("Terra and Flash recover malformed desktop arguments, then stop after three corrections", async () => {
  const {
    DeepSeekTransport,
    terraModel,
    gatewayModel,
  } = require("../app/deepseek");
  for (const model of [terraModel, gatewayModel]) {
    const f = setup([]),
      requests = [];
    f.pilot.env.correctionLimit = 3;
    f.pilot.wire = new DeepSeekTransport(
      "fixture",
      async (url, init) => {
        const body = JSON.parse(init.body);
        requests.push(body);
        assert.equal(body.model, model);
        assert.equal(body.tools[0].function.name, "desktop");
        const args =
          requests.length === 1
            ? "{"
            : JSON.stringify({ commands: "scroll down" });
        return Response.json({
          choices: [
            {
              message: {
                tool_calls: [
                  {
                    id: "c" + requests.length,
                    type: "function",
                    function: { name: "desktop", arguments: args },
                  },
                ],
              },
            },
          ],
        });
      },
      true,
      model,
    );
    await f.pilot.ask("scroll");
    assert.equal(requests.length, 4);
    assert.match(requests[1].messages[1].content, /Invalid desktop arguments/);
    assert.match(requests[2].messages[1].content, /scroll down/);
    assert.equal(f.errors.length, 1);
    assert.deepEqual(f.ctx.events, []);
  }
});

test("Pilot sends the same normalized grid for speech onset, fresh frames and detail crops", async () => {
  const primary = { id: 42, bounds: { x: 0, y: 0, width: 1728, height: 1117 } };
  const second = {
    id: 84,
    bounds: { x: -1600, y: 0, width: 1600, height: 900 },
  };
  let pointer = { x: -800, y: 450 };
  const capture = new Capture({
    api: null,
    screen: {
      getAllDisplays: () => [primary, second],
      getPrimaryDisplay: () => primary,
      getCursorScreenPoint: () => pointer,
    },
  });
  capture.image = async () => ({
    url: "data:image/jpeg;base64,AA",
    age: 0,
    encode: 0,
    source: "fake",
  });
  capture.select(2);
  const onset = await capture.frame(null, new AbortController().signal);
  assert.deepEqual(onset.meta.cursor, [500, 500]);
  assert.deepEqual(onset.meta.displays, [1, 2]);
  assert.equal(onset.meta.display, 2);
  assert.deepEqual(
    location(parse("click 500,500")[0], pointer, second.bounds),
    pointer,
  );
  pointer = { x: 40, y: 20 };
  const detail = await capture.frame(
    { x: 200, y: 500, w: 400, h: 250 },
    new AbortController().signal,
  );
  assert.equal(detail.meta.cursor, null);
  assert.deepEqual(detail.meta.crop, [200, 500, 400, 250]);
  assert.equal(detail.images.length, 2);
  assert.throws(() => parse("click 900,1110"), /Invalid command/);
  const f = setup([]);
  f.pilot.env.capture = capture;
  f.pilot.screen = 2;
  f.pilot.env.voiceMetrics = { start: 0, end: 1, endpointMs: 1 };
  f.pilot.speechFrame = onset;
  let req;
  f.pilot.wire = new DeepSeekTransport("fixture", async (_, opts) => {
    req = JSON.parse(opts.body);
    return Response.json({ choices: [{ message: { content: "ok" } }] });
  });
  await f.pilot.ask("describe");
  assert.deepEqual(f.errors, []);
  const system = req.messages[0].content;
  assert.match(system, /normalized_1000/);
  assert.match(system, /0\.\.1000/);
  assert.match(system, /click 800,900/);
  assert.equal(req.tools[0].function.name, "desktop");
  const frames = req.messages
    .at(-1)
    .content.filter((p) => p.type === "text")
    .map((p) => JSON.parse(p.text));
  assert.equal(frames.length, 2);
  for (const meta of frames) {
    assert.deepEqual(meta.displays, [1, 2]);
    assert.equal(meta.coordinate_system, "normalized_1000");
    assert(!("screens" in meta));
    assert(!("width" in meta || "height" in meta));
  }
  assert.deepEqual(
    frames.map((m) => m.cursor),
    [[500, 500], null],
  );
});
test("Clearing Pilot session data releases memory, receipts, references and usage stats", async () => {
  const f = setup([batch(1, 'done "ok"')]);
  await f.pilot.ask("test");
  assert(f.pilot.memory.context());
  assert(f.pilot.log.length);
  assert(summary().length);
  f.pilot.speechFrame = { images: ["fake"] };
  f.pilot.close();
  require("../app/pilot/session").clearStats();
  assert.equal(f.pilot.memory.context(), undefined);
  assert.equal(f.pilot.speechFrame, null);
  assert.equal(f.pilot.goal, "");
  assert(!f.pilot.pending);
  assert.deepEqual(f.pilot.log, []);
  assert.deepEqual(summary(), []);
});

const questionCall = (id) => ({
  status: "completed",
  output: [
    {
      type: "function_call",
      name: "ask_user",
      call_id: id,
      arguments: JSON.stringify({
        question: "桌面还是下载？",
        options: ["桌面", "下载"],
      }),
    },
  ],
});
test("Pilot tags factual replies after clarification for narration in both text and done form", async () => {
  for (const plain of [true, false]) {
    const answer = "她目前在上海任教。";
    const output = plain
      ? {
          status: "completed",
          output: [
            {
              type: "message",
              role: "assistant",
              content: [{ type: "output_text", text: answer }],
            },
          ],
        }
      : batch(2, "done " + JSON.stringify(answer));
    const f = setup([questionCall("q1"), output]);
    const replies = [];
    f.pilot.c.done = (text, details) => replies.push({ text, details });
    f.pilot.c.askUser = async () => "是的";
    await f.pilot.ask("帮我查一下这位作者的任教城市");
    assert.deepEqual(f.errors, []);
    assert.deepEqual(replies, [{ text: answer, details: { kind: "answer" } }]);
    assert.deepEqual(f.ctx.events, []);
  }
});
test("Pilot narrates plain answers and keeps completed action batches silent", async () => {
  const direct = setup([batch(1, 'done "这是页面上的说明。"')]);
  const answers = [];
  direct.pilot.c.done = (text, details) => answers.push({ text, details });
  await direct.pilot.ask("页面细节");
  assert.deepEqual(answers, [
    { text: "这是页面上的说明。", details: { kind: "answer" } },
  ]);

  const acted = setup([batch(1, 'type "draft"'), batch(2, 'done "已保存"')]);
  const results = [];
  acted.pilot.c.done = (text, details) => results.push({ text, details });
  await acted.pilot.ask("输入 draft 并保存");
  assert.deepEqual(results, [{ text: "已保存", details: { kind: "result" } }]);
});
test("model questions pause without completing the task and resume from action receipts with a fresh frame", async () => {
  const f = setup([
    batch(1, 'type "draft"'),
    questionCall("q1"),
    batch(3, 'done "已保存"'),
  ]);
  const { Questions } = require("../app/questions");
  let asked;
  const ready = new Promise((resolve) => {
    asked = resolve;
  });
  const questions = new Questions((value) => {
    if (value) asked();
  });
  f.pilot.c.askUser = (value, signal) => questions.ask(value, signal);
  const task = f.pilot.ask("保存文件");
  await ready;
  assert.equal(f.requests.length, 2);
  assert.deepEqual(f.messages, []);
  assert(f.pilot.pending);
  assert.equal(f.pilot.goal, "保存文件");
  assert.deepEqual(f.ctx.events, [["type", "draft"]]);
  questions.answer("下载");
  await task;
  assert.deepEqual(f.errors, []);
  assert.deepEqual(f.messages, ["已保存"]);
  assert.equal(f.frames(), 3);
  assert.deepEqual(f.ctx.events, [["type", "draft"]]);
  const continuation = f.requests[2];
  assert.match(JSON.stringify(continuation), /下载/);
  assert.match(JSON.stringify(continuation), /保存文件/);
  assert.match(JSON.stringify(continuation), /draft/);
  assert.equal(f.pilot.pending, false);
});
test("Windows keeps the answer and completed inputs if interrupted immediately after confirmation", async () => {
  const f = setup([batch(1, 'type "first"'), batch(2, 'done "确认打开吗？"')]);
  f.pilot.env.platform = "win32";
  f.pilot.c.askUser = async () => {
    f.pilot.env.prepare = () => f.pilot.pause();
    return "确认";
  };
  await f.pilot.ask("打开网易邮箱");
  assert.deepEqual(f.ctx.events, [["type", "first"]]);
  const saved = f.pilot.suspendedTask();
  assert.doesNotMatch(JSON.stringify(saved), /base64|image_url/);
  f.pilot.close();
  const g = setup([batch(3, 'done "已打开"')]);
  g.pilot.env.platform = "win32";
  g.pilot.restoreTask(saved);
  await g.pilot.ask("继续吧");
  assert.deepEqual(g.errors, []);
  const next = JSON.parse(g.requests[0][1][0].content);
  assert.equal(next.request, "打开网易邮箱");
  assert.equal(next.history[0].completed, 1);
  assert.equal(next.history.at(-1).userAnswer, "确认");
  assert.deepEqual(g.ctx.events, []);
  assert.equal(g.pilot.memory.turns.at(-1).request, next.request);
  assert.equal(g.pilot.suspendedTask(), undefined);
  await g.pilot.ask("确认");
  assert.equal(g.frames(), 1);
});
test("Windows gives an identical confirmation one replan, then pauses without auto-approving", async () => {
  const f = setup([1, 2, 3].map((id) => batch(id, 'done "确认继续吗？"')));
  f.pilot.env.platform = "win32";
  let asked = 0;
  f.pilot.c.askUser = async () => {
    asked++;
    return "确认";
  };
  await f.pilot.ask("打开网易邮箱");
  assert.equal(asked, 1);
  assert.equal(f.requests.length, 3);
  assert.match(f.messages.at(-1), /repeated an answered question/);
  assert(f.pilot.pending);
  assert.deepEqual(f.ctx.events, []);
  await f.pilot.ask("取消");
  assert.equal(f.pilot.suspendedTask(), undefined);
});
test("Windows still asks for a new choice after receiving an answer", async () => {
  const f = setup([
    batch(1, 'done "确认继续吗？"'),
    questionCall("q2"),
    batch(3, 'done "ok"'),
  ]);
  f.pilot.env.platform = "win32";
  const answers = ["确认", "桌面"];
  f.pilot.c.askUser = async () => answers.shift();
  await f.pilot.ask("整理文档");
  assert.deepEqual(answers, []);
  assert.deepEqual(f.messages, ["ok"]);
});
test("cancelling during a model question cannot execute remaining actions", async () => {
  const f = setup([questionCall("q"), batch(2, 'type "must not run"')]);
  let asked;
  const ready = new Promise((resolve) => {
    asked = resolve;
  });
  const { Questions } = require("../app/questions");
  const questions = new Questions((value) => {
    if (value) asked();
  });
  f.pilot.c.askUser = (value, signal) => questions.ask(value, signal);
  const task = f.pilot.ask("保存文件");
  await ready;
  f.pilot.close();
  await task;
  assert.equal(questions.answer("下载"), false);
  assert.deepEqual(f.ctx.events, []);
  assert.equal(f.requests.length, 1);
});

test(
  "plain answers and done commands that ask a direct question retain the task until answered",
  { timeout: 3000 },
  async () => {
    const text = "可以按年份筛选，也可以重新搜索。你想用哪种方式？";
    for (const response of [
      {
        status: "completed",
        output: [{ type: "message", content: [{ type: "output_text", text }] }],
      },
      batch(2, "done " + JSON.stringify(text)),
    ]) {
      const f = setup([
        batch(1, 'type "draft"'),
        response,
        batch(3, 'done "已完成"'),
      ]);
      const { Questions } = require("../app/questions");
      let asked;
      const ready = new Promise((resolve) => {
        asked = resolve;
      });
      const questions = new Questions((value) => {
        if (value) asked();
      });
      f.pilot.c.askUser = (value, signal) => questions.ask(value, signal);
      const task = f.pilot.ask("整理作者论文");
      await ready;
      assert.equal(questions.pending.question, text);
      assert.equal(f.requests.length, 2);
      assert.deepEqual(f.messages, []);
      questions.answer("重新搜索");
      await task;
      assert.deepEqual(f.errors, []);
      assert.deepEqual(f.messages, ["已完成"]);
      assert.deepEqual(f.ctx.events, [["type", "draft"]]);
      assert.equal(f.frames(), 3);
      assert.match(JSON.stringify(f.requests[2]), /整理作者论文/);
      assert.match(JSON.stringify(f.requests[2]), /重新搜索/);
      assert.match(JSON.stringify(f.requests[2]), /draft/);
    }
  },
);

test("A macOS spoken title correction keeps the existing answer but has no desktop tools", async () => {
  const answer = {
    status: "completed",
    output: [
      {
        type: "message",
        content: [{ text: "标题是视觉助手，文中讨论语音交互。" }],
      },
    ],
  };
  const f = setup([answer, batch(42, "click 10,20")]);
  f.pilot.env.platform = "darwin";
  f.pilot.c.askUser = assert.fail;
  f.pilot.c.macShortcuts = "Spotlight=alt+space, Raycast=cmd+space";
  const bases = [];
  const send = f.pilot.wire.send;
  f.pilot.wire.send = async (...args) => {
    bases.push(args[0]);
    return send(...args);
  };
  await f.pilot.ask("看一下这篇文章");
  await f.pilot.ask("说标题就行");
  assert.match(bases[0].instructions, /Raycast=cmd\+space/);
  assert.equal(bases[1].tool_choice, "none");
  assert.equal(bases[1].allowQuestions, undefined);
  assert.match(JSON.stringify(f.requests[1]), /标题是视觉助手/);
  assert.deepEqual(f.ctx.events, []);
  assert.equal(f.pilot.pending, false);
});
