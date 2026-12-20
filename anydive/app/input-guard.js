const { setTimeout: delay } = require("node:timers/promises");
// Smart uses the original strict distance during drags and held modifiers.
const limits = {
  autonomous: 5,
  smart: 5,
  sensitive: 5,
  standard: 10,
  controller: 16,
};
function pointerMode(value) {
  if (value === undefined) return "autonomous";
  if (typeof value === "string" && Object.hasOwn(limits, value)) return value;
  return "smart";
}

// Autonomous and Smart share the same input policy. They still differ in
// task continuation and how they handle focus on the command bar.
function usesSmartMovement(mode) {
  const selected = pointerMode(mode);
  return selected === "smart" || selected === "autonomous";
}

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function movedDuringAction(mode, expected, current) {
  return distance(expected, current) > limits[pointerMode(mode)];
}

// Keep the original target across the model wait and execution. Settling a
// bump must never turn the new cursor position into the intended click.
function smartMovement() {
  let previous, started, changed;
  function sample(point, now = performance.now()) {
    if (!previous) {
      previous = sample.origin = point;
      return false;
    }
    const offset = distance(sample.origin, point);
    if (offset >= 120) return true;
    if (sample.pending && now - changed >= 225) {
      sample.pending = false;
      started = undefined;
    }
    // Count the return once. Noise around the starting point must neither
    // extend the quiet period nor join two separate bumps into a takeover.
    if (offset <= limits.smart) {
      if (previous !== sample.origin && sample.pending) changed = now;
      previous = sample.origin;
      started = undefined;
      return false;
    }
    // Keep the last significant sample so slow, deliberate travel adds up.
    if (distance(previous, point) > 2) {
      previous = point;
      started ??= now;
      sample.pending = true;
      changed = now;
      if (now - started >= 300) return true;
    }
    return false;
  }
  sample.pending = false;
  return sample;
}

function watchMovement(mode) {
  if (usesSmartMovement(mode)) return smartMovement();
  const limit = Math.max(6, limits[pointerMode(mode)]);
  let origin, anchor, previous;
  return (point, now = performance.now()) => {
    if (!origin) {
      origin = anchor = point;
      previous = now;
      return false;
    }
    const offset = distance(anchor, point);
    if (offset > limit) return true;
    if (mode === "controller") {
      if (distance(origin, point) > 64) return true;
      const allowance = Math.min(150, Math.max(0, now - previous)) / 40;
      previous = now;
      const fraction = offset ? Math.min(1, allowance / offset) : 0;
      anchor = {
        x: anchor.x + (point.x - anchor.x) * fraction,
        y: anchor.y + (point.y - anchor.y) * fraction,
      };
    }
    return false;
  };
}

const movementPause = "Paused · Pointer moved";
class Takeover extends Error {}

// Discard the obsolete part of a visual plan, keeping the task and its history.
class Reobserve extends Error {
  constructor(reason = "Display changed") {
    super(
      reason +
        ". Remaining steps skipped. Check the new screenshot and continue without repeating completed input.",
    );
  }
}

const clickPause = "Paused · Mouse click detected";

function watchClicks(driver) {
  if (!driver?.clickCount) return;
  let initial = driver.clickCount();
  return {
    changed: () => driver.clickCount() !== initial,
    acknowledge: () => {
      initial = driver.clickCount();
    },
  };
}
function watchPhysicalMotion(driver) {
  if (!driver?.pointerActivity) return;
  const initial = driver.pointerActivity();
  return { changed: () => driver.pointerActivity() !== initial };
}

function inputReason(driver, focused) {
  if (driver.physicalClick?.()) return clickPause;
  if (driver.typing()) return "Paused · Keyboard input detected";
  if (focused) return "Paused · Input bar focused";
}

