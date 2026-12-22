// Current Windows task only. A receipt proves dispatch, not application success.
// Keep important inputs independent of navigation churn and of the raw log.
const { sendsInput } = require("./execute");
const navigation = new Set(["move", "scroll"]);
function remember(rows, row, limit) {
  rows.push(row);
  // Retain the initial milestone and the most recent ones.
  if (rows.length > limit) rows.splice(1, 1);
}
function recordInputs(memory, steps, receipt) {
  const inputs = steps.slice(0, receipt.completed).filter(sendsInput);
  const actions = inputs
    .filter((s) => !navigation.has(s.action))
    .map((s) => {
      if (s.deletion) return "deletion via " + s.action;
      if (s.action === "hotkey" || s.action === "press")
        return s.action + (s.text.length === 1 ? "" : " " + s.text);
      return s.action;
    });
  const row = { frame: receipt.frame, actions };
  if (receipt.partialCharacters)
    row.partialCharacters = receipt.partialCharacters;
  if (receipt.interrupted || receipt.error) row.interrupted = true;
  if (!actions.length && !row.partialCharacters) return;
  const important =
    row.interrupted ||
    inputs.some(
      (s) =>
        s.deletion ||
        ["type", "paste", "hotkey"].includes(s.action) ||
        (s.action === "press" && s.text === "enter"),
    );
  remember(
    important ? memory.edits : memory.interactions,
    row,
    important ? 12 : 8,
  );
}
function recordChoice(memory, answer, frame) {
  const row = { frame, ...answer };
  // Do not truncate a choice into a different instruction.
  if (Buffer.byteLength(JSON.stringify(row)) <= 768)
    remember(memory.choices, row, 6);
}
function taskContext(memory, log, latest) {
  if (!memory) return {};
  const actions = [...memory.edits, ...memory.interactions]
    .filter((a) => !log.some((r) => r.frame === a.frame))
    .sort((a, b) => a.frame - b.frame);
  const same = (a, b) =>
    a.question === b?.question && a.userAnswer === b?.userAnswer;
  const choices = memory.choices.filter(
    (a) => !same(a, latest) && !log.some((r) => same(a, r)),
  );
  return {
    ...(actions.length && { earlierActions: actions }),
    ...(choices.length && { earlierChoices: choices }),
    ...((actions.length || choices.length) && {
      memoryNote:
        "Partial task history only. Inputs were sent, outcomes are unverified. Check the current screen before continuing. Never repeat an uncertain submission or treat old answers as approval. Latest user corrections take precedence.",
    }),
  };
}
module.exports = { recordInputs, recordChoice, taskContext };
