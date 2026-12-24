const test = require("node:test");
const assert = require("node:assert/strict");
const { SpeechTurn } = require("../app/speech-turn");
const { shortcutHint } = require("../app/mac-shortcuts");
const { forbidsControl } = require("../app/interaction");
function setup() {
  let finish;
  const clock = { now: () => clock.time, time: 0 },
    events = [];
  const narrator = {
    say: () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
    stop: () => finish?.(),
  };
  const t = new SpeechTurn(
    narrator,
    { stop() {} },
    (s) => events.push(s),
    clock,
  );
  return { t, clock, events, finish: () => finish() };
}
test("Narration survives its own VAD onset, partial and final, but a correction interrupts", async () => {
  const { t, events } = setup();
  const speech = t.say("好的，这篇文章的标题是本地语音识别。");
  assert(t.begin());
  assert.equal(t.caption("好的"), false);
  assert.equal(t.final("好的。"), false);
  assert(t.speaking);
  assert(t.begin());
  assert(t.caption("说标题就行"));
  assert(!t.speaking);
  assert(t.final("说标题就行"));
  await speech;
  assert.deepEqual(events, [true, false]);
  assert(!forbidsControl("说标题就行"));
  assert(!forbidsControl("只说标题"));
  assert(!forbidsControl("点击标题"));
});
test("Delayed echo cannot run, explicit stop and subsequent independent instructions pass", async () => {
  const { t, clock, finish } = setup();
  const speaking = t.say("请打开浏览器。");
  finish();
  await speaking;
  assert(t.begin());
  assert.equal(t.final("打开浏览器"), false);
  assert(t.begin());
  assert(t.final("停"));
  clock.time = 600;
  assert(!t.begin());
  assert(t.final("打开浏览器"));
});
test("Replacing speech does not let the previous completion clear the new state", async () => {
  const { t, events } = setup();
  const a = t.say("A");
  const b = t.say("B");
  await a;
  assert(t.speaking);
  t.clear();
  await b;
  assert(!t.protected);
  assert.deepEqual(events, [true, false, true, false]);
});
test("Mac hints use configured bindings, exclude unrelated settings, skip unknown key codes", () => {
  const keys = {
    64: { enabled: true, value: { parameters: [32, 49, 524288] } },
    60: { enabled: false },
    other: "private",
  };
  const result = shortcutHint(keys, "Command-49", "Ctrl + Space");
  assert.match(result, /Spotlight=alt\+space/);
  assert.match(result, /Raycast=cmd\+space/);
  assert.match(result, /AnyDive=ctrl\+space/);
  assert.doesNotMatch(result, /private/);
  assert.equal(
    shortcutHint(
      { 64: { enabled: true, value: { parameters: [0, 1000, 1] } } },
      "not a key",
    ),
    "",
  );
});