// Both executors use this gate before dispatch. Never sleep while holding
// a button or modifier. An explicit takeover always preempts the grace period.
function actionGuard({
  mode,
  motion,
  point,
  taken,
  checkContext,
  move,
  alignPhysical,
  signal,
  clicks,
  physicalMotion,
}) {
  const smart = usesSmartMovement(mode);
  const autonomous = pointerMode(mode) === "autonomous";
  const pointerChanged = () => {
    // A stale/failed posted move needs a new observation, not a claim that
    // the user moved the mouse. Coordinates are never trusted in either case.
    if (physicalMotion && !physicalMotion.changed())
      throw new Reobserve("Pointer position changed without physical movement");
    throw new Takeover(movementPause);
  };
  return async function check(
    target,
    { strict = false, align = false, postedFrom } = {},
  ) {
    if (smart && (!motion?.origin || distance(motion.origin, target))) {
      motion = smartMovement();
      motion(target);
    }
    const landingDeadline = postedFrom && performance.now() + 300;
    let corrected = false,
      deadline;
    for (;;) {
      signal?.throwIfAborted();
      const current = await point();
      signal?.throwIfAborted();
      checkContext?.();
      const reason = taken() || (clicks?.changed() && clickPause);
      if (reason)
        throw new Takeover(
          typeof reason === "string" ? reason : "Paused · You took control",
        );
      // Quartz posts moves asynchronously. Only the unchanged pre-move
      // position can be stale. Always check takeover and cancellation above.
      if (
        !strict &&
        postedFrom &&
        postedFrom.x === current.x &&
        postedFrom.y === current.y &&
        movedDuringAction(mode, target, current)
      ) {
        if (performance.now() >= landingDeadline) pointerChanged();
        await delay(10, null, { signal });
        continue;
      }
      postedFrom = undefined;
      if (!smart || strict) {
        if (movedDuringAction(mode, target, current)) pointerChanged();
        if (align) alignPhysical?.(target);
        return current;
      }
      if (motion(current)) pointerChanged();
      if (corrected) {
        if (distance(target, current)) {
          if (!autonomous)
            throw new Takeover("Paused · The pointer moved off target");
          // Poll for a delayed move without ignoring physical input.
          if (performance.now() >= deadline)
            throw new Reobserve("Pointer did not reach the target");
          await delay(10, null, { signal });
          continue;
        }
        motion = smartMovement();
        motion(target);
        return current;
      }
      if (motion.pending) {
        await delay(20, null, { signal });
        continue;
      }
      if (!align) return current;
      if (alignPhysical) {
        // A physical pixel can round to a neighbouring logical point on Windows.
        alignPhysical(target, current);
        return current;
      }
      if (!distance(target, current)) return current;
      // Wheel events and some platforms' clicks act at the physical pointer.
      // Retry once, then verify the actual position before dispatch.
      corrected = true;
      if (autonomous) deadline = performance.now() + 300;
      await move(target);
      await delay(autonomous ? 10 : 15, null, { signal });
    }
  };
}

class PointerAlignmentError extends Error {
  constructor() {
    super("Could not verify the pointer position.");
  }
}

function alignWindowsPointer(target, screen, driver, mode, settled) {
  // At fractional scaling Electron can report the neighbouring logical
  // coordinate even when GetCursorPos exactly matches SetCursorPos.
  const physical = screen.dipToScreenPoint(target);
  for (let attempt = 0; ; attempt++) {
    const actual = driver.cursorPosition();
    if (actual.x === physical.x && actual.y === physical.y) return;
    // Only the first correction may use a position already cleared by Smart.
    // New movement, including drift after the correction, uses the strict limit.
    const observed = screen.screenToDipPoint(actual);
    const cleared =
      attempt === 0 &&
      usesSmartMovement(mode) &&
      settled &&
      distance(target, settled) < 120 &&
      distance(target, observed) < 120 &&
      distance(observed, settled) < 1.5;
    if (
      driver.typing() ||
      driver.physicalClick() ||
      (!cleared &&
        movedDuringAction(mode, screen.screenToDipPoint(physical), observed))
    )
      throw new Takeover("Paused · You took control");
    if (attempt === 2) throw new PointerAlignmentError();
    driver.move(physical);
  }
}

function windowsTyping(held, ignored) {
  for (let vk = 8; vk < 223; vk++) {
    if (vk >= 0xc3 && vk <= 0xda) continue;
    if (!ignored?.has(vk) && held(vk) < 0) return true;
  }
  return false;
}

module.exports = {
  Reobserve,
  Takeover,
  inputReason,
  clickPause,
  watchClicks,
  watchPhysicalMotion,
  movementPause,
  actionGuard,
  pointerMode,
  usesSmartMovement,
  movedDuringAction,
  watchMovement,
  PointerAlignmentError,
  alignWindowsPointer,
  windowsTyping,
};
