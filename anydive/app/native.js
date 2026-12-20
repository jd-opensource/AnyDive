const ffi = require("koffi");
const { windowsTyping } = require("./input-guard");
const mac = process.platform === "darwin";
const keys = {
  enter: [36, 13],
  tab: [48, 9],
  space: [49, 32],
  escape: [53, 27],
  backspace: [51, 8],
  delete: [117, 46],
  left: [123, 37],
  right: [124, 39],
  down: [125, 40],
  up: [126, 38],
  home: [115, 36],
  end: [119, 35],
  pageup: [116, 33],
  pagedown: [121, 34],
  primary: [55, 17],
  ctrl: [59, 17],
  shift: [56, 16],
  alt: [58, 18],
  meta: [55, 91],
  "-": [27, 189],
  "=": [24, 187],
  ",": [43, 188],
  ".": [47, 190],
  "/": [44, 191],
  "[": [33, 219],
  "]": [30, 221],
};
[
  0, 11, 8, 2, 14, 3, 5, 4, 34, 38, 40, 37, 46, 45, 31, 35, 12, 15, 1, 17, 32,
  9, 13, 7, 16, 6,
].forEach((code, i) => (keys[String.fromCharCode(97 + i)] = [code, 65 + i]));
[29, 18, 19, 20, 21, 23, 22, 26, 28, 25].forEach(
  (code, i) => (keys[i] = [code, 48 + i]),
);
[122, 120, 99, 118, 96, 97, 98, 100, 101, 109, 103, 111].forEach(
  (code, i) => (keys["f" + (i + 1)] = [code, 112 + i]),
);

function foregroundApplications() {
  const objc = ffi.load("/usr/lib/libobjc.A.dylib");
  const getClass = objc.func("void *objc_getClass(const char *)");
  const selector = objc.func("void *sel_registerName(const char *)");
  const object = objc.func("void *objc_msgSend(void *, void *)");
  const integer = objc.func("int objc_msgSend(void *, void *)");
  const withPid = objc.func("void *objc_msgSend(void *, void *, int)");
  const activate = objc.func(
    "bool objc_msgSend(void *, void *, unsigned long)",
  );
  const running = getClass("NSRunningApplication");
  const byPid = selector("runningApplicationWithProcessIdentifier:");
  const activateWithOptions = selector("activateWithOptions:");
  const workspace = object(
    getClass("NSWorkspace"),
    selector("sharedWorkspace"),
  );
  const front = selector("frontmostApplication");
  const pid = selector("processIdentifier");
  const active = () => {
    const app = object(workspace, front);
    const target = app && integer(app, pid);
    return target > 0 && target !== process.pid ? target : null;
  };
  return {
    active,
    focus(target) {
      if (
        !Number.isSafeInteger(target) ||
        target <= 0 ||
        target === process.pid
      )
        return false;
      const application = withPid(running, byPid, target);
      return !!application && activate(application, activateWithOptions, 2);
    },
    escapeTarget() {
      const target = active();
      if (!target) throw Error("No foreground app to receive Escape.");
      return target;
    },
  };
}

