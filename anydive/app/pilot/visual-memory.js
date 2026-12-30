const { diffScore } = require("../freefall/change");
const { safeText } = require("./conversation");
const { Evidence, picture, additions, extract } = require("./evidence");
const { compact } = require("./compaction");
const { summaryBudget, weight } = require("./trajectory");
const { excerpt, size } = require("./memory");

// Local input+output target. The provider enforces the actual model limit.
const visualWindow = 256000;

// Volatile evidence is handed back only on a pause of this exact task.
class VisualMemory {
  constructor({
    dialogue,
    turn,
    wire,
    model,
    key,
    goal,
    taskId,
    signal,
    busy,
    report,
    usage,
    compactFrame,
    retained,
  }) {
    Object.assign(this, {
      dialogue,
      turn,
      wire,
      model,
      key,
      goal,
      taskId,
      signal,
      busy,
      report,
      usage,
      compactFrame,
    });
    this.frames = [];
    this.evidence = retained ?? new Evidence();
    this.display = retained?.display;
    this.next = this.failures = 0;
    this.requested = [];
    this.recalls = 0;
    this.historyLimit = 10;
  }
  get facts() {
    return [...this.evidence.items, ...this.evidence.notes];
  }
  pause() {
    const state = this.evidence;
    for (const f of this.frames.slice(-2)) state.archiveFrame(f);
    state.trail = [];
    this.reset();
    return state;
  }
  reset() {
    this.job?.cancel("cancelled");
    this.material = this.matches = undefined;
    for (const f of this.frames) {
      if (!f.source && this.evidence.queue.includes(f)) continue;
      clearImmediate(f.encoding);
      f.encoding = undefined;
    }
    this.frames = [];
    this.evidence = new Evidence();
    this.requested = [];
    this.recalled = 0;
    this.reading = undefined;
  }
  dialogueBudget(base) {
    // Reserve output, the current screen and crop, 10 past images, and
    // headroom for tools, visual findings and up to twelve action receipts.
    return Math.max(
      0,
      visualWindow -
        summaryBudget -
        16384 -
        12 * 4096 -
        56000 -
        size(base) -
        size(this.goal),
    );
  }
  // Compare against the entire window. Returning to a previous app must
  // not fill the history with copies of the same two screens.
  observe(frame, url, view, display) {
    if (this.display !== display) {
      this.reset();
      this.evidence.display = this.display = display;
    }
    if (!url || !view) return [];
    const same = (f) => diffScore(f.view, view) < 1.5;
    const latest = this.frames.at(-1);
    const refs = this.frames.filter((f) => !same(f)).slice(-10);
    if (!latest || !same(latest)) {
      const current = { frame, view };
      if (url.length <= 850000) current.source = url;
      if (this.compactFrame) {
        current.encoding = setImmediate(() => {
          current.encoding = undefined;
          try {
            const pair = this.compactFrame(view);
            if (pair?.recent?.length <= 300000) current.recent = pair.recent;
            if (pair?.older?.length <= 80000) current.older = pair.older;
          } catch {
            /* The full frame is still usable. */
          }
        });
      } else if (url.length <= 180000) current.recent = current.older = url;
      this.frames = [...refs, current];
      if (this.dialogue?.settings.summarize && this.wire?.summarize)
        this.evidence.enqueue(current);
      for (const f of this.frames.slice(0, -2))
        if (f.recent) f.source = undefined;
    }
    this.recalled = 0;
    if (!this.historyLimit) return [];
    const selected = refs
      .map((f, i) => ({
        frame: f.frame,
        image: i >= refs.length - 3 ? (f.recent ?? f.older) : f.older,
      }))
      .filter((f) => f.image);
    for (const id of this.requested) {
      const image = this.picture(id);
      if (!image) continue;
      const i = selected.findIndex((f) => f.frame === id);
      if (i >= 0) selected.splice(i, 1);
      selected.push({ frame: id, image, recalled: true });
      this.recalled++;
    }
    this.requested = [];
    return selected
      .slice(-this.historyLimit)
      .sort((a, b) => a.frame - b.frame)
      .flatMap(({ frame, image, recalled }) => [
        {
          type: "input_text",
          text: JSON.stringify({
            frame,
            recalled,
            referenceOnly: "Past screen. Do not act here.",
          }),
        },
        { type: "input_image", image_url: image },
      ]);
  }
  workspace(step, frame, image) {
    const t = this.dialogue.trajectory;
    if (!this.taskId || !t || this.dialogue.active !== this.turn) return;
    if (step.action === "remember") {
      if ([step.title, step.text].some((s) => safeText(s, this.key) !== s))
        return;
      return (this.material = t.keep(
        this.taskId,
        this.display,
        this.turn.id,
        {
          key: step.title,
          text: step.text,
          kind: "draft",
          frame,
        },
        image,
      ));
    }
    if (step.material || step.query) {
      if (this.recalls >= 4) return;
      const matches = t.workspace.filter(
        (w) =>
          w.display === this.display &&
          (step.material
            ? w.id === step.material
            : [w.key, w.text].some((s) =>
                s?.toLowerCase().includes(step.query.toLowerCase()),
              )),
      );
      if (!matches.length) return;
      this.recalls++;
      this.matches = matches.slice(-8).map((w) => w.id);
      return (this.material = matches.at(-1).id);
    }
    return this.recall(step.frames);
  }
  picture(id) {
    return (
      this.dialogue?.trajectory?.picture(id, this.display) ??
      this.evidence.archive.get(id)
    );
  }
  recall(ids) {
    if (!this.historyLimit || !Array.isArray(ids) || this.recalls >= 4)
      return false;
    const found = [...new Set(ids)]
      .filter((id) => Number.isSafeInteger(id) && this.picture(id))
      .slice(0, 2);
    if (!found.length) return false;
    this.requested = found;
    this.recalls++;
    return true;
  }
  eligible() {
    return (
      !!this.wire.summarize &&
      this.dialogue.active === this.turn &&
      this.dialogue.settings.summarize &&
      !this.signal.aborted &&
      !this.busy()
    );
  }
  context() {
    return {
      request: safeText(excerpt(this.goal, 1900), this.key),
      previous: this.facts,
    };
  }
  // Extraction uses the same preemptible slot as history compaction.
  // Resolve our own promise on abort, even if a provider ignores its signal.
  requestExtraction(build, accept, delay) {
    const d = this.dialogue;
    const { promise, resolve } = Promise.withResolvers();
    const controller = new AbortController();
    let timer, started;
    const finish = (status, stats) => {
      if (d.background !== job) return;
      clearTimeout(timer);
      this.reading = undefined;
      this.signal.removeEventListener("abort", stop);
      d.background = this.job = undefined;
      const elapsed = started && Math.round(performance.now() - started);
      this.report?.("visual", { status, elapsed, ...stats });
      resolve();
    };
    const job = {
      waiting: true,
      cancel: (reason) => {
        finish(reason);
        controller.abort();
      },
    };
    const stop = () => job.cancel("cancelled");
    this.signal.addEventListener("abort", stop, { once: true });
    const run = async () => {
      if (d.background !== job) return;
      if (!this.eligible()) return job.cancel("preempted");
      job.waiting = false;
      let input;
      try {
        input = build();
      } catch {
        return job.cancel("failed");
      }
      if (!input) return job.cancel("cancelled");
      started = performance.now();
      timer = setTimeout(() => {
        this.failure();
        job.cancel("timeout");
      }, 10000);
      this.report?.("visual", { status: "running" });
      let stats;
      try {
        const reply = await this.wire.summarize(
          this.model,
          extract,
          input,
          controller.signal,
        );
        if (d.background !== job) return;
        if (!this.eligible()) return job.cancel("preempted");
        stats = { tokens: reply.tokens, estimated: reply.estimated };
        if (Number.isSafeInteger(reply.tokens) && reply.tokens > 0)
          this.usage?.(reply.tokens, reply.estimated);
        accept(reply.text);
        finish("success", { ...stats, count: this.facts.length });
      } catch (error) {
        if (d.background !== job) return;
        if (!this.single && [400, 413, 422].includes(error?.status))
          this.single = true;
        else this.failure();
        finish(stats ? "invalid" : "failed", stats);
      }
    };
    this.job = d.background = job;
    this.report?.("visual", { status: "queued" });
    timer = setTimeout(run, delay);
    timer.unref?.();
    return promise;
  }
  failure() {
    this.evidence.failed(this.reading);
    this.next =
      performance.now() +
      Math.min(30000, 2500 * 2 ** Math.min(4, this.failures++));
  }
  schedule() {
    if (!this.eligible()) return;
    // A pending extraction cooldown must not block ready compaction. Never
    // interrupt an in-flight read or dequeue any of its source frames.
    const t = this.dialogue.trajectory;
    if (
      t &&
      this.taskId &&
      this.job?.waiting &&
      this.job === this.dialogue.background &&
      weight(t.pending) >= 5 &&
      Date.now() >= t.retryAt
    )
      this.job.cancel("preempted");
    if (this.dialogue.background) return;
    if (this.taskId && this.dialogue.trajectory) {
      const { turn, signal, report, usage, key, busy } = this;
      const job = compact(this.dialogue, this.wire, this.model, {
        turn,
        signal,
        report,
        usage,
        key,
        busy,
      });
      if (job) {
        this.job = this.dialogue.background;
        return job;
      }
    }
    if (!this.evidence.queue.length) return;
    const state = this.evidence;
    return this.requestExtraction(
      () => {
        const empty = state.queue.filter((f) => !picture(f) && !f.encoding);
        state.retire(empty);
        state.skipped += empty.length;
        const frames = (this.reading = state.queue
          .filter(picture)
          .slice(0, this.single ? 1 : 2));
        if (!frames.length) return;
        this.next = performance.now() + 2500;
        return [
          { type: "input_text", text: JSON.stringify(this.context()) },
          ...frames.flatMap((f) => [
            { type: "input_text", text: JSON.stringify({ frame: f.frame }) },
            { type: "input_image", image_url: picture(f) },
          ]),
        ];
      },
      (text) => {
        const fresh = additions(text, this.reading, this.key);
        state.commit(this.reading, fresh);
        for (const item of fresh)
          this.dialogue.trajectory?.keep(
            this.taskId,
            this.display,
            this.turn.id,
            item,
            picture(this.reading.find((f) => f.frame === item.frame)),
          );
        this.failures = 0;
      },
      Math.max(0, this.next - performance.now()),
    );
  }
}
module.exports = { VisualMemory, visualWindow };
