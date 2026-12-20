// Keep settings at the normal window level, and move our own window without
// relying on macOS's hit testing for transparent, frameless drag regions.
class MacWindow {
  constructor(window, screen) {
    this.window = window;
    this.screen = screen;
    window.setMovable(true);
    for (const event of ["blur", "hide", "closed"])
      window.on(event, () => this.cancelDrag());
    this.setSettings(false);
  }
  setSettings(settings) {
    if (this.settings === settings || this.window.isDestroyed()) return;
    this.cancelDrag();
    this.settings = settings;
    this.window.setAlwaysOnTop(!settings, "floating");
    this.window.setVisibleOnAllWorkspaces(!settings, {
      visibleOnFullScreen: !settings,
      skipTransformProcessType: true,
    });
  }
  cancelDrag() {
    this.dragging = null;
  }
  drag(action, point) {
    if (action === "cancel") return this.cancelDrag();
    if (
      this.window.isDestroyed() ||
      !this.window.isVisible() ||
      !["start", "move", "end"].includes(action) ||
      !point ||
      ![point.x, point.y].every(
        (value) => Number.isFinite(value) && Math.abs(value) < 1000000,
      )
    )
      return;
    if (action === "start") {
      this.dragging = { point, bounds: this.window.getBounds() };
      return;
    }
    if (!this.dragging) return;
    const { point: start, bounds } = this.dragging;
    const area = this.screen.getDisplayNearestPoint({
      x: Math.round(point.x),
      y: Math.round(point.y),
    }).workArea;
    const x = Math.max(
      area.x,
      Math.min(
        bounds.x + point.x - start.x,
        area.x + Math.max(0, area.width - bounds.width),
      ),
    );
    const y = Math.max(
      area.y,
      Math.min(
        bounds.y + point.y - start.y,
        area.y + Math.max(0, area.height - bounds.height),
      ),
    );
    this.window.setPosition(Math.round(x), Math.round(y), false);
    if (action === "end") this.cancelDrag();
  }
}

module.exports = { MacWindow };
