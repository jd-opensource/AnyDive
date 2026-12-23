const test = require("node:test");
const assert = require("node:assert/strict");
const {
  DeepSeekTransport,
  gatewayModel,
  terraModel,
} = require("../app/deepseek");
const { Capture } = require("../app/pilot/capture");
const { resolveVision } = require("../app/pilot/routes");
const { Pilot } = require("../app/pilot/session");
const { ChatTransport } = require("../app/windows/chat");
const { analyzeView } = require("../app/windows/visual-centers");

// Only the desktop and HTTP boundary are simulated. Exercise the screenshot
// metadata, UIA conversion, wire serialization, parsing and input executor.
function desktop({ stateful = false } = {}) {
  const bounds = { x: 0, y: 0, width: 2048, height: 1152 };
  const display = { id: 1, bounds, scaleFactor: 1.25 };
  const events = [];
  let pointer = { x: 20, y: 20 },
    frame = 0,
    screenState = "blank";
  const screen = {
    getPrimaryDisplay: () => display,
    getAllDisplays: () => [display],
    getCursorScreenPoint: () => pointer,
    screenToDipPoint: ({ x, y }) => ({ x: x / 1.25, y: y / 1.25 }),
    dipToScreenPoint: ({ x, y }) => ({ x: x * 1.25, y: y * 1.25 }),
  };
  // One light field at 75%,25% on a 1440x810 overview. Feed pixels only.
  const data = Buffer.alloc(1440 * 810 * 4, 255);
  for (let y = 185; y < 220; y++)
    data.fill(225, (1440 * y + 1020) * 4, (1440 * y + 1140) * 4);
  const capturer = {
    async getSources({ thumbnailSize }) {
      assert.deepEqual(thumbnailSize, { width: 1440, height: 810 });
      return [
        {
          display_id: "1",
          thumbnail: {
            isEmpty: () => false,
            getSize: () => ({ width: 1440, height: 810 }),
            toBitmap: () => data,
            resize: () => ({ toBitmap: () => Buffer.alloc(320 * 200 * 4) }),
            toJPEG: () =>
              Buffer.from(
                "frame-" + ++frame + (stateful ? "|" + screenState : ""),
              ),
          },
        },
      ];
    },
  };
  const driver = {
    move: (p) => {
      pointer = p;
    },
    click: (p) => events.push(["click", screen.dipToScreenPoint(p)]),
    type: (text) => events.push(["type", text]),
    press: (key) => {
      events.push(["press", key]);
      if (stateful && key === "ctrl+r") screenState = "content";
    },
    scroll: (dy) => events.push(["scroll", dy]),
  };
  return {
    events,
    capture: new Capture({ screen, capturer, api: null }),
    controls: () => ({
      driver,
      bounds,
      point: screen.getCursorScreenPoint,
      taken: () => false,
      mode: "standard",
    }),
    foreground: () => 1,
    windowState: () => "editor",
    analyzeView,
    sample: (image) => {
      const encoded = image.split(",").at(-1);
      const view = Buffer.from(encoded, "base64").toString();
      return new Uint8Array(96 * 60).fill(
        stateful && view.endsWith("|content") ? 80 : 0,
      );
    },
  };
}

function reply(commands, id, stream, observation) {
  if (commands === null)
    return new Response("", { status: 503, headers: { "Retry-After": "30" } });
  const message = {
    tool_calls: [
      {
        type: "function",
        id: "step-" + id,
        function: {
          name: "desktop",
          arguments: JSON.stringify({ commands, observation }),
        },
      },
    ],
  };
  const choice = {
    index: 0,
    finish_reason: "tool_calls",
    [stream ? "delta" : "message"]: message,
  };
  const body = { choices: [choice], usage: { total_tokens: 2000 } };
  if (!stream) return Response.json(body);
  return new Response(
    "data: " + JSON.stringify(body) + "\n\ndata: [DONE]\n\n",
    {
      headers: { "Content-Type": "text/event-stream" },
    },
  );
}