function quartz() {
  const lib = ffi.load(
    "/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices",
  );
  const point = ffi.struct("AnyDivePoint", { x: "double", y: "double" });
  const mouse = lib.func("CGEventCreateMouseEvent", "void *", [
    "void *",
    "int",
    point,
    "int",
  ]);
  const wheel = lib.func(
    "void *CGEventCreateScrollWheelEvent(void *, int, uint32_t, ...)",
  );
  const keyboard = lib.func(
    "void *CGEventCreateKeyboardEvent(void *, uint16_t, bool)",
  );
  const unicode = lib.func(
    "void CGEventKeyboardSetUnicodeString(void *, unsigned long, const void *)",
  );
  const flags = lib.func("void CGEventSetFlags(void *, uint64_t)");
  const field = lib.func(
    "void CGEventSetIntegerValueField(void *, int, int64_t)",
  );
  const post = lib.func("void CGEventPost(int, void *)");
  const postToPid = lib.func("void CGEventPostToPid(int, void *)");
  const release = lib.func("void CFRelease(void *)");
  const idle = lib.func(
    "double CGEventSourceSecondsSinceLastEventType(int, uint32_t)",
  );
  const count = lib.func(
    "uint32_t CGEventSourceCounterForEventType(int, uint32_t)",
  );
  const buttonHeld = lib.func("bool CGEventSourceButtonState(int, uint32_t)");
  const keyHeld = lib.func("bool CGEventSourceKeyState(int, uint16_t)");
  const physicalKeys = [...new Set(Object.values(keys).map(([code]) => code))];
  const sessionTap = 1;
  const emit = (e, pid, tap = sessionTap) => {
    try {
      if (pid === undefined) post(tap, e);
      else postToPid(pid, e);
    } finally {
      release(e);
    }
  };
  function pointer(type, p, button) {
    const e = mouse(null, type, p, button);
    flags(e, heldMask());
    return e;
  }
  return {
    ...foregroundApplications(),
    requestScreen: () => lib.func("bool CGRequestScreenCaptureAccess(void)")(),
    typing: () => idle(1, 10) < 0.032,
    // HID left/right button downs persist across polling gaps. Our generated
    // pointer events enter downstream at the session tap.
    clickCount: () => count(1, 1) + count(1, 3),
    physicalClick: () => Math.min(idle(1, 1), idle(1, 3)) < 0.035,
    pointerActivity: () =>
      [5, 6, 7, 27].reduce((n, type) => n + count(1, type), 0),
    inputActivity: () =>
      [1, 2, 3, 4, 10, 11, 12, 22, 25, 26].reduce(
        (n, type) => n + count(1, type),
        0,
      ),
    inputHeld: () =>
      [0, 1, 2].some((button) => buttonHeld(1, button)) ||
      physicalKeys.some((key) => keyHeld(1, key)),
    move: (p, dragging = false) =>
      emit(pointer(dragging ? 6 : 5, p, 0), undefined, sessionTap),
    mouseButton: (p, down) =>
      emit(pointer(down ? 1 : 2, p, 0), undefined, sessionTap),
    click(p, button, count) {
      const right = button === "right";
      for (let i = 1; i <= count; i++)
        for (const type of right ? [3, 4] : [1, 2]) {
          const e = pointer(type, p, +right);
          field(e, 1, i);
          emit(e, undefined, sessionTap);
        }
    },
    scroll: (dy, dx = 0) => emit(wheel(null, 0, 2, "int", -dy, "int", -dx)),
    key(code, down, mask, pid) {
      const e = keyboard(null, code, down);
      flags(e, mask);
      emit(e, pid);
    },
    type(value) {
      for (const chunk of value.match(/.{1,12}/gsu) || []) {
        for (const down of [true, false]) {
          const e = keyboard(null, 0, down);
          flags(e, 0);
          unicode(e, chunk.length, Buffer.from(chunk, "utf16le"));
          emit(e);
        }
      }
    },
  };
}
function windows() {
  const lib = ffi.load("user32.dll");
  const available = lib.func("int GetCursorPos(void *)");
  const cursor = Buffer.alloc(8);
  const inputAvailable = () => !!available(cursor);
  function requireDesktop() {
    if (!inputAvailable())
      throw Error(
        "Windows desktop input is unavailable. Return to the desktop and try again.",
      );
  }
  const move = lib.func("int SetCursorPos(int, int)");
  const mouse = lib.func(
    "void mouse_event(uint32_t, uint32_t, uint32_t, uint32_t, uintptr_t)",
  );
  const send = lib.func("uint32_t SendInput(uint32_t, const void *, int)");
  const active = lib.func("void *GetForegroundWindow()");
  const focus = lib.func("int SetForegroundWindow(void *)");
  const held = lib.func("int16_t GetAsyncKeyState(int)");
  const injected = new Set();
  let dragging = false;
  const extended = new Set([33, 34, 35, 36, 37, 38, 39, 40, 46]);
  function key(code, down, unicode = false) {
    if (down) requireDesktop();
    // INPUT has a pointer-aligned union on x64 and ARM64.
    const size = process.arch === "ia32" ? 28 : 40;
    const offset = size === 28 ? 4 : 8;
    const b = Buffer.alloc(size);
    b.writeUInt32LE(1);
    b.writeUInt16LE(code, unicode ? offset + 2 : offset);
    b.writeUInt32LE(
      (unicode ? 4 : extended.has(code) ? 1 : 0) | (down ? 0 : 2),
      offset + 4,
    );
    if (!send(1, b, size)) throw Error("Windows blocked input to this window.");
    if (!unicode) {
      // Windows reports both a generic and a side-specific modifier as down.
      const side = { 16: 160, 17: 162, 18: 164 }[code];
      for (const vk of side ? [code, side] : [code])
        if (down) injected.add(vk);
        else injected.delete(vk);
    }
  }
  return {
    active,
    focus,
    inputAvailable,
    cursorPosition() {
      requireDesktop();
      return { x: cursor.readInt32LE(0), y: cursor.readInt32LE(4) };
    },
    typing: () => windowsTyping(held, injected),
    physicalClick: () =>
      (!dragging && held(1) < 0) || held(2) < 0 || held(4) < 0,
    mouseButton(p, down) {
      if (down) requireDesktop();
      mouse(down ? 2 : 4, 0, 0, 0, 0);
      dragging = down;
    },
    move: (p) => {
      if (!move(p.x, p.y)) throw Error("Windows could not move the pointer.");
    },
    click(p, button, count) {
      requireDesktop();
      const flag = button === "right" ? 8 : 2;
      for (let i = 0; i < count; i++) {
        mouse(flag, 0, 0, 0, 0);
        mouse(flag * 2, 0, 0, 0, 0);
      }
    },
    scroll(dy, dx = 0) {
      requireDesktop();
      if (dy) mouse(2048, 0, 0, -dy >>> 0, 0);
      if (dx) mouse(4096, 0, 0, dx >>> 0, 0);
    },
    key: (code, down) => key(code, down),
    type(value) {
      for (let i = 0; i < value.length; i++)
        for (const down of [true, false]) key(value.charCodeAt(i), down, true);
    },
  };
}
const driver = mac ? quartz() : windows();
const modifiers = {
  primary: 1 << 20,
  meta: 1 << 20,
  shift: 1 << 17,
  ctrl: 1 << 18,
  alt: 1 << 19,
};
const pressed = new Set();
const heldMask = () =>
  [...pressed].reduce((mask, key) => mask | modifiers[key], 0);
