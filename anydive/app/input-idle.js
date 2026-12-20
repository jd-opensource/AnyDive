const { setTimeout: delay } = require("node:timers/promises");

// Cursor noise of a few logical pixels is not a new interaction. Button,
// wheel and keyboard activity resets the quiet period even at a fixed point.
async function waitForInputIdle({
  sample,
  signal,
  quietMs = 1500,
  now = () => performance.now(),
  wait = (ms) => delay(ms, null, { signal }),
}) {
  let previous, quietSince;
  for (;;) {
    signal.throwIfAborted();
    const current = await sample();
    signal.throwIfAborted();
    const time = now();
    const moved =
      !previous ||
      Math.hypot(
        current.point.x - previous.point.x,
        current.point.y - previous.point.y,
      ) > 3;
    const changed = !previous || current.activity !== previous.activity;
    if (moved || changed || current.held || current.blocked) quietSince = time;
    if (moved || changed || !previous) previous = current;
    if (!current.held && !current.blocked && time - quietSince >= quietMs)
      return;
    await wait(50);
  }
}
module.exports = { waitForInputIdle };
