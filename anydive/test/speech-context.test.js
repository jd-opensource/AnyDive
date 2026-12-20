const test = require("node:test");
const assert = require("node:assert/strict");
const {
  SpeechContext,
  phrases,
  cjkNames,
  variants,
  pinyinAliases,
  maxTerms,
} = require("../app/speech-context");

test("speech context extracts names from mixed Chinese-English conversation without retaining secrets", () => {
  const text =
    '搜索 `author:"Wenqi Shao"`，不要发送 https://example.com/shaowenqi or person@example.com or sk-secret123456 or ```Wenqi Secret```';
  assert.deepEqual(phrases(text), ["Wenqi Shao", "author"]);
  assert.ok(!JSON.stringify(phrases(text)).includes("secret"));
  assert.ok(!JSON.stringify(phrases(text)).includes("example"));
  assert.deepEqual(
    cjkNames(
      "邵文琪目前的任教城市是上海。当前搜索页面显示，她是上海创智学院全职导师。",
    ),
    ["邵文琪"],
  );
  assert.deepEqual(cjkNames("你指的是上海创智学院的邵文琪吗？"), ["邵文琪"]);
  assert.deepEqual(cjkNames("这位作者是邵文琪教授，目前在上海。"), ["邵文琪"]);
});

test("name variants cover concatenated and reversed spellings used in Chinese speech", () => {
  const found = variants("Wenqi Shao");
  for (const expected of [
    "Wenqi Shao",
    "wenqi shao",
    "Shao Wenqi",
    "shao wenqi",
    "WenqiShao",
    "wenqishao",
    "ShaoWenqi",
    "shaowenqi",
  ])
    assert.ok(found.includes(expected), expected);
  assert.ok(variants("Shaowenqi").includes("shaowenqi"));
});

test("Chinese names become pinyin vocabulary rather than replacement transcripts", () => {
  const aliases = pinyinAliases(["shao", "wen", "qi"]);
  for (const expected of [
    "shaowenqi",
    "Shaowenqi",
    "shao wen qi",
    "shao wenqi",
    "Wenqi Shao",
    "wenqishao",
  ])
    assert.ok(aliases.includes(expected), expected);
  assert.ok(!aliases.includes("qiwenshao"));
});

test("speech context prefers recent vocabulary and stays within Apple's phrase budget", () => {
  const context = new SpeechContext({
    romanize: (text) => (text === "邵文琪" ? ["shao", "wen", "qi"] : []),
  });
  context.add("你指的是上海创智学院的邵文琪吗？");
  let values = context.values();
  for (const expected of ["邵文琪", "shaowenqi", "Shaowenqi", "Wenqi Shao"])
    assert.ok(values.includes(expected), expected);
  const suffix = (value) => {
    let text = "";
    do {
      text = String.fromCharCode(97 + (value % 26)) + text;
      value = Math.floor(value / 26) - 1;
    } while (value >= 0);
    return text;
  };
  let newest = "";
  for (let i = 0; i < 120; i++) {
    newest = "Person " + suffix(i);
    context.add(newest);
  }
  values = context.values();
  assert.equal(values.length, maxTerms);
  assert.ok(values.includes(newest));
  assert.ok(!values.includes("AnyDive"));
});
