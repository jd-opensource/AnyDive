const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  WindowScope,
  WindowCapture,
  validateScope,
} = require("../app/windows/scope");
const { ChatTransport } = require("../app/windows/chat");
const { WindowsGateway } = require("../app/vercel");
const { randomUUID } = require("node:crypto");
const { endpoint } = require("../app/local-services");
const base = endpoint("studio", {});
const { decision } = require("../app/pilot/session");
const { parse } = require("../app/pilot/dsl");
const { traceEntry } = require("../app/windows/trace");
const {
  requestedApp,
  shortcutTarget,
  activateApp,
} = require("../app/windows/launch");

test("display trace omits credentials, URLs, images and unrelated response fields", () => {
  const key = randomUUID(),
    extra = randomUUID();
  const row = traceEntry(
    {
      state: "retry",
      line: 3,
      completed: 0,
      commands: 'click 2,3\ntype "' + base + '/private"\ntype ' + key,
      discarded: base + "/private\n" + key,
      answer: "Bearer " + extra + " data:image/png;base64,private",
      detail: "password=" + extra,
      reasoning: extra,
      images: [extra],
    },
    key,
  );
  const text = JSON.stringify(row);
  for (const value of [
    base,
    key,
    extra,
    "private",
    "base64",
    "reasoning",
    "images",
  ])
    assert(!text.includes(value));
  assert.equal(row.commands.split("\n").length, 3);
  assert.equal(row.line, 3);
});

test("a compound launch requires an explicit leading request and direct shortcut", () => {
  assert.equal(
    requestedApp("Open Example Editor and search for sample"),
    "example editor",
  );
  assert.equal(
    requestedApp("请帮我打开示例编辑器，然后查找文本"),
    "示例编辑器",
  );
  assert.equal(requestedApp("打开示例编辑器给我看看"), "示例编辑器");
  for (const text of [
    'type "Open Example and search"',
    "不要打开示例，继续",
    "Open Example",
    "open ../example and search",
  ])
    assert(!requestedApp(text));
  const entry = { path: "Example.lnk" };
  const shell = {
    readShortcutLink: () => ({ target: "C:\\Apps\\Sample.exe", args: "" }),
  };
  assert.equal(shortcutTarget(entry, shell), "c:\\apps\\sample.exe");
  for (const link of [
    { target: "Sample.exe" },
    { target: "C:\\Apps\\Sample.exe", args: "--test" },
    { target: "C:\\Apps\\sample.cmd" },
  ])
    assert(!shortcutTarget(entry, { readShortcutLink: () => link }));
});
test("an existing app is restored and checked for focus, ownership and covered clicks", async () => {
  const target = "c:\\apps\\sample.exe",
    events = [];
  let active = 10,
    owner = process.pid + 1;
  const api = {
    active: () => active,
    windows: () => [10, 20],
    pid: (h) => (h === 20 ? owner : process.pid + 2),
    executable: (pid) => (pid === owner ? target : "c:\\other\\sample.exe"),
    bounds: () => ({ width: 500, height: 400 }),
    restore: (h) => events.push(["restore", h]),
    focus: (h) => {
      events.push(["focus", h]);
      active = h;
    },
    at: (p) => (p.x < 200 ? 20 : 10),
  };
  const open = () => activateApp({}, target, {}, api, () => {});
  let checks = 0;
  await assert.rejects(
    activateApp({}, target, {}, api, async () => {
      if (++checks === 2) throw Error("Paused during activation");
    }),
    /Paused during activation/,
  );
  assert.deepEqual(events, []);
  const win = await open();
  await open();
  assert.deepEqual(events, [
    ["restore", 20],
    ["focus", 20],
  ]);
  win.check({ x: 10 });
  assert.throws(() => win.check({ x: 220 }), /covered/);
  owner += 2;
  assert.throws(() => win.check(), /lost focus/);
  active = 0;
  api.executable = () => target;
  await assert.rejects(open(), /Select the requested window/);
  await assert.rejects(
    activateApp({}, target, {}, api, () => {
      throw Error("Cancelled");
    }),
    /Cancelled/,
  );
  assert.equal(events.length, 2);
});

