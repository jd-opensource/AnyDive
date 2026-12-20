const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { setImmediate: tick } = require("node:timers/promises");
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

function setup(overrides = {}) {
  const errors = [];
  const done = [];
  const acted = [];
  const client = new Live(
    "fake",
    {
      preferences: "",
      status: () => {},
      done: (s) => done.push(s),
      error: (s) => errors.push(s),
      cancel: () => {},
      frame: async () => "data:image/jpeg;base64,AA==",
      act: async (steps) => {
        acted.push(steps);
      },
      ...overrides,
    },
    Socket,
  );
  return { client, ws: client.ws, errors, done, acted };
}

test("malformed WebSocket JSON calls error callback instead of throwing uncaught SyntaxError", () => {
  const { ws, errors } = setup();
  ws.open();
  assert.doesNotThrow(() => ws.emit("message", Buffer.from("{bad json")));
  assert.equal(errors.length, 1);
  assert.match(errors[0], /Invalid OpenAI Realtime message/);
  assert.equal(ws.readyState, 3);
});

test("closing before socket open discards queued frames and sends nothing on late open", async () => {
  const { client, ws } = setup();
  await client.ask("Hello");
  assert.ok(client.queue.length > 0);
  client.close();
  ws.open();
  assert.deepEqual(ws.sent, []);
});

test("interrupting a queued request sends neither the old screen nor a cancellation on open", async () => {
  const { client, ws, errors } = setup();
  await client.ask("first");
  client.interrupt();
  ws.open();
  assert.deepEqual(
    ws.sent.map((event) => event.type),
    ["session.update"],
  );
  assert.deepEqual(errors, []);
});

test("replacing a queued request keeps live audio and only the latest prompt, image and controls", async () => {
  const frames = ["first", "latest"];
  const { client, ws, errors } = setup({
    frame: async () => frames.shift(),
    observe: async (frame) => "controls for " + frame,
  });
  client.audio(Uint8Array.of(1, 2));
  await client.ask("first request");
  client.audio(Uint8Array.of(3, 4));
  await client.ask("replacement");
  ws.open();
  assert.deepEqual(
    ws.sent.map((event) => event.type),
    [
      "session.update",
      "input_audio_buffer.append",
      "input_audio_buffer.append",
      "conversation.item.create",
      "response.create",
    ],
  );
  assert.deepEqual(
    ws.sent.slice(1, 3).map((event) => event.audio),
    ["AQI=", "AwQ="],
  );
  assert.deepEqual(ws.sent[3].item.content, [
    { type: "input_image", image_url: "latest" },
    { type: "input_text", text: "controls for latest" },
    { type: "input_text", text: "replacement" },
  ]);
  assert.equal(ws.sent[4].response.metadata.turn, "2");
  assert.deepEqual(errors, []);
});

test("a late capture failure cannot close a replacement voice turn", async () => {
  const capture = Promise.withResolvers();
  let frames = 0;
  const { ws, errors } = setup({
    frame: async () => (++frames === 2 ? capture.promise : "screen"),
  });
  ws.open();
  const speech = (event) =>
    ws.emit("message", JSON.stringify({ type: "input_audio_buffer." + event }));
  speech("speech_started");
  speech("committed");
  assert.equal(frames, 2);
  speech("speech_started");
  await tick();
  speech("committed");
  await tick();
  capture.reject(Error("Screen capture timed out."));
  await tick();
  assert.deepEqual(errors, []);
  assert.equal(ws.readyState, 1);
  assert.deepEqual(
    ws.sent
      .filter((e) => e.type === "response.create")
      .map((e) => e.response.metadata.turn),
    ["2"],
  );
});

test("a failed preview still closes the current voice turn", async () => {
  const { ws, errors } = setup({
    frame: async () => {
      throw Error("No screen");
    },
  });
  ws.open();
  ws.emit(
    "message",
    JSON.stringify({ type: "input_audio_buffer.speech_started" }),
  );
  await tick();
  assert.deepEqual(errors, ["No screen"]);
  assert.equal(ws.readyState, 3);
});

test("error event without nested error payload fails cleanly", async () => {
  const { client, ws, errors, done, acted } = setup();
  ws.open();
  await client.receive({ type: "error" });
  assert.equal(errors.length, 1);
  assert.ok(errors[0]);
  assert.deepEqual(done, []);
  assert.deepEqual(acted, []);
});

test("response.done rejects missing or non-array output without calling done or act", async () => {
  for (const response of [
    { metadata: { turn: "1" }, status: "completed" },
    { metadata: { turn: "1" }, status: "completed", output: null },
    { metadata: { turn: "1" }, status: "completed", output: {} },
    { metadata: { turn: "1" }, status: "completed", output: [null] },
  ]) {
    const { client, ws, done, acted } = setup();
    ws.open();
    await client.ask("Hi");
    await assert.rejects(
      client.receive({ type: "response.done", response }),
      /Invalid OpenAI Realtime response/,
    );
    assert.deepEqual(done, []);
    assert.deepEqual(acted, []);
  }

  const viaSocket = setup();
  viaSocket.ws.open();
  await viaSocket.client.ask("Hi");
  viaSocket.ws.emit(
    "message",
    Buffer.from(
      JSON.stringify({
        type: "response.done",
        response: { metadata: { turn: "1" }, status: "completed" },
      }),
    ),
  );
  await new Promise((r) => setImmediate(r));
  assert.equal(viaSocket.errors.length, 1);
  assert.match(viaSocket.errors[0], /Invalid OpenAI Realtime response/);
  assert.deepEqual(viaSocket.done, []);
  assert.deepEqual(viaSocket.acted, []);
});

