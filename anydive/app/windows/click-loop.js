const { diffScore } = require("../freefall/change");

// Compare the screens *before* each click. Reusing a button to page through
// changing content is progress. Returning to the same two screens can be a loop.
function clickLoop(sample) {
  const recent = [];
  let checked;
  const near = (a, b) =>
    a && b && Math.abs(a.x - b.x) <= 12 && Math.abs(a.y - b.y) <= 10;
  const same = (a, b) => near(a, b) && diffScore(a.view, b.view) < 1.5;
  return (steps, frame) => {
    const actions = steps.filter(
      (s) => !["observe", "inspect", "sleep", "wait"].includes(s.action),
    );
    if (!actions.length) return;
    const [step] = actions;
    if (
      actions.length !== 1 ||
      !["click", "double", "right"].includes(step.action) ||
      step.x == null ||
      step.deletion
    ) {
      recent.length = 0;
      checked = undefined;
      return;
    }
    const { x, y } = step;
    const next = { x, y, view: sample(frame) };
    if (same(next, checked)) return { pause: true };
    const [a, b, c] = recent;
    if ((same(next, a) && near(next, b)) || (same(next, b) && same(a, c))) {
      checked = next;
      return {
        region: {
          x: Math.min(750, Math.max(0, x - 125)),
          y: Math.min(750, Math.max(0, y - 125)),
          w: 250,
          h: 250,
        },
      };
    }
    // Commit only after the executor has dispatched the click.
    return {
      commit() {
        checked = undefined;
        recent.unshift(next);
        recent.length = Math.min(3, recent.length);
      },
    };
  };
}
module.exports = { clickLoop };
