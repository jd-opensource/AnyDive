const test = require("node:test");
const assert = require("node:assert/strict");
const { parse } = require("../app/pilot/dsl");
const {
  newTaskMemory,
  recordUpdate,
  recordChoice,
  recordInputs,
  taskContext,
} = require("../app/pilot/task-memory");

test("A long task keeps cross-app shortcuts and partial input evidence without storing their contents", () => {
  const memory = newTaskMemory();
  const send = (frame, commands, completed = 1, partial = {}) =>
    recordInputs(memory, parse(commands, "win32"), {
      frame,
      completed,
      ...partial,
    });
  send(1, 'type "session private"');
  send(2, "hotkey ctrl+c");
  send(3, "hotkey alt+tab");
  send(4, "hotkey ctrl+v");
  send(5, 'hotkey ctrl+s\ntype "hidden draft"\npress enter', 1, {
    interrupted: true,
    partialCharacters: 3,
  });
  send(6, "hotkey ctrl+x", 0);
  for (let frame = 7; frame <= 207; frame++)
    send(frame, 'paste "private note"');
  const recent = Array.from({ length: 12 }, (_, i) => ({ frame: 196 + i }));
  const state = taskContext(structuredClone(memory), recent);
  const notes = state.cumulativeInputs;
  assert.deepEqual(notes["ctrl+c"], { firstFrame: 2, count: 1, lastFrame: 2 });
  assert.equal(notes["alt+tab"].lastFrame, 3);
  assert.equal(notes["ctrl+v"].firstFrame, 4);
  assert.equal(notes["ctrl+s"].firstFrame, 5);
  assert.equal(notes.type.count, 1);
  assert.equal(notes.paste.count, 201);
  assert.equal(notes.enter, undefined);
  assert.equal(notes["ctrl+x"], undefined);
  assert.deepEqual(state.earlierActions.at(-1), {
    frame: 5,
    actions: ["hotkey ctrl+s"],
    interrupted: true,
    partialCharacters: 3,
  });
  assert.match(state.memoryNote, /outcomes are unverified/);
  assert.doesNotMatch(JSON.stringify(memory), /private|hidden|draft/);
  assert(memory.edits.length <= 12);
});

test("Identical answers to different prompts in time remain in revision order", () => {
  const memory = newTaskMemory();
  const choice = { question: "目标目录？", userAnswer: "四月" };
  recordChoice(memory, choice, 1);
  recordUpdate(memory, "归档到四月", "改到五月");
  recordChoice(memory, choice, 2);
  recordUpdate(memory, "", "改到六月");
  const latest = recordChoice(memory, choice, 3);
  const state = taskContext(memory, [latest], latest);
  assert.deepEqual(
    state.requestRevisions.map((u) => u.revision),
    [0, 1, 2],
  );
  assert.deepEqual(
    state.earlierChoices.map((r) => [r.frame, r.afterUpdate]),
    [
      [1, 0],
      [2, 1],
    ],
  );
  assert.equal(latest.afterUpdate, 2);
  assert.equal(state.userContextIncomplete, undefined);
  assert.match(state.memoryNote, /Latest user corrections take precedence/);
});

test("Choice and correction overflow is flagged and never turns a partial answer into a choice", () => {
  const memory = newTaskMemory();
  const choice = { question: "日期？", userAnswer: "明天" };
  recordChoice(memory, choice, 1);
  recordChoice(
    memory,
    { question: "位置？", userAnswer: "长".repeat(3000) },
    2,
  );
  assert.deepEqual(
    memory.choices.map((r) => r.frame),
    [1],
  );
  for (let i = 3; i <= 103; i++) recordChoice(memory, choice, i);
  assert(memory.choices.length <= 24);
  assert.equal(memory.choices.at(-1).frame, 103);
  let goal = "原始请求";
  for (let i = 1; i <= 200; i++) goal = recordUpdate(memory, goal, "改口" + i);
  const state = taskContext(memory, []);
  assert.equal(state.userContextIncomplete, true);
  assert.equal(state.requestRevisions.at(-1).revision, 200);
  assert.match(goal, /^原始请求.*改口200$/s);
  assert.doesNotMatch(JSON.stringify(state), /长/);
});
