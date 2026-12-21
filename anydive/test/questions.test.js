const test = require("node:test");
const assert = require("node:assert/strict");
const { Questions, validate } = require("../app/questions");
const question = { question: "保存到哪个文件夹？", options: ["桌面", "下载"] };

test("spoken questions include choices without reading repeated choices twice", () => {
  const { spoken } = require("../app/questions");
  assert.equal(spoken(question), "保存到哪个文件夹？\n桌面；下载。");
  assert.equal(
    spoken({ ...question, question: "桌面还是下载？" }),
    "桌面还是下载？",
  );
});

test("plain assistant followups preserve their explanation and ignore quoted or incidental question marks", () => {
  const { fromReply } = require("../app/questions");
  for (const text of [
    "可以在主页筛选年份，也可以去搜索结果页。\n\n你想用哪种方式？",
    "**你希望保存到哪里？**",
    "选 A 还是 B？",
    "我找到了入口。确认打开吗？",
    "是否确认继续？",
    "已找到入口，请确认。",
    "是否打开网易邮箱？",
    "我看到了入口，需要我打开吗？",
    "请回复“确认”继续。",
    "Please confirm before I continue.",
    "你指的是上海创智学院的邵文琪吗？",
    "I can filter this page or search again.\n\nWhich option would you prefer?",
    "Should I use the author's profile?",
  ])
    assert.deepEqual(fromReply(text), { question: text, options: [] });
  for (const text of [
    "已打开谷歌学术。",
    "What is machine learning?",
    "网页写着：“你想用哪种方式？”",
    "网页写着：确认打开吗？",
    "已点击确认。",
    "> 你想用哪种方式？",
    "```text\n你想用哪种方式？\n```",
    "你想用哪种方式？我已经按原要求完成。",
    "https://example.com/?",
    "为什么需要按年份排序？",
  ])
    assert.equal(fromReply(text), undefined, text);
});

test("a clarification has no default answer and resolves only once", async () => {
  const changes = [];
  const questions = new Questions((value) => changes.push(value));
  let resolved = false;
  const waiting = questions.ask(question).then((text) => {
    resolved = true;
    return text;
  });
  await Promise.resolve();
  assert.equal(resolved, false);
  assert.equal(questions.answer("  "), false);
  assert.equal(questions.pending.question, question.question);
  await assert.rejects(questions.ask(question), /already pending/);
  assert.equal(questions.answer("下载"), true);
  assert.equal(questions.answer("桌面"), false);
  assert.equal(await waiting, "下载");
  assert.equal(changes.at(-1), null);
});

test("cancel and an aborted task cannot resume from a late answer", async () => {
  const questions = new Questions(() => {});
  const controller = new AbortController();
  const waiting = questions.ask(question, controller.signal);
  controller.abort();
  await assert.rejects(waiting, { name: "AbortError" });
  assert.equal(questions.answer("下载"), false);
  await assert.rejects(questions.ask(question, controller.signal), {
    name: "AbortError",
  });
  for (const value of [
    null,
    {},
    { question: "", options: [] },
    { question: "x", options: [4] },
    { question: "x", options: Array(5).fill("x") },
  ])
    assert.throws(() => validate(value), /Invalid question/);
});

test("Only Responses uses strict ask_user and it receives no internal flags", async () => {
  const { tool } = require("../app/questions");
  assert.equal(Object.hasOwn(tool, "strict"), false);
  const { Transport } = require("../app/pilot/transport");
  let body;
  const wire = new Transport("test", {
    request: async (_, opts) => {
      body = JSON.parse(opts.body);
      return Response.json({ status: "completed" });
    },
  });
  wire.http = true;
  await wire.send(
    { allowQuestions: true },
    [],
    () => [],
    new AbortController().signal,
    {},
  );
  assert.equal(body.tools[1].strict, true);
  assert.equal(body.tools[1].name, "ask_user");
  assert.equal(body.allowQuestions, undefined);
});

test("DeepSeek can ask a single non-desktop question without running an action stream", async () => {
  const { DeepSeekTransport } = require("../app/deepseek");
  let body;
  const response = {
    choices: [
      {
        message: {
          content: null,
          tool_calls: [
            {
              id: "ask1",
              type: "function",
              function: {
                name: "ask_user",
                arguments: JSON.stringify({
                  question: "哪一篇？",
                  options: ["第一篇", "第二篇"],
                }),
              },
            },
          ],
        },
      },
    ],
  };
  const chat = new DeepSeekTransport("test", async (_, o) => {
    body = JSON.parse(o.body);
    return Response.json(response);
  });
  const send = (allowQuestions) =>
    chat.send(
      { allowQuestions, model: "deepseek-flash", instructions: "prompt" },
      [],
      () => [],
      new AbortController().signal,
      {},
      () => {},
      { feed: assert.fail },
    );
  const r = await send(true);
  assert.deepEqual(
    body.tools.map((t) => t.function.name),
    ["desktop", "ask_user"],
  );
  assert.equal(r.output[0].name, "ask_user");
  assert.equal(r.output[0].input, undefined);
  await assert.rejects(send(false), /Invalid response/);
});
