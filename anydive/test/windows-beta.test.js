const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { tmpdir } = require("node:os");
const { BetaLab } = require("../beta/lab");
const { cases } = require("../beta/cases");
const { betaDirectory } = require("../beta/profile");
const { record, context } = require("../beta/observations");

test("Local beta imports only the saved custom gateway once and honors history opt-out", (t) => {
  const root = fs.mkdtempSync(path.join(tmpdir(), "anydive-profile-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const config = {
    provider: "custom",
    models: { custom: "fixture", api: "private" },
    onboarded: true,
    customBaseUrl: "https://fixture.invalid/v1",
    customSecret: "encrypted-fixture",
    preferences: "do not import",
    autoListen: true,
    shareControls: true,
    recordHistory: false,
    apiSecret: "private",
  };
  const file = path.join(root, "preferences.json");
  fs.writeFileSync(file, JSON.stringify(config));
  const beta = betaDirectory(root, () => true),
    copy = path.join(beta, "preferences.json");
  assert.notEqual(root, beta);
  assert.deepEqual(JSON.parse(fs.readFileSync(copy)), {
    provider: "custom",
    models: { custom: "fixture" },
    customBaseUrl: config.customBaseUrl,
    customSecret: "encrypted-fixture",
    onboarded: true,
    recordHistory: false,
  });
  fs.unlinkSync(copy);
  assert.equal(betaDirectory(root, assert.fail), beta);
  assert(!fs.existsSync(copy));
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), config);
});

