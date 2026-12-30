const { describe, summaryBudget } = require("./trajectory");
const { size, excerpt } = require("./memory");

function buildHistory(
  t,
  {
    task,
    display,
    query = "",
    requested,
    matches,
    compact = false,
    notes = [],
  },
) {
  const local = (b) => b.display === display;
  const recent = t.recent.filter(local);
  const pending = t.pending.filter(local);
  const materials = t.workspace.filter(local);
  const history = {
    version: t.version || undefined,
    unavailableThrough: t.unavailableThrough,
    expiredThrough: t.expiredThrough,
    summaryDelayed: t.failures > 0 || undefined,
    workspaceFull: t.full || undefined,
  };
  if (recent.length) history.recent = recent.map(describe);
  if (pending.length) {
    history.pendingActions = pending.slice(compact ? -5 : 0).map(describe);
    history.pendingBatches = pending.length;
  }
  const frames = new Set();
  for (const b of [...pending, ...recent]) {
    if (b.images[0]) frames.add(b.frame);
    if (b.after?.images[0]) frames.add(b.after.frame);
  }
  for (const w of materials) if (w.image) frames.add(w.frame);
  if (frames.size && !compact) history.availableFrames = [...frames];
  const material = materials.find((w) => w.id === requested);
  if (material) {
    const { image, display, task, ...entry } = material;
    history.recalledMaterial = entry;
  }
  if (materials.length) {
    const needle = query.toLowerCase();
    const score = (w) =>
      4 * Number(!!matches?.includes(w.id)) +
      Number(w.task === task) +
      2 * Number(!!w.key && needle.includes(w.key.toLowerCase()));
    history.workspace = materials
      .slice()
      .reverse()
      .sort((a, b) => score(b) - score(a))
      .slice(0, compact ? 5 : 32)
      .map(
        ({ id, turn, frame, version, previous, key, kind, status, text }) => ({
          id,
          turn,
          frame,
          version,
          previous,
          status,
          kind,
          title: excerpt(key || text, 64),
        }),
      );
  }
  let room = (compact ? 1200 : summaryBudget) - size(notes);
  const summaries = [];
  for (const row of t.summaries.filter(local).reverse()) {
    const { display, ...item } = row;
    room -= size(item);
    if (room < 0) break;
    summaries.push(item);
  }
  if (summaries.length) history.summaries = summaries.reverse();
  if (Object.values(history).some((x) => x !== undefined)) return history;
}
module.exports = { buildHistory };
