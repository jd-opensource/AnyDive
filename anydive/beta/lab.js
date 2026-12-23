const { randomUUID } = require("node:crypto");
const { cases } = require("./cases");
const CASE_VERSION = 4;

class BetaLab {
  deck = cases();

  // Every checkpoint after an interruption gets the same run ID. Grades
  // describe the user's verdict for a run, not the model's completion status.
  snapshot(journal) {
    const seen = new Set(),
      recent = [];
    for (const row of journal.rows) {
      const run = row.beta;
      if (!run || seen.has(run.runId)) continue;
      seen.add(run.runId);
      recent.push({
        ...run,
        // Old results remain gradeable, but must not inherit today's task.
        replayable: run.version === CASE_VERSION,
        model: row.model,
        time: row.time,
        state: row.state,
      });
    }
    return {
      deck: this.deck,
      recent,
      enabled: journal.enabled,
      durable: journal.durable,
    };
  }

  change(journal, op, data) {
    if (
      op === "grade" &&
      journal.enabled &&
      ["通过", "失败", "环境不符"].includes(data?.grade)
    ) {
      const rows = journal.rows.filter(
        (row) => row.beta && row.beta.runId === data.runId,
      );
      if (!rows.length) throw Error("记录已清理");
      for (const row of rows) row.beta.grade = data.grade;
      journal.changed();
    } else throw Error("不可用");
  }

  start(journal, selection, scoped) {
    // Resolve only the preset that was displayed. Replays always rebuild the
    // goal, never execute a log entry or reuse a previous desktop observation.
    let item;
    if (selection?.runId) {
      const run = journal.rows.find(
        (row) => row.beta?.runId === selection.runId,
      )?.beta;
      if (run?.version === CASE_VERSION)
        item = cases(run.seed).find((c) => c.id === run.id);
    } else {
      item = this.deck.find(
        (c) => c.id === selection?.id && c.seed === selection.seed,
      );
    }
    if (!item)
      throw Error(
        "旧任务定义已更新，历史评分已保留但不能按新逻辑重跑，请从当前题组开始",
      );
    if (scoped && !item.scoped)
      throw Error("这题需要整个桌面，请先手动切换范围");
    const { id, title, seed, check, prompt } = item;
    return {
      run: {
        version: CASE_VERSION,
        runId: randomUUID(),
        id,
        title,
        seed,
        check,
      },
      prompt,
    };
  }
}
module.exports = { BetaLab };