driver.modifier = (name, down) => {
  if (!Object.hasOwn(modifiers, name)) throw Error("Unsupported modifier");
  if (down) pressed.add(name);
  else pressed.delete(name);
  driver.key(keys[name][mac ? 0 : 1], down, heldMask());
};
driver.press = (value) => {
  const chord = value
    .toLowerCase()
    .split("+")
    .map((s) => s.trim());
  if (
    chord.length > 5 ||
    chord.some(
      (k, i) =>
        !Object.hasOwn(keys, k) ||
        (i < chord.length - 1 && !Object.hasOwn(modifiers, k)),
    )
  )
    throw Error("Unsupported shortcut");
  const pid =
    mac && chord.length === 1 && chord[0] === "escape"
      ? driver.escapeTarget()
      : undefined;
  let mask = heldMask();
  const held = [];
  try {
    for (const k of chord) {
      if (pressed.has(k) || (k === "primary" && pressed.has("meta"))) continue;
      mask |= modifiers[k] || 0;
      driver.key(keys[k][mac ? 0 : 1], true, mask, pid);
      held.unshift(k);
    }
  } finally {
    for (const k of held) {
      mask &= ~(modifiers[k] || 0);
      driver.key(keys[k][mac ? 0 : 1], false, mask, pid);
    }
  }
};
module.exports = driver;
