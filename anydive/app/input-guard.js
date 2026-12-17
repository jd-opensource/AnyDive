const limits = { sensitive: 5, standard: 10, controller: 16 };
function pointerMode(value, platform = process.platform) {
  if (typeof value === "string" && Object.hasOwn(limits, value)) return value;
  return platform === "win32" ? "standard" : "sensitive";
}

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function movedDuringAction(mode, expected, current) {
  return distance(expected, current) > limits[pointerMode(mode)];
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A posted move lands asynchronously, and later under load (screen capture,
// a busy model). Poll until the cursor reaches the target so a move still in
// flight is not read as the user taking the pointer. Gives up after `timeout`
// ms and leaves the decision to the next movedDuringAction check.
async function settlePointer(
  mode,
  target,
  read,
  { timeout = 300, interval = 10, wait = sleep, live = () => true } = {},
) {
  for (let waited = 0; waited < timeout; waited += interval) {
    if (!live()) return false;
    if (!movedDuringAction(mode, target, await read())) return true;
    await wait(interval);
  }
  return false;
}

function watchMovement(mode) {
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

class PointerAlignmentError extends Error {
  constructor() {
    super("Could not verify the pointer position.");
  }
}

function alignWindowsPointer(target, screen, driver, mode) {
  // At fractional scaling Electron can report the neighbouring logical
  // coordinate even when GetCursorPos exactly matches SetCursorPos.
  const physical = screen.dipToScreenPoint(target);
  for (let attempt = 0; ; attempt++) {
    const actual = driver.cursorPosition();
    if (actual.x === physical.x && actual.y === physical.y) return;
    if (
      driver.typing() ||
      driver.physicalClick() ||
      movedDuringAction(
        mode,
        screen.screenToDipPoint(physical),
        screen.screenToDipPoint(actual),
      )
    )
      throw Error("Paused · You took control");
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
  pointerMode,
  movedDuringAction,
  settlePointer,
  watchMovement,
  PointerAlignmentError,
  alignWindowsPointer,
  windowsTyping,
};