test("response.done completes normally for valid text-only responses", async () => {
  const { client, ws, done, errors, acted } = setup();
  ws.open();
  await client.ask("Hi");
  await client.receive({
    type: "response.created",
    response: { id: "r1", metadata: { turn: "1" } },
  });
  await client.receive({
    type: "response.output_text.delta",
    response_id: "r1",
    delta: "All set.",
  });
  await client.receive({
    type: "response.done",
    response: {
      metadata: { turn: "1" },
      status: "completed",
      output: [{ type: "message", role: "assistant" }],
    },
  });
  assert.deepEqual(done, ["All set."]);
  assert.deepEqual(errors, []);
  assert.deepEqual(acted, []);
});

test("malformed function_call arguments surface a clean tool error", async () => {
  const { client, ws } = setup();
  ws.open();
  await client.ask("Hi");
  await assert.rejects(
    client.receive({
      type: "response.done",
      response: {
        metadata: { turn: "1" },
        status: "completed",
        output: [
          {
            type: "function_call",
            name: "desktop",
            arguments: "null",
            call_id: "c1",
          },
        ],
      },
    }),
    /Expected 1–8 actions/,
  );
});

test("an invalid later tool cannot leak its arguments or run a partial batch", async () => {
  const { client, ws, done, acted } = setup();
  ws.open();
  await client.ask("Go down");
  const call = {
    type: "function_call",
    name: "desktop",
    call_id: "one",
    arguments: JSON.stringify({ steps: [{ action: "scroll", dy: 200 }] }),
  };
  await assert.rejects(
    client.receive({
      type: "response.done",
      response: {
        metadata: { turn: "1" },
        status: "completed",
        output: [
          call,
          { ...call, call_id: "two", arguments: "private, broken JSON" },
        ],
      },
    }),
    { message: "Invalid tool arguments from OpenAI." },
  );
  assert.deepEqual(acted, []);
  assert.deepEqual(done, []);
});

test("Realtime text turns hold a question tool until the external speech engine supplies an answer", async () => {
  let answer, notified;
  const requested = new Promise((resolve) => {
    notified = resolve;
  });
  const { client, ws, acted, done } = setup({
    askUser: async () => {
      notified();
      return new Promise((resolve) => {
        answer = resolve;
      });
    },
  });
  ws.open();
  await client.ask("保存文件");
  const call = {
    type: "function_call",
    name: "ask_user",
    call_id: "q",
    arguments: JSON.stringify({ question: "保存到哪里？", options: [] }),
  };
  const work = client.receive({
    type: "response.done",
    response: {
      metadata: { turn: String(client.generation) },
      status: "completed",
      output: [call],
    },
  });
  await requested;
  assert.deepEqual(acted, []);
  assert.deepEqual(done, []);
  answer("下载");
  await work;
  const output = ws.sent.find((event) => event.item?.call_id === "q");
  assert.match(output.item.output, /下载/);
  client.close();
});

test("streamed Realtime questions wait for the complete response and resume once with a fresh screen", async (t) => {
  const answer = Promise.withResolvers();
  let prompted = 0,
    screen = "before";
  const { client, ws, acted, errors } = setup({
    frame: async () => screen,
    askUser: async () => {
      prompted++;
      return answer.promise;
    },
  });
  t.after(() => {
    answer.resolve("桌面");
    client.close();
  });
  ws.open();
  await client.ask("保存文件");
  const metadata = { turn: String(client.generation) };
  await client.receive({
    type: "response.created",
    response: { id: "r1", metadata },
  });
  const call = {
    type: "function_call",
    name: "ask_user",
    status: "completed",
    call_id: "question",
    arguments: JSON.stringify({ question: "保存到哪里？", options: [] }),
  };
  await client.receive({
    type: "response.output_item.done",
    response_id: "r1",
    item: call,
  });
  assert.equal(prompted, 0);
  const work = client.receive({
    type: "response.done",
    response: { id: "r1", metadata, status: "completed", output: [call] },
  });
  await tick();
  assert.equal(prompted, 1);
  assert.deepEqual(acted, []);
  assert.equal(ws.sent.filter((e) => e.item?.call_id === "question").length, 0);
  screen = "after";
  answer.resolve("桌面");
  await work;
  const results = ws.sent.filter((e) => e.item?.call_id === "question");
  assert.equal(results.length, 1);
  assert.deepEqual(JSON.parse(results[0].item.output), { answer: "桌面" });
  assert.deepEqual(ws.sent.at(-2).item.content, [
    { type: "input_image", image_url: "after" },
  ]);
  assert.equal(ws.sent.at(-1).type, "response.create");
  assert.equal(prompted, 1);
  assert.deepEqual(errors, []);
});

test("a streamed question mixed with actions is rejected before prompting", async (t) => {
  let prompted = 0;
  const { client, ws, acted } = setup({
    askUser: async () => {
      prompted++;
      return "桌面";
    },
  });
  t.after(() => client.close());
  ws.open();
  await client.ask("保存文件");
  const metadata = { turn: String(client.generation) };
  await client.receive({
    type: "response.created",
    response: { id: "r1", metadata },
  });
  const call = {
    type: "function_call",
    name: "ask_user",
    status: "completed",
    call_id: "question",
    arguments: JSON.stringify({ question: "保存到哪里？", options: [] }),
  };
  await client.receive({
    type: "response.output_item.done",
    response_id: "r1",
    item: call,
  });
  await assert.rejects(
    client.receive({
      type: "response.done",
      response: {
        id: "r1",
        metadata,
        status: "completed",
        output: [
          call,
          {
            type: "function_call",
            name: "desktop",
            call_id: "action",
            arguments: JSON.stringify({
              steps: [{ action: "scroll", dy: 200 }],
            }),
          },
        ],
      },
    }),
    /A question must be sent alone/,
  );
  assert.equal(prompted, 0);
  assert.deepEqual(acted, []);
});
