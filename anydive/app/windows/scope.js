const { setTimeout: delay } = require("node:timers/promises");
const { randomUUID } = require("node:crypto");
const { Capture } = require("../pilot/capture");

function win32() {
  const ffi = require("koffi");
  const user = ffi.load("user32.dll");
  const active = user.func("uintptr_t GetForegroundWindow()");
  const focus = user.func("int SetForegroundWindow(uintptr_t)");
  const visible = user.func("int IsWindowVisible(uintptr_t)");
  const minimized = user.func("int IsIconic(uintptr_t)");
  const owner = user.func(
    "uint32_t GetWindowThreadProcessId(uintptr_t, _Out_ uint32_t *)",
  );
  const frame = ffi
    .load("dwmapi.dll")
    .func("int DwmGetWindowAttribute(uintptr_t, uint32_t, void *, uint32_t)");
  const root = user.func("uintptr_t GetAncestor(uintptr_t, uint32_t)");
  const point = ffi.struct({ x: "int32_t", y: "int32_t" });
  const hit = user.func("WindowFromPoint", "uintptr_t", [point]);
  return {
    active,
    focus,
    at: (p) => root(hit(p), 2),
    pid(handle) {
      const pid = [0];
      return owner(handle, pid) && pid[0];
    },
    bounds(handle) {
      const r = Buffer.alloc(16);
      if (!visible(handle) || minimized(handle) || frame(handle, 9, r, 16))
        return null;
      const x = r.readInt32LE(),
        y = r.readInt32LE(4);
      return {
        x,
        y,
        width: r.readInt32LE(8) - x,
        height: r.readInt32LE(12) - y,
      };
    },
  };
}
const unavailable = () => {
  throw Error("Selected window changed. Select it again.");
};
const same = (a, b) =>
  ["x", "y", "width", "height"].every((k) => a[k] === b[k]);
class WindowScope {
  constructor(screen, capturer, api = win32()) {
    Object.assign(this, { screen, capturer, api });
    this.choices = new Map();
  }
  async list() {
    const sources = await this.capturer.getSources({
      types: ["window"],
      thumbnailSize: { width: 0, height: 0 },
    });
    this.choices.clear();
    for (const source of sources) {
      const match = /^window:(\d+):\d+$/.exec(source.id);
      if (!match || !source.name) continue;
      const handle = Number(match[1]);
      const pid = this.api.pid(handle);
      if (!pid || pid === process.pid || !this.api.bounds(handle)) continue;
      this.choices.set(randomUUID(), {
        handle,
        pid,
        source: source.id,
        name: source.name.slice(0, 160),
      });
    }
    return Array.from(this.choices, ([id, { name }]) => ({ id, name }));
  }
  select(id) {
    const target = id === null ? null : this.choices.get(id);
    if (target === undefined) unavailable();
    if (target) this.readBounds(target);
    this.target = target;
    this.choices.clear();
    return target?.name || "";
  }
  readBounds(target = this.target) {
    if (!target || this.api.pid(target.handle) !== target.pid) unavailable();
    const rect = this.api.bounds(target.handle);
    if (!rect) unavailable();
    const b = this.screen.screenToDipRect(null, rect);
    if (b.width < 32 || b.height < 32) unavailable();
    return b;
  }
  async activate() {
    const target = this.target;
    this.readBounds();
    if (this.api.active() !== target.handle) this.api.focus(target.handle);
    // Windows may deliver the activation message on a different UI queue.
    for (let i = 0; i < 10 && this.api.active() !== target.handle; i++)
      await delay(18);
    if (this.target !== target || this.api.active() !== target.handle)
      unavailable();
    target.bounds = this.readBounds();
  }
  check(point) {
    const b = this.readBounds();
    const { handle, bounds } = this.target;
    if (!bounds || !same(bounds, b) || this.api.active() !== handle)
      unavailable();
    if (
      point &&
      (point.x < b.x ||
        point.y < b.y ||
        point.x >= b.x + b.width ||
        point.y >= b.y + b.height ||
        this.api.at(this.screen.dipToScreenPoint(point)) !== handle)
    )
      unavailable();
    return b;
  }
  async image(signal, detail = false) {
    const target = this.target,
      b = this.check();
    const image = await this.thumbnail(target, b, detail);
    signal?.throwIfAborted();
    if (target !== this.target) unavailable();
    this.check();
    return image;
  }
  async thumbnail(target, b, detail = false) {
    const scale = Math.min(
      this.screen.getDisplayMatching(b).scaleFactor,
      (detail ? 4096 : 1440) / Math.max(b.width, b.height),
    );
    const size = {
      width: Math.round(b.width * scale),
      height: Math.round(b.height * scale),
    };
    const sources = await this.capturer.getSources({
      types: ["window"],
      thumbnailSize: size,
    });
    const image = sources.find((s) => s.id === target.source)?.thumbnail;
    if (!image || image.isEmpty()) unavailable();
    const { width, height } = image.getSize();
    if (Math.abs((width * b.height) / (height * b.width) - 1) > 0.03)
      unavailable();
    return image;
  }
}

// A scoped Pilot session gets one virtual display. Never substitute a screen if the window closes.
class WindowCapture extends Capture {
  constructor(scope) {
    super({ screen: scope.screen, api: null });
    this.scope = scope;
  }
  displays() {
    return [{ id: this.scope.target.handle, bounds: this.scope.check() }];
  }
  async image(region, signal) {
    signal.throwIfAborted();
    const start = performance.now();
    let img = await this.scope.image(signal, !!region?.w);
    if (region?.w) {
      const { width, height } = img.getSize();
      const { x, y, w, h } = region;
      img = img.crop({
        x: Math.floor((x * width) / 1000),
        y: Math.floor((y * height) / 1000),
        width: Math.max(1, Math.floor((w * width) / 1000)),
        height: Math.max(1, Math.floor((h * height) / 1000)),
      });
    }
    const t = performance.now();
    const url = "data:image/jpeg;base64," + img.toJPEG(88).toString("base64");
    return {
      url,
      source: "window",
      size: img.getSize(),
      age: performance.now() - start,
      encode: performance.now() - t,
    };
  }
}
function validateScope(steps) {
  const held = new Set();
  for (const { action, text } of steps) {
    if (action === "keydown") held.add(text);
    if (action === "keyup") held.delete(text);
    if (action === "release") held.clear();
    const keys = [...held, ...(text || "").split("+")];
    if (
      ["display", "open", "create_text", "record", "copy_region"].includes(
        action,
      ) ||
      (["keydown", "hotkey", "press"].includes(action) &&
        (keys.some((k) => ["alt", "meta", "cmd"].includes(k)) ||
          (keys.some((k) => ["ctrl", "primary"].includes(k)) &&
            keys.includes("escape"))))
    )
      throw Error("This action can leave the selected window.");
  }
}
module.exports = { WindowScope, WindowCapture, validateScope };