async function fixture() {
  const rect = { x: -1200, y: 0, width: 1000, height: 500 };
  let owner = process.pid + 1;
  const api = {
    active: () => 71,
    focus() {},
    at: (p) => (p.x === -600 ? 71 : 10),
    bounds: () => rect,
    pid: (h) => (h === 72 ? process.pid : owner),
  };
  const screen = {
    screenToDipRect: (_, b) => ({ ...b }),
    dipToScreenPoint: (p) => p,
    getDisplayMatching: () => ({ scaleFactor: 1.25 }),
    getCursorScreenPoint: () => ({ x: -600, y: 100 }),
  };
  const thumbnail = {
    isEmpty: () => false,
    getSize: () => ({ width: 1250, height: 625 }),
    toJPEG: () => Buffer.from("win"),
  };
  const capturer = {
    async getSources({ types }) {
      assert.deepEqual(types, ["window"]);
      return [
        { name: "fixture", id: "window:71:0", thumbnail },
        { name: "own", id: "window:72:0" },
        { name: "wrong", id: "screen:1:0" },
      ];
    },
  };
  const scope = new WindowScope(screen, capturer, api);
  const choices = await scope.list();
  assert.equal(choices.length, 1);
  assert.deepEqual(Object.keys(choices[0]), ["id", "name"]);
  assert.throws(() => scope.select("window:71:0"));
  scope.select(choices[0].id);
  await scope.activate();
  return { scope, api, capturer, rect, changeOwner: () => owner++ };
}
test("window coordinates, occlusion, movement, foreground and handle reuse", async () => {
  const { scope, api, rect, changeOwner } = await fixture();
  const cap = new WindowCapture(scope);
  cap.select(1);
  const frame = await cap.frame(null, new AbortController().signal);
  assert.deepEqual(frame.meta.cursor, [600, 200]);
  assert.deepEqual(frame.meta.screens, [[1, 1000, 500]]);
  assert.deepEqual(scope.check({ x: -600, y: 100 }), rect);
  assert.throws(() => scope.check({ x: -601, y: 100 }));
  assert.throws(() => scope.check({ x: -600, y: 500 }));
  rect.x++;
  assert.throws(() => scope.check());
  rect.x--;
  api.active = () => 72;
  assert.throws(() => scope.check());
  api.active = () => 71;
  changeOwner();
  assert.throws(() => scope.check());
});
test("window capture discards stale and missing thumbnails without a desktop fallback", async () => {
  const { scope, api, capturer } = await fixture();
  const original = capturer.getSources;
  capturer.getSources = async (options) => {
    const list = await original(options);
    api.active = () => 72;
    return list;
  };
  await assert.rejects(scope.image(), /Selected window/);
  api.active = () => 71;
  capturer.getSources = async () => [];
  await assert.rejects(scope.image(), /Selected window/);
  capturer.getSources = async (options) => {
    scope.select(null);
    return original(options);
  };
  await assert.rejects(scope.image(), /Selected window/);
});
test("scoped batches reject global operations including split modifier chords", () => {
  for (const text of [
    "hotkey alt+tab",
    "hotkey meta+r",
    "display 2",
    "keydown ctrl\npress escape\nkeyup ctrl",
    "press ctrl+shift+escape",
  ])
    assert.throws(() => validateScope(parse(text)), /leave the selected/);
  validateScope(parse('hotkey ctrl+a\ntype "Hello"'));
});
test("Windows gateway includes the screen and desktop tool without a Vision preference", async () => {
  let done;
  const c = new WindowsGateway(
    "",
    {
      model: "example",
      baseUrl: base,
      arm() {},
      status() {},
      done: (s) => (done = s),
      frame: () => "fixture-frame",
      act: () => assert.fail(),
      error: () => assert.fail(),
    },
    async (url, { body }) => {
      const { tools, messages } = JSON.parse(body);
      assert.equal(tools[0].function.name, "desktop");
      assert.deepEqual(messages.at(-1).content, [
        { type: "text", text: "Hi" },
        { type: "image_url", image_url: { url: "fixture-frame" } },
      ]);
      return Response.json({ choices: [{ message: { content: "Hello" } }] });
    },
  );
  await c.ask("Hi");
  assert.equal(done, "Hello");
  c.close();
});
test("Realtime uses only the key for its own endpoint", () => {
  const { realtimeCredential, openAIBase } = require("../app/gateway-url");
  const api = { saved: true };
  for (const os of ["darwin", "win32"])
    assert.equal(realtimeCredential(os, openAIBase, api), "custom");
  assert.equal(realtimeCredential("win32", base, api), "api");
  assert.equal(realtimeCredential("win32", base, { env: "configured" }), "api");
  assert.equal(realtimeCredential("win32", base, { saved: false }), null);
  assert.equal(realtimeCredential("win32", "", api), null);
  assert.equal(realtimeCredential("darwin", base, api), null);
  assert.equal(realtimeCredential("linux", openAIBase, api), null);
});
test("Windows gateway explains voice setup when no speech provider is available", async () => {
  const client = new WindowsGateway(
    "",
    { baseUrl: base },
    async () => new Response(null, { status: 503 }),
  );
  await assert.rejects(
    client.voiceReady(),
    (error) =>
      /OpenAI realtime voice.*local Whisper/.test(error.message) &&
      !error.message.includes("://"),
  );
  client.close();
});
test("chat accepts one desktop function, preserves its ID and keeps answers separate", async () => {
  const request = { model: "fixture", instructions: "Windows" };
  const call = {
    id: randomUUID(),
    type: "function",
    function: {
      name: "desktop",
      arguments: JSON.stringify({ commands: "click 50,20\nobserve 10" }),
    },
  };
  let calls = [call];
  const wire = new ChatTransport(base, "", async (_, opts) => {
    const body = JSON.parse(opts.body);
    if (request.tool_choice === "none") assert(!body.tools);
    else {
      assert.equal(body.tools[0].function.name, "desktop");
      assert.equal(body.parallel_tool_calls, false);
    }
    return Response.json({
      choices: [
        {
          finish_reason: calls ? "tool_calls" : "stop",
          message: {
            tool_calls: calls,
            content: calls ? null : "The result is active.",
          },
        },
      ],
    });
  });
  const send = () =>
    wire.send(request, [], () => [], new AbortController().signal, {});
  const result = decision(await send());
  assert.equal(result.call.call_id, call.id);
  assert.equal(result.call.input, "click 50,20\nobserve 10");
  for (calls of [
    [call, call],
    [{ ...call, id: "" }],
    [{ ...call, function: { ...call.function, name: "other" } }],
    [{ ...call, function: { name: "desktop", arguments: "{" } }],
    [
      {
        ...call,
        function: {
          name: "desktop",
          arguments: '{"commands":"click","extra":1}',
        },
      },
    ],
  ])
    await assert.rejects(send(), /Invalid response/);
  calls = null;
  assert.equal(decision(await send()).answer, "The result is active.");
  request.tool_choice = "none";
  calls = [call];
  await assert.rejects(send(), /Invalid response/);
});
test("chat retries in text mode only on unsupported tool options", async () => {
  const request = { model: "fixture", instructions: "Windows" },
    sent = [];
  let status = 401,
    param = "tools";
  const wire = new ChatTransport(base, "", async (_, opts) => {
    const body = JSON.parse(opts.body);
    sent.push(!!body.tools);
    if (body.tools) return Response.json({ error: { param } }, { status });
    return Response.json({
      choices: [{ finish_reason: "stop", message: { content: "click 1,2" } }],
    });
  });
  const send = () =>
    wire.send(request, [], () => [], new AbortController().signal, {});
  await assert.rejects(send(), /401/);
  status = 400;
  param = "model";
  await assert.rejects(send(), /400/);
  param = "strict";
  await assert.rejects(send(), /400/);
  param = "tools";
  assert.equal(decision(await send()).call.input, "click 1,2");
  assert.equal(decision(await send()).call.input, "click 1,2");
  request.tool_choice = "none";
  assert.equal(decision(await send()).answer, "click 1,2");
  delete request.tool_choice;
  request.model = "another-model";
  param = "model";
  await assert.rejects(send(), /400/);
  assert.deepEqual(sent, [true, true, true, true, false, false, false, true]);
});
test("only an explicit tool rejection enables text commands on a 422", async () => {
  const request = { model: "fixture", instructions: "Windows" };
  let message = "Unsupported image type in request with tools";
  const wire = new ChatTransport(base, "", async (_, opts) => {
    if (JSON.parse(opts.body).tools)
      return Response.json({ error: { message } }, { status: 422 });
    return Response.json({
      choices: [{ finish_reason: "stop", message: { content: "press tab" } }],
    });
  });
  const send = () =>
    wire.send(request, [], () => [], new AbortController().signal, {});
  await assert.rejects(send(), /422/);
  message = "This model does not support function calling.";
  assert.equal(decision(await send()).call.input, "press tab");
});
test("Chat checkpoints preserve screen roles, receipts and answer-only pauses, reject truncated actions", async () => {
  const request = { model: "fixture", instructions: "Windows" };
  const checkpoint = () => [
    { role: "user", content: "goal and receipts" },
    { role: "user", content: [{ type: "input_image", image_url: "image" }] },
  ];
  let finish = "stop";
  const key = randomUUID();
  const wire = new ChatTransport(
    base,
    key,
    async (url, { body, redirect, headers }) => {
      assert.equal(url, base + "/chat/completions");
      assert.equal(redirect, "error");
      assert.equal(headers.Authorization, "Bearer " + key);
      const { messages } = JSON.parse(body);
      assert.equal(messages[1].content, "goal and receipts");
      assert.equal(messages[2].content[0].image_url.url, "image");
      return Response.json({
        choices: [{ message: { content: "click 1,2" }, finish_reason: finish }],
        usage: { total_tokens: 50, prompt_tokens: 45, completion_tokens: 5 },
      });
    },
  );
  const send = () =>
    wire.send(request, [], checkpoint, new AbortController().signal, {});
  const output = await send();
  assert.equal(output.usage.total_tokens, 50);
  assert.equal(decision(output).answer, "click 1,2");
  request.tool_choice = "none";
  assert.equal(decision(await send()).answer, "click 1,2");
  finish = "length";
  await assert.rejects(send());
});
test("streamed text remains an answer and includes usage after the finish event", async () => {
  const data =
    [
      {
        choices: [{ delta: { content: "press enter" }, finish_reason: "stop" }],
      },
      { choices: [], usage: { total_tokens: 50 } },
    ]
      .map((chunk) => "data: " + JSON.stringify(chunk) + "\n\n")
      .join("") + "data: [DONE]\n\n";
  const wire = new ChatTransport(
    base,
    "",
    async () =>
      new Response(data, { headers: { "Content-Type": "text/event-stream" } }),
  );
  const result = await wire.send(
    { model: "fixture", instructions: "Windows" },
    [],
    () => [],
    new AbortController().signal,
    {},
  );
  assert.equal(result.usage.total_tokens, 50);
  assert.equal(decision(result).answer, "press enter");
});
