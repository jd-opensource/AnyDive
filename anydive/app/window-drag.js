class WindowDrag {
  constructor(regions, { enabled, send, window }) {
    this.send = send;
    this.window = window;
    for (const region of regions) {
      region.addEventListener("pointerdown", (event) => {
        if (
          !enabled() ||
          event.button !== 0 ||
          event.isPrimary === false ||
          event.target.closest(
            "button, input, textarea, select, a, summary, [contenteditable]",
          )
        )
          return;
        event.preventDefault();
        this.stop();
        this.active = { region, id: event.pointerId };
        region.setPointerCapture(event.pointerId);
        send("windowDrag", "start", this.point(event));
      });
      region.addEventListener("pointermove", (event) => {
        if (this.active?.id !== event.pointerId) return;
        if (!(event.buttons & 1)) return this.stop();
        this.next = this.point(event);
        if (this.frame !== undefined) return;
        this.frame = window.requestAnimationFrame(() => {
          this.frame = undefined;
          if (this.active) send("windowDrag", "move", this.next);
        });
      });
      region.addEventListener("pointerup", (event) => {
        if (this.active?.id !== event.pointerId) return;
        send("windowDrag", "end", this.point(event));
        this.stop(false);
      });
      for (const event of ["pointercancel", "lostpointercapture"])
        region.addEventListener(event, () => this.stop());
    }
    window.addEventListener("blur", () => this.stop());
  }
  point(event) {
    return { x: event.screenX, y: event.screenY };
  }
  stop(notify = true) {
    if (this.frame !== undefined) this.window.cancelAnimationFrame(this.frame);
    this.frame = undefined;
    const active = this.active;
    this.active = null;
    if (!active) return;
    if (active.region.hasPointerCapture(active.id))
      active.region.releasePointerCapture(active.id);
    if (notify) this.send("windowDrag", "cancel");
  }
}

if (typeof module !== "undefined") module.exports = { WindowDrag };
else
  new WindowDrag([document.querySelector("#settings > header"), $("command")], {
    enabled: () => prefs?.platform === "darwin",
    send: (...args) => anydive.send(...args),
    window,
  });