for (const [model, custom] of [
  [gatewayModel, false],
  [terraModel, false],
  [gatewayModel, true],
  [terraModel, true],
]) {
  for (const beta of [false, true])
    test(`Windows ${beta ? "beta" : "standard"} offline replay via ${custom ? "custom" : "gateway"} ${model} preserves constraints and 2K click across reconnect`, async () => {
      const assisted = model === gatewayModel || beta;
      const route = custom
        ? undefined
        : resolveVision({ host: "gateway", model });
      const fixture = desktop();
      const audits = [],
        requests = [],
        pauses = [],
        answers = [];
      const navigation = Array(4)
        .fill(["scroll -120", "inspect", "inspect", "inspect"])
        .flat();
      const replies = [
        assisted ? "click 750,250\npress enter" : "click 750,250",
        'type "private draft"',
        null,
        ...navigation,
        null,
        ...navigation,
        null,
        "press tab",
        'done "checked"',
      ];
      const request = async (_, { body }) => {
        const data = JSON.parse(body);
        requests.push(data);
        assert.equal(data.model, model);
        assert.equal(data.tools[0].function.name, "desktop");
        assert.equal(data.stream, custom ? undefined : true);
        assert(replies.length, "unexpected model call");
        assert.equal(
          !!data.tools[0].function.parameters.properties.observation,
          beta,
        );
        const observation = beta
          ? {
              1: "Display settings",
              4: "Installed apps",
              21: "Background color",
            }[requests.length]
          : undefined;
        return reply(
          replies.shift(),
          requests.length,
          data.stream,
          observation,
        );
      };
      const connect = () =>
        new Pilot(
          {
            model,
            pilotRoute: route,
            preferences: "",
            arm() {},
            status() {},
            translate: (text) => text,
            done: (text) => answers.push(text),
            fail: assert.fail,
          },
          {
            ...fixture,
            beta,
            audit: () => (e) => audits.push(e),
            platform: "win32",
            wire: custom
              ? new ChatTransport(
                  "https://fixture.invalid/v1",
                  "fixture",
                  request,
                )
              : new DeepSeekTransport("fixture", request, true, model, route),
            prepare() {},
            disarm() {},
            preview: () => false,
            recover: (message) => pauses.push(message),
          },
        );
      const goal = "Prepare the April draft without sending it.";
      const constraint = "Leave the filename unchanged.";
      const correction = "Use May instead of April.";
      const pilot = connect();
      for (const instruction of [goal, constraint, correction]) {
        await pilot.ask(instruction);
        assert.match(pauses.shift() ?? "", /503/);
        assert(pilot.pending);
      }
      const saved = pilot.suspendedTask();
      pilot.close();
      const resumed = connect();
      resumed.restoreTask(saved);
      await resumed.ask("continue");
      assert.deepEqual(pauses, []);
      assert.deepEqual(answers, ["checked"]);
      assert.equal(replies.length, 0);
      assert.deepEqual(fixture.events, [
        ["click", { x: 1920, y: 360 }],
        ["type", "private draft"],
        ...Array(8).fill(["scroll", -120]),
        ["press", "tab"],
      ]);
      for (const [index, { messages }] of requests.entries()) {
        assert.equal(messages.at(-1).content.length, 2);
        const [meta, image] = messages.at(-1).content;
        const view = JSON.parse(meta.text);
        assert.equal(view.coordinate_system, "normalized_1000");
        assert.equal(view.frame, index + 1);
        assert.equal(
          image.image_url.url,
          "data:image/jpeg;base64," +
            Buffer.from("frame-" + (index + 1)).toString("base64"),
        );
        assert.deepEqual(
          view.visualCenters,
          assisted ? [[750, 250]] : undefined,
        );
        assert(!view.controlCenters);
        assert(!view.sample);
        assert(!JSON.stringify(messages).includes("controlCenters"));
        if (index) assert.deepEqual(view.cursor, [750, 250]);
      }
      const context = (index) =>
        JSON.parse(requests.at(index).messages[1].content);
      assert.equal(context(1).history[0].commands, "click 750,250");
      const state = context(-2);
      assert.equal(
        state.request,
        [goal, constraint, correction].join("\nUser update: "),
      );
      assert.deepEqual(state.requestRevisions, [
        { revision: 0 },
        { revision: 1, afterFrame: 3 },
        { revision: 2, afterFrame: 20 },
      ]);
      assert.equal(state.completedSteps, 34);
      assert.deepEqual(state.history, context(-3).history);
      assert.equal(state.history.length, 12);
      assert.equal(state.cumulativeInputs.type.count, 1);
      assert.deepEqual(state.earlierActions, [
        { frame: 1, actions: ["click"] },
        { frame: 2, actions: ["type"] },
      ]);
      assert.doesNotMatch(JSON.stringify(state), /private draft|press enter/);
      assert.equal(context(-1).completedSteps, 35);
      assert.deepEqual(
        state.screenObservations,
        beta
          ? [
              {
                frame: 1,
                revision: 0,
                value: "Display settings",
                beforeUserUpdate: true,
              },
              {
                frame: 4,
                revision: 1,
                value: "Installed apps",
                beforeUserUpdate: true,
              },
              { frame: 21, revision: 2, value: "Background color" },
            ]
          : undefined,
      );
      assert.doesNotMatch(
        JSON.stringify(audits),
        /Display settings|Installed apps|Background color/,
      );
      if (beta)
        assert.equal(
          audits.findLast((e) => e.diagnostics).diagnostics.context
            .screenObservations.length,
          3,
        );
      assert.equal(resumed.taskMemory, undefined);
    });
}

