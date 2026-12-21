require("./fixtures/catalog.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { validate, local } = require("../app/commands");
const Live = require("../app/realtime");
class Socket extends EventEmitter {
  readyState = 0;
  sent = [];
  open() {
    this.readyState = 1;
    this.emit("open");
  }
  close() {
    this.readyState = 3;
  }
  send(str) {
    this.sent.push(JSON.parse(str));
  }
}
const frame = "data:image/jpeg;base64,AA==";
function setup(overrides = {}) {
  const events = [];
  const client = new Live(
    "fake",
    {
      preferences: "",
      status: (s) => events.push(s),
      done: (s) => events.push(s),
      error: (s) => events.push(s),
      cancel: () => {},
      frame: async () => frame,
      act: async (steps) => events.push(steps),
      ...overrides,
    },
    Socket,
  );
  return { client, events, ws: client.ws };
}
const done = (turn, steps) => ({
  type: "response.done",
  response: {
    metadata: { turn: String(turn) },
    status: "completed",
    output: steps
      ? [
          {
            type: "function_call",
            name: "desktop",
            arguments: JSON.stringify({ steps }),
            call_id: "call1",
          },
        ]
      : [],
  },
});
test("fast path uses exact commands and preserves literal content", () => {
  assert.equal(local("Open my Calendar").text, "calendar");
  assert.equal(local("type Hi, AnyDive!").text, "Hi, AnyDive!");
  assert.equal(local("scroll up 200").dy, -200);
  assert.equal(local("open mail and find lunch"), undefined);
  assert.equal(local("open constructor"), undefined);
});
test("reject malformed actions before executing a batch", () => {
  for (const step of [
    { action: "shell" },
    { action: "open", text: "__proto__" },
    { action: "move", x: -1, y: 0 },
    { action: "click", x: 3 },
    { action: "box", x: 900, y: 30, w: 200, h: 5 },
    { action: "type", text: "" },
    { action: "scroll", dy: Infinity },
    { action: "record", seconds: 60 },
  ])
    assert.throws(() => validate([{ action: "click" }, step]));
  validate([local("screenshot"), local("record 3")]);
});
test("cold request queues behind configuration and batches feedback on same socket", async () => {
  const { client, events, ws } = setup();
  await client.ask("What is this?");
  ws.open();
  assert.deepEqual(
    ws.sent.map((s) => s.type),
    ["session.update", "conversation.item.create", "response.create"],
  );
  assert.equal(ws.sent[1].item.content[0].image_url, frame);
  await client.receive(done(1, [{ action: "click", x: 210, y: 400 }]));
  assert.equal(ws.sent[3].item.call_id, "call1");
  assert.equal(ws.sent[5].type, "response.create");
  await client.receive({
    type: "response.created",
    response: { id: "r", metadata: { turn: "1" } },
  });
  await client.receive({
    type: "response.output_text.delta",
    response_id: "r",
    delta: "Calendar opened",
  });
  await client.receive(done(1));
  assert.equal(events.at(-1), "Calendar opened");
});
test("Realtime sends a fresh hint with the initial and post-action images", async () => {
  const frames = ["first", "second"];
  const { client, ws } = setup({
    frame: async () => frames.shift(),
    observe: async (frame) => "controls for " + frame,
  });
  ws.open();
  await client.ask("look");
  await client.receive(done(1, [local("scroll down")]));
  assert.deepEqual(
    ws.sent
      .filter((e) => e.item?.type === "message")
      .map((e) => e.item.content),
    [
      [
        { type: "input_image", image_url: "first" },
        { type: "input_text", text: "controls for first" },
        { type: "input_text", text: "look" },
      ],
      [
        { type: "input_image", image_url: "second" },
        { type: "input_text", text: "controls for second" },
      ],
    ],
  );
});

test("Realtime never sends a superseded prompt after a delayed lookup", async () => {
  const late = Promise.withResolvers();
  let reads = 0;
  const { client, ws } = setup({
    observe: () => (++reads === 1 ? late.promise : ""),
  });
  ws.open();
  const first = client.ask("old request");
  await new Promise(setImmediate);
  assert.equal(reads, 1);
  await client.ask("replacement");
  const count = ws.sent.length;
  late.resolve("stale controls");
  await first;
  assert.equal(ws.sent.length, count);
  assert.deepEqual(ws.sent.at(-2).item.content, [
    { type: "input_image", image_url: frame },
    { type: "input_text", text: "replacement" },
  ]);
  assert.equal(ws.sent.at(-1).response.metadata.turn, "2");
});

test("Realtime observes only the committed speech preview and drops an interrupted lookup", async () => {
  for (const interrupt of [false, true]) {
    const late = Promise.withResolvers();
    const frames = ["initial", "latest"],
      observed = [];
    const { client, ws } = setup({
      frame: async () => frames.shift(),
      observe: (frame) => {
        observed.push(frame);
        return late.promise;
      },
    });
    ws.open();
    await client.receive({ type: "input_audio_buffer.speech_started" });
    clearTimeout(client.refresh);
    await client.prefetch(client.generation);
    assert.deepEqual(observed, []);
    const work = client.receive({ type: "input_audio_buffer.committed" });
    assert.deepEqual(observed, ["latest"]);
    assert.equal(ws.sent.at(-1).item.content[0].image_url, "latest");
    const count = ws.sent.length;
    if (interrupt) client.interrupt();
    late.resolve("latest controls");
    await work;
    if (interrupt) assert.equal(ws.sent.length, count);
    else {
      assert.deepEqual(ws.sent.at(-2).item.content, [
        { type: "input_text", text: "latest controls" },
      ]);
      assert.equal(ws.sent.at(-1).type, "response.create");
    }
  }
});

test("voice interruption cancels pending actions and drops stale results", async () => {
  const { client, ws, events } = setup();
  ws.open();
  await client.ask("first");
  client.audio(new Uint8Array([0, 0]));
  await client.receive({ type: "input_audio_buffer.speech_started" });
  assert.equal(ws.sent.at(-2).type, "response.cancel");
  assert.equal(ws.sent.at(-1).item.content[0].image_url, frame);
  await client.receive({ type: "input_audio_buffer.committed" });
  await client.receive(done(1, [{ action: "click", x: 150, y: 230 }]));
  assert(!events.some(Array.isArray));
  assert.equal(ws.sent.at(-1).type, "response.create");
});
test("interrupting a running batch does not end its replacement", async () => {
  let reject;
  const { client, ws } = setup({
    act: () => new Promise((_, r) => (reject = r)),
  });
  ws.open();
  await client.ask("first");
  const old = client.receive(done(1, [{ action: "click", x: 150, y: 230 }]));
  await client.ask("second");
  reject(Error("Cancelled"));
  await old;
  assert.equal(ws.sent.at(-1).response.metadata.turn, "2");
  assert(client.pending);
});
test("a typed correction supersedes speech even if the audio commit arrives late", async () => {
  const { client, ws } = setup();
  ws.open();
  await client.receive({ type: "input_audio_buffer.speech_started" });
  await client.ask("instead do this");
  const count = ws.sent.length;
  await client.receive({ type: "input_audio_buffer.committed" });
  assert.equal(ws.sent.length, count);
});
test("Realtime starts a completed call early and executes it only once", async () => {
  const { client, events, ws } = setup({ model: "gpt-realtime-2.1-mini" });
  ws.open();
  assert.equal(ws.sent[0].session.reasoning.effort, "low");
  await client.ask("test");
  await client.receive({
    type: "response.created",
    response: { id: "r", metadata: { turn: "1" } },
  });
  const end = done(1, [{ action: "click", x: 210, y: 400 }]);
  const item = { ...end.response.output[0], status: "completed" };
  const event = { type: "response.output_item.done", response_id: "r", item };
  await client.receive({ ...event, response_id: "old" });
  await client.receive({ ...event, item: { ...item, status: "incomplete" } });
  assert.equal(events.filter(Array.isArray).length, 0);
  await client.receive(event);
  assert.equal(events.filter(Array.isArray).length, 1);
  await client.receive(event);
  await client.receive(end);
  assert.equal(events.filter(Array.isArray).length, 1);
  assert.equal(ws.sent.filter((e) => e.item?.call_id === "call1").length, 1);
});
test("speech preview uploads only the first and latest distinct views", async () => {
  let n = 0;
  const { client, ws } = setup({ frame: async () => String(++n) });
  ws.open();
  await client.receive({ type: "input_audio_buffer.speech_started" });
  for (let i = 0; i < 2; i++) {
    clearTimeout(client.refresh);
    await client.prefetch(client.generation);
  }
  await client.receive({ type: "input_audio_buffer.committed" });
  assert.deepEqual(
    ws.sent.filter((e) => e.item).map((e) => e.item.content[0].image_url),
    ["1", "3"],
  );
  assert.equal(client.preview, null);
});
test("Realtime validates a whole completed group and rejects replayed tool IDs", async () => {
  const { client, ws, events } = setup();
  ws.open();
  await client.ask("inspect");
  const batch = done(1, [{ action: "scroll", dy: 100 }]);
  batch.response.output.push({ ...batch.response.output[0] });
  await assert.rejects(client.receive(batch), /Invalid Realtime/);
  assert.equal(events.filter(Array.isArray).length, 0);
  await client.ask("new request");
  const single = done(2, [{ action: "scroll", dy: 100 }]);
  await client.receive(single);
  await assert.rejects(client.receive(single), /Duplicate/);
  assert.equal(events.filter(Array.isArray).length, 1);
});
test("Realtime checks for replays from earlier rounds before running the rest of a group", async () => {
  for (const early of [false, true]) {
    const { client, ws, events } = setup();
    ws.open();
    await client.ask("inspect");
    const first = done(1, [local("scroll down")]);
    await client.receive(first);

    const next = done(1, [local("scroll up")]);
    next.response.id = "r2";
    await client.receive({
      type: "response.created",
      response: { id: "r2", metadata: { turn: "1" } },
    });
    const calls = next.response.output;
    calls[0].call_id = "call2";
    if (early) {
      await client.receive({
        type: "response.output_item.done",
        response_id: "r2",
        item: { ...calls[0], status: "completed" },
      });
      assert.equal(events.filter(Array.isArray).length, 2);
      calls.push({ ...calls[0], call_id: "call3" });
    }
    calls.push(first.response.output[0]);
    const sent = ws.sent.length;
    await assert.rejects(client.receive(next), /Duplicate/);
    assert.equal(events.filter(Array.isArray).length, early ? 2 : 1);
    assert.equal(ws.sent.length, sent);
  }
});