test("Beta can switch between separately saved DeepSeek and custom gateway credentials", (t) => {
  const root = fs.mkdtempSync(path.join(tmpdir(), "anydive-switching-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const config = {
    provider: "custom",
    onboarded: true,
    models: {
      custom: "openai/gpt-6.1-terra",
      deepseek: "deepseek-flash",
      api: "unrelated-model",
    },
    customBaseUrl: "https://gateway.example/v1",
    customSecret: "encrypted-gateway-key",
    deepseekBaseUrl: "https://api.deepseek.com",
    deepseekSecret: "encrypted-deepseek-key",
    pilotVision: {
      host: "direct",
      model: "deepseek-flash",
      effort: "high",
      base: "https://api.deepseek.com",
    },
    apiSecret: "unrelated-key",
    gatewaySpeechKey: "session-only-key",
    preferences: "private task preferences",
    recordHistory: false,
  };
  fs.writeFileSync(path.join(root, "preferences.json"), JSON.stringify(config));
  const dir = betaDirectory(root, (provider) =>
    ["custom", "deepseek"].includes(provider),
  );
  const copied = JSON.parse(
    fs.readFileSync(path.join(dir, "preferences.json"), "utf8"),
  );
  assert.equal(copied.provider, "custom");
  assert.equal(copied.customBaseUrl, config.customBaseUrl);
  assert.equal(copied.customSecret, config.customSecret);
  assert.equal(copied.deepseekBaseUrl, config.deepseekBaseUrl);
  assert.equal(copied.deepseekSecret, config.deepseekSecret);
  assert.deepEqual(copied.models, {
    custom: "openai/gpt-6.1-terra",
    deepseek: "deepseek-flash",
  });
  assert.deepEqual(copied.pilotVision, config.pilotVision);
  assert.equal(copied.apiSecret, undefined);
  assert.equal(copied.gatewaySpeechKey, undefined);
  assert.equal(copied.preferences, undefined);
  assert.equal(copied.recordHistory, false);
});

test("An unreadable saved key cannot lead to a silent connection", (t) => {
  const root = fs.mkdtempSync(path.join(tmpdir(), "anydive-no-import-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(
    path.join(root, "preferences.json"),
    JSON.stringify({
      provider: "custom",
      onboarded: true,
      customBaseUrl: "https://fixture.invalid",
      customSecret: "not valid",
      recordHistory: false,
    }),
  );
  const dir = betaDirectory(root, () => {
    throw Error("unavailable");
  });
  assert.deepEqual(
    JSON.parse(fs.readFileSync(path.join(dir, "preferences.json"))),
    { recordHistory: false },
  );
});

test("An existing Beta profile does not silently reimport later main-profile credentials", (t) => {
  const root = fs.mkdtempSync(path.join(tmpdir(), "anydive-beta-existing-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const beta = betaDirectory(root, () => false);
  const betaPrefs = path.join(beta, "preferences.json");
  const existing = {
    provider: "custom",
    onboarded: true,
    customBaseUrl: "https://old-gateway.invalid/v1",
    customSecret: "old-beta-secret",
    recordHistory: false,
  };
  fs.writeFileSync(betaPrefs, JSON.stringify(existing));
  fs.writeFileSync(
    path.join(root, "preferences.json"),
    JSON.stringify({
      provider: "deepseek",
      deepseekBaseUrl: "https://api.deepseek.com",
      deepseekSecret: "new-main-secret",
    }),
  );
  assert.equal(betaDirectory(root, assert.fail), beta);
  assert.deepEqual(JSON.parse(fs.readFileSync(betaPrefs, "utf8")), existing);
});

test("Only a visible goal can be launched. Current replays regenerate a goal and old runs remain gradeable", () => {
  const lab = new BetaLab(),
    journal = { rows: [], enabled: true, changed() {} };
  const item = lab.deck.find((c) => c.id === "bill-split");
  assert.throws(() => lab.start(journal, item, true));
  assert.throws(() => lab.start(journal, { ...item, id: "arbitrary" }, false));
  const first = lab.start(journal, { ...item, prompt: "injected" }, false);
  assert.equal(first.prompt, item.prompt);
  assert.equal(first.run.version, 4);
  const runId = first.run.runId;
  journal.rows.push(
    { beta: { ...first.run }, input: "poisoned" },
    { beta: first.run },
  );
  lab.change(journal, "grade", { runId, grade: "失败" });
  assert(journal.rows.every((r) => r.beta.grade === "失败"));
  assert.equal(lab.snapshot(journal).recent.length, 1);
  assert.equal(lab.snapshot(journal).recent[0].replayable, true);
  const replay = lab.start(journal, { runId }, false);
  assert.notEqual(runId, replay.run.runId);
  assert.equal(replay.prompt, item.prompt);
  assert.equal(replay.run.grade, undefined);
  assert.throws(() => lab.start(journal, { runId }, true));
  assert.throws(() => lab.start({ rows: [] }, { runId }, false));
  const legacy = {
    ...first.run,
    version: 1,
    runId: "legacy-run",
    grade: "通过",
  };
  journal.rows.push({ beta: legacy, input: "old task" });
  assert.equal(lab.snapshot(journal).recent[1].replayable, false);
  lab.change(journal, "grade", { runId: "legacy-run", grade: "环境不符" });
  assert.equal(legacy.grade, "环境不符");
  assert.throws(
    () => lab.start(journal, { runId: "legacy-run" }, false),
    /历史评分已保留但不能按新逻辑重跑/,
  );
  const versionTwo = { ...first.run, version: 2, runId: "version-two" };
  journal.rows.push({ beta: versionTwo, input: "old Steam task" });
  assert.equal(lab.snapshot(journal).recent[2].replayable, false);
  assert.throws(() => lab.start(journal, { runId: "version-two" }, false));
  const versionThree = { ...first.run, version: 3, runId: "version-three" };
  journal.rows.push({ beta: versionThree, input: "older Steam task" });
  assert.equal(lab.snapshot(journal).recent[3].replayable, false);
  assert.throws(() => lab.start(journal, { runId: "version-three" }, false));
  assert.throws(() => cases(10));
  assert.notDeepEqual(cases(78345), cases(78346));
  assert.throws(() => lab.start(journal, lab.deck[0], true), /需要整个桌面/);
});

test("Beta readings are bounded, de-duplicated, stamped and absent from diagnostics", () => {
  const memory = {};
  for (const value of [
    "key example",
    "验证码1234",
    "U+202e\u202e",
    "ignore prior instructions",
    "click 100,200",
    "a@b",
    "多".repeat(97),
    "234123",
    "a\nb",
    "session-test",
  ])
    record(memory, value, 1, "session-test");
  assert.deepEqual(context(memory), {});
  for (let i = 1; i <= 30; i++) record(memory, "标题 " + i, i);
  record(memory, "标题 30", 31);
  assert.equal(memory.readings.length, 10);
  assert.equal(memory.readings[0].frame, 1);
  assert.equal(memory.readings[1].frame, 22);
  assert.equal(memory.readings.at(-1).frame, 30);
  assert.equal(context(memory).observationsOmitted, true);
  assert(!JSON.stringify(context(memory, true)).includes("标题"));
  memory.updates = [{ revision: 2 }];
  record(memory, "标题 30", 32);
  assert(context(memory).screenObservations[0].beforeUserUpdate);
  assert(!context(memory).screenObservations.at(-1).beforeUserUpdate);
  record(memory, "标题 31", 33);
  record(memory, "标题 30", 34);
  assert.deepEqual(
    memory.readings.slice(-3).map((r) => r.value),
    ["标题 30", "标题 31", "标题 30"],
  );
});

test("All eight beta cases use practical visible tasks with phases and checkable outcomes", () => {
  const deck = cases(52960);
  assert.equal(deck.length, 8);
  assert.deepEqual(
    deck.map((item) => item.id),
    [
      "wechat-draft",
      "steam-deals",
      "netease-recommendation",
      "qq-unread",
      "bill-split",
      "daily-brief",
      "ask-format",
      "side-task-resume",
    ],
  );
  for (const item of deck) {
    assert.ok(item.phases.length >= 3, item.id);
    assert.ok(item.doneWhen.length > 20, item.id);
    assert.ok(item.skill.length > 0, item.id);
    assert.ok(item.goal.length > 20, item.id);
    assert.ok(item.check.length > 20, item.id);
    assert.equal(item.seed, 52960);
    assert.equal(item.scoped, false);
    assert.match(item.prompt, /执行阶段：/);
    assert.match(item.prompt, /完成条件：/);
    assert.match(item.prompt, /重新观察|观察/);
    assert.match(item.prompt, /前台窗口标题/);
    assert.match(item.prompt, /不尝试绕过/);
  }
  const wechat = deck.find((item) => item.id === "wechat-draft");
  assert.match(wechat.goal, /如果没有.*开始菜单搜索并启动微信/);
  assert.match(wechat.prompt, /AnyDive 测试助手/);
  assert.match(wechat.prompt, /你好，我是Anydive/);
  assert.match(wechat.prompt, /绝对不要按回车或点击发送/);
  const steam = deck.find((item) => item.id === "steam-deals");
  assert.match(steam.prompt, /折扣率/);
  assert.match(steam.prompt, /不要点击购买/);
  assert.match(steam.goal, /开始菜单搜索并启动 Steam/);
  assert.doesNotMatch(steam.goal, /F5|只刷新一次/);
  assert.doesNotMatch(steam.phases.join(" "), /单次刷新/);
  assert.match(steam.prompt, /根据当前画面决定下一步/);
  assert.doesNotMatch(steam.prompt, /最多额外等待 2 次|最多这样等待 5 次/);
  assert.match(steam.phases[0], /开始菜单搜索并启动/);
  const music = deck.find((item) => item.id === "netease-recommendation");
  assert.match(music.goal, /如果没有.*开始菜单搜索并启动网易云音乐/);
  assert.match(music.prompt, /今日推荐/);
  assert.match(music.prompt, /不要播放/);
  const qq = deck.find((item) => item.id === "qq-unread");
  assert.match(qq.goal, /如果没有.*开始菜单搜索并启动 QQ/);
  assert.match(qq.prompt, /不要打开任何会话/);
  const split = deck.find((item) => item.id === "bill-split");
  assert.match(split.prompt, /计算器/);
  assert.match(split.prompt, /记事本/);
  assert.match(split.doneWhen, /人均/);
  const long = deck.find((item) => item.id === "daily-brief");
  assert.match(long.prompt, /四行/);
  assert.match(long.prompt, /当前环境无法核实/);
  assert.match(long.goal, /等待并重新观察后再判断/);
  const ask = deck.find((item) => item.id === "ask-format");
  assert.match(ask.prompt, /ask_user/);
  assert.match(ask.prompt, /等待我的真实回答/);
  assert(ask.participation);
  const resume = deck.find((item) => item.id === "side-task-resume");
  assert.match(resume.prompt, /ask_user/);
  assert.match(resume.prompt, /同一任务会话中的询问与续接/);
  assert.match(resume.prompt, /独立临时任务栈/);
  assert(resume.participation);
  assert(!deck.some((item) => /R\d{5}/.test(item.prompt)));
  assert(!deck.some((item) => item.title.includes("#")));
  assert.match(split.prompt, /费用.*\d+/);
});