for (const model of [gatewayModel, terraModel])
  test(`Windows beta model-selected visual recovery works through ${model}`, async () => {
    const fixture = desktop({ stateful: true });
    const requests = [];
    const pauses = [];
    const answers = [];
    const replies = [
      "sleep 100\nobserve",
      "press ctrl+r",
      'done "The page is visible."',
    ];
    const route = resolveVision({ host: "gateway", model });
    const request = async (_, { body }) => {
      const data = JSON.parse(body);
      requests.push(data);
      assert.equal(data.model, model);
      assert(data.stream);
      assert.equal(data.tools[0].function.name, "desktop");
      return reply(replies.shift(), requests.length, data.stream);
    };
    const pilot = new Pilot(
      {
        model,
        pilotRoute: route,
        preferences: "",
        arm() {},
        status() {},
        translate: (text) => text,
        done: (text) => answers.push(text),
        fail: assert.fail,
      },
      {
        ...fixture,
        beta: true,
        platform: "win32",
        wire: new DeepSeekTransport("fixture", request, true, model, route),
        prepare() {},
        disarm() {},
        preview: () => false,
        recover: (message) => pauses.push(message),
      },
    );

    await pilot.ask("Open the blank page and read its visible result.");

    assert.deepEqual(pauses, []);
    assert.deepEqual(answers, ["The page is visible."]);
    assert.deepEqual(fixture.events, [["press", "ctrl+r"]]);
    assert.equal(replies.length, 0);
    const progress = JSON.parse(requests[1].messages[1].content).screenProgress;
    assert.equal(progress.noObviousChange, true);
    assert.equal(progress.consecutiveNoObviousChange, 1);
    assert(
      progress.comparisonIntervalMs >= progress.lastPassiveActionDurationMs,
    );
    const finalImage = requests[2].messages.at(-1).content[1].image_url.url;
    assert.equal(
      Buffer.from(finalImage.split(",").at(-1), "base64").toString(),
      "frame-3|content",
    );
    assert.equal(requests.length, 3);
    pilot.close();
  });
