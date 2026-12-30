const { sendsInput } = require("./execute");
const { size } = require("./memory");

const actionWindow = 30;
const summaryBudget = 32 * 1024;
const weight = (batches) => batches.reduce((n, b) => n + b.actions.length, 0);

// Never serialize an executor step into model history. In particular, paste,
// type, coordinates and deletion approvals belong to the original call only.
function describe(b) {
  return {
    turn: b.turn,
    revision: b.revision,
    frame: b.frame,
    nextFrame: b.after?.frame,
    screenChanged: b.after?.screenChanged,
    turnStatus: b.reply?.status,
    firstAction: b.first,
    actions: b.actions.map((a) => a.action),
    partialCharacters: b.partialCharacters,
    effect: b.interrupted ? "unknown" : "unverified",
  };
}

// Owned by a single Conversation. Nothing here goes in the restart snapshot.
class Trajectory {
  constructor() {
    this.recent = [];
    this.pending = [];
    this.summaries = [];
    this.workspace = [];
    this.serial = 0;
    this.version = 0;
    this.seen = new WeakSet();
    this.failures = 0;
    this.retryAt = 0;
  }
  observe(task, display, frame, images, feedback) {
    const b = this.recent.at(-1);
    if (
      b &&
      !b.after &&
      b.task === task &&
      b.display === display &&
      b.frame < frame
    )
      b.after = {
        frame,
        images,
        screenChanged:
          feedback?.afterFrame === b.frame ? feedback.screenChanged : undefined,
      };
  }
  record(context, receipt, steps, summarize) {
    if (this.seen.has(receipt)) return;
    this.seen.add(receipt);
    const actions = steps.slice(0, receipt.completed).filter(sendsInput);
    const partial = receipt.partialCharacters;
    const tail = steps[receipt.completed];
    if (partial && tail && ["type", "paste"].includes(tail.action))
      actions.push({
        ...tail,
        text: Array.from(tail.text).slice(0, partial).join(""),
      });
    if (!actions.length) return;
    const first = this.serial + 1;
    this.serial += actions.length;
    this.recent.push({
      ...context,
      frame: receipt.frame,
      first,
      actions,
      completed: receipt.completed,
      requested: receipt.requested,
      interrupted: !!receipt.interrupted,
      partialCharacters: partial,
    });
    while (
      weight(this.recent) - this.recent[0].actions.length >=
      actionWindow
    ) {
      const b = this.recent.shift();
      if (summarize) this.pending.push(b);
      else this.unavailableThrough = b.first + b.actions.length - 1;
    }
    // Bound RAM even with a permanently offline summarizer. Never report
    // discarded ranges as summarized. Protected working material is separate.
    while (this.pending.length > 96) {
      const old = this.pending.shift();
      this.unavailableThrough = old.first + old.actions.length - 1;
    }
  }
  disable() {
    const b = this.pending.at(-1);
    if (b) this.unavailableThrough = b.first + b.actions.length - 1;
    this.pending = [];
    this.failures = this.retryAt = 0;
  }
  picture(frame, display) {
    for (const b of [...this.recent, ...this.pending]) {
      if (b.display !== display) continue;
      if (b.frame === frame) return b.images[0];
      if (b.after?.frame === frame) return b.after.images[0];
    }
    return this.workspace.find(
      (w) => w.frame === frame && w.display === display && w.image,
    )?.image;
  }
  finish(turn, reply) {
    for (const b of [...this.pending, ...this.recent])
      if (b.turn === turn) b.reply = reply;
  }
  // Append-only. Revisions never overwrite their source. A different read
  // under the same key is a conflict, not evidence that an old value is wrong.
  keep(task, display, turn, item, image) {
    if (!task || item.kind === "observation") return;
    const { frame, kind, text, key } = item;
    const previous = this.workspace.filter(
      (w) =>
        w.task === task &&
        w.display === display &&
        w.kind === kind &&
        (key ? w.key === key : w.text === text),
    );
    const prior = previous.at(-1);
    if (prior?.text === text) return prior.id;
    if (
      this.workspace.length >= 256 ||
      this.workspace.reduce((n, w) => n + w.text.length, 0) + text.length >
        128000
    ) {
      this.full = true;
      return;
    }
    const id = "W" + (this.workspace.length + 1);
    const version = previous.length + 1;
    const status =
      kind === "draft" ? "draft" : prior ? "conflict" : "candidate";
    if (prior) prior.status = kind === "draft" ? "superseded" : "conflict";
    // Bound independently retained evidence. Text and provenance survive.
    if (image && this.workspace.filter((w) => w.image).length >= 32)
      image = undefined;
    this.workspace.push({
      id,
      task,
      display,
      turn,
      frame,
      kind,
      key,
      text,
      version,
      previous: prior?.id,
      status,
      image,
    });
    return id;
  }
  trim(budget = summaryBudget) {
    while (this.summaries.length && size(this.summaries) > budget)
      this.expiredThrough = this.summaries.shift().through;
  }
}
module.exports = { Trajectory, describe, actionWindow, summaryBudget, weight };
