const test = require("node:test");
const assert = require("node:assert/strict");
const { readOnly } = require("../app/interaction");
const { replyKind } = require("../app/interaction");

test("clarifying a lookup target does not turn its factual answer into an operation notice", () => {
  const text = "邵文琪目前的任教城市是**上海**。";
  assert.equal(replyKind(text), "answer");
  assert.equal(replyKind(text, { clarified: true }), "answer");
  assert.equal(replyKind(text, { readOnly: true, acted: true }), "answer");
  assert.equal(
    replyKind("这是根据当前页面的解释。", { clarified: true }),
    "answer",
  );
  assert.equal(replyKind("打开网页后可以看到作者的引用。"), "answer");
  assert.equal(replyKind("已打开网页。", { clarified: true }), "result");
  assert.equal(replyKind("打开了网页。"), "result");
  assert.equal(
    replyKind("I have saved the file.", { clarified: true }),
    "result",
  );
  assert.equal(replyKind("Done", { clarified: true }), "result");
  assert.equal(replyKind("Done"), "result");
  assert.equal(replyKind("预览 · 未执行操作", { clarified: true }), "result");
  assert.equal(
    replyKind("操作结束", { clarified: true, acted: true }),
    "result",
  );
  assert.equal(replyKind("操作结束"), "result");
  assert.equal(replyKind("网页已打开。", { acted: true }), "result");
});
test("spoken result questions are read-only while explicit and polite action requests still operate", () => {
  for (const text of [
    "这位作者主要研究什么",
    "帮我总结一下当前页面",
    "这是什么意思",
    "现在有多少篇论文",
    "如何打开这个页面",
    "解释一下为什么失败了",
    "请比较这两个结果",
    "What does this result mean?",
    "Can you explain this page?",
  ])
    assert.equal(readOnly(text), true, text);
  for (const text of [
    "打开谷歌学术",
    "你能帮我打开谷歌学术吗",
    "查找这个作者有哪些论文",
    "把论文按年份排序",
    "然后打开第二篇",
    "继续",
    "Can you open Google Scholar?",
    "Please sort by year",
    "总结这页，然后打开下一页",
  ])
    assert.equal(readOnly(text), false, text);
});
