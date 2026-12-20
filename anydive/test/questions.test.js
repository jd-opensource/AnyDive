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
    "你指的是上海创智学院的邵文琪吗？",
    "I can filter this page or search again.\n\nWhich option would you prefer?",
    "Should I use the author's profile?",
  ])
    assert.deepEqual(fromReply(text), { question: text, options: [] });
  for (const text of [
    "已打开谷歌学术。",
    "What is machine learning?",
    "网页写着：“你想用哪种方式？”",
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

test("shared question schema does not send Responses-only strict flags to realtime or compatible APIs", () => {
  const { tool } = require("../app/questions");
  assert.equal(Object.hasOwn(tool, "strict"), false);
  const body = require("../app/responses").body(
    "model",
    [{ role: "system", content: "test" }],
    null,
    tool,
  );
  assert.equal(body.tools[0].strict, true);
  assert.equal(body.tools[0].name, "ask_user");
});
