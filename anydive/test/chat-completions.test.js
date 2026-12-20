const test = require("node:test");
const assert = require("node:assert/strict");
const { CustomGateway } = require("../app/vercel");

function makeClient(request, errors) {
  return new CustomGateway(
    "sample",
    {
      baseUrl: "http://127.0.0.1:8081/v1",
      model: "vision/model",
      preferences: "",
      arm() {},
      cancel() {},
      status() {},
      frame: async () => "data:image/jpeg;base64,AA==",
      act: assert.fail,
      done: assert.fail,
      error: (message) => errors.push(message),
    },
    request,
  );
}

test("null or non-JSON gateway responses report clean provider errors", async () => {
  const errors = [];
  await makeClient(
    async () => new Response("null", { status: 200 }),
    errors,
  ).ask("What is on screen?");
  await makeClient(
    async () => new Response("<html>proxy error</html>", { status: 200 }),
    errors,
  ).ask("What is on screen?");
  assert.equal(errors[0], "No response from Custom gateway.");
  assert.equal(errors[1], "Invalid response from Custom gateway.");
});

test("truncated JSON text never reaches the final answer or history", async () => {
  const errors = [],
    answers = [];
  const client = makeClient(
    async () =>
      Response.json({
        choices: [{ finish_reason: "length", message: { content: "Cut off" } }],
      }),
    errors,
  );
  client.done = (text) => answers.push(text);
  await client.ask("Summarize this page");
  assert.deepEqual(answers, []);
  assert.deepEqual(client.history, []);
  assert.deepEqual(errors, ["The model sent an invalid response."]);
});

function toolResponse(args, finish_reason) {
  return Response.json({
    choices: [
      {
        finish_reason,
        message: {
          role: "assistant",
          tool_calls: [
            {
              id: "call-1",
              type: "function",
              function: { name: "desktop", arguments: args },
            },
          ],
        },
      },
    ],
  });
}

test("malformed tool call arguments report clean errors instead of raw TypeError or SyntaxError", async () => {
  const errors = [];
  await makeClient(async () => toolResponse("{truncated"), errors).ask(
    "Scroll down",
  );
  await makeClient(async () => toolResponse("null"), errors).ask("Scroll down");
  assert.equal(errors[0], "Invalid tool arguments from Custom gateway.");
  assert.match(errors[1], /Expected 1–8 actions/);
});

test("a truncated JSON tool reply cannot dispatch actions or capture a follow-up frame", async () => {
  const errors = [],
    actions = [];
  let frames = 0;
  const args = JSON.stringify({ steps: [{ action: "scroll", dy: 90 }] });
  const client = makeClient(async () => toolResponse(args, "length"), errors);
  client.frame = async () => "screen-" + ++frames;
  client.act = async (steps) => actions.push(steps);
  await client.ask("Show more of this article");
  assert.deepEqual(actions, []);
  assert.equal(frames, 1);
  assert.deepEqual(errors, ["The model sent an invalid response."]);
});

test("closed ChatCompletions client ignores late ask() and duplicate fail()", async () => {
  let requests = 0;
  const errors = [];
  const client = makeClient(async () => {
    requests++;
    return Response.json({ choices: [{ message: { content: "ok" } }] });
  }, errors);
  client.close();
  client.fail("late error");
  await client.ask("Hello");
  assert.equal(requests, 0);
  assert.deepEqual(errors, []);
});

test("gateway clarification waits for an answer and includes earlier action receipts on continuation", async () => {
  const errors = [],
    bodies = [],
    actions = [],
    answers = [];
  const replies = [
    {
      tool_calls: [
        {
          id: "a",
          type: "function",
          function: {
            name: "desktop",
            arguments: JSON.stringify({
              steps: [{ action: "type", text: "draft" }],
            }),
          },
        },
      ],
    },
    {
      tool_calls: [
        {
          id: "q",
          type: "function",
          function: {
            name: "ask_user",
            arguments: JSON.stringify({
              question: "保存到哪里？",
              options: ["桌面", "下载"],
            }),
          },
        },
      ],
    },
    { content: "已保存" },
  ];
  const client = makeClient(async (_, options) => {
    bodies.push(JSON.parse(options.body));
    return Response.json({
      choices: [
        {
          finish_reason: replies[0].tool_calls ? "tool_calls" : "stop",
          message: { role: "assistant", ...replies.shift() },
        },
      ],
    });
  }, errors);
  client.act = async (steps) => {
    actions.push(steps);
    return "Draft typed";
  };
  client.done = (answer) => answers.push(answer);
  const { Questions } = require("../app/questions");
  let asked;
  const ready = new Promise((resolve) => {
    asked = resolve;
  });
  const questions = new Questions((value) => {
    if (value) asked();
  });
  client.askUser = (value, signal) => questions.ask(value, signal);
  const task = client.ask("保存文件");
  await ready;
  assert.equal(bodies.length, 2);
  assert.equal(actions.length, 1);
  assert.deepEqual(answers, []);
  questions.answer("下载");
  await task;
  assert.deepEqual(errors, []);
  assert.deepEqual(answers, ["已保存"]);
  const final = JSON.stringify(bodies.at(-1));
  assert.match(final, /保存文件/);
  assert.match(final, /Draft typed/);
  assert.match(final, /下载/);
  client.close();
});
