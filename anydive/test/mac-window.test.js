const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { MacWindow } = require("../app/mac-window");
const { BarBounds } = require("../app/bar-bounds");

function fixture() {
  const window = new EventEmitter();
  const area = { x: 0, y: 24, width: 1440, height: 876 };
  let bounds = { x: 100, y: 100, width: 480, height: 600 };
  Object.assign(window, {
    isDestroyed: () => false,
    isVisible: () => true,
    setMovable: () => {},
    getBounds: () => ({ ...bounds }),
    setPosition: (x, y) => {
      bounds = { ...bounds, x, y };
    },
    setAlwaysOnTop: (value) => {
      window.onTop = value;
    },
    setVisibleOnAllWorkspaces: (value) => {
      window.allSpaces = value;
    },
  });
  const display = {
    getDisplayNearestPoint: (p) => ({
      workArea: p.x < 0 ? { ...area, x: -1440 } : area,
    }),
  };
  return { window, area, behavior: new MacWindow(window, display) };
}

test("settings use a normal window level and the compact bar resumes floating", () => {
  const { window, behavior } = fixture();
  assert.equal(window.onTop, true);
  behavior.setSettings(true);
  assert.equal(window.onTop, false);
  assert.equal(window.allSpaces, false);
  behavior.setSettings(false);
  assert.equal(window.onTop, true);
  assert.equal(window.allSpaces, true);
});

test("dragged settings retain their anchor through caption and size changes", () => {
  const { window, behavior, area } = fixture();
  const layout = new BarBounds();
  layout.place(area, window.getBounds(), 600, true);
  behavior.drag("start", { x: 150, y: 130 });
  behavior.drag("move", { x: 310, y: 230 });
  behavior.drag("end", { x: 310, y: 230 });
  const moved = window.getBounds();
  assert.deepEqual(moved, { x: 260, y: 200, width: 480, height: 600 });
  const compact = layout.place(area, moved, 62);
  assert.equal(compact.x + compact.width / 2, moved.x + moved.width / 2);
  assert.equal(compact.y, 200);
  assert.deepEqual(layout.place(area, compact, 600, true), moved);
  behavior.drag("move", { x: 900, y: 900 });
  assert.deepEqual(window.getBounds(), moved);
});

test("dragging crosses displays and keeps the window accessible at their edges", () => {
  const { window, behavior } = fixture();
  behavior.drag("start", { x: 150, y: 130 });
  behavior.drag("move", { x: -500, y: 140 });
  assert.equal(window.getBounds().x, -550);
  behavior.drag("end", { x: -2000, y: -900 });
  assert.deepEqual(window.getBounds(), {
    x: -1440,
    y: 24,
    width: 480,
    height: 600,
  });
});

test("losing focus, hiding and cancelling cannot leave a window following the pointer", () => {
  for (const event of ["blur", "hide", "closed", "cancel"]) {
    const { window, behavior } = fixture();
    behavior.drag("start", { x: 150, y: 130 });
    if (event === "cancel") behavior.drag("cancel");
    else window.emit(event);
    const before = window.getBounds();
    behavior.drag("move", { x: 500, y: 250 });
    assert.deepEqual(window.getBounds(), before);
  }
});
