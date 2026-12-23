// Interactive integration test. Only ever target the private child process.
const { app, screen, desktopCapturer } = require("electron");
const { spawn } = require("node:child_process");
const { createInterface } = require("node:readline");
const { randomUUID } = require("node:crypto");
const { setTimeout: wait } = require("node:timers/promises");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const {
  WindowScope,
  WindowCapture,
  validateScope,
} = require("../app/windows/scope");
const { execute } = require("../app/pilot/execute");
const { alignWindowsPointer } = require("../app/input-guard");
const { parse } = require("../app/pilot/dsl");
if (process.platform !== "win32") throw Error("Windows only");
const dir = fs.mkdtempSync(path.join(app.getPath("temp"), "anydive-win32-"));
app.setPath("userData", dir);
async function exercise() {
  const display = screen.getPrimaryDisplay();
  console.log(
    "Primary display (DIP)",
    display.size,
    "scale",
    display.scaleFactor,
  );
  const title = "AnyDive " + randomUUID();
  const child = spawn(
    process.execPath,
    [path.join(__dirname, "window-fixture.js"), title],
    { windowsHide: true, stdio: ["ignore", "pipe", "inherit"] },
  );
  const events = new Set();
  createInterface({ input: child.stdout }).on("line", (line) =>
    events.add(line),
  );
  async function expectEvent(name, timeout, message) {
    const deadline = performance.now() + timeout;
    while (
      !events.has(name) &&
      child.exitCode === null &&
      performance.now() < deadline
    )
      await wait(50);
    assert(events.has(name), message);
  }
  try {
    await expectEvent("READY", 9000, "Fixture did not start");
    await wait(300);
    const scope = new WindowScope(screen, desktopCapturer);
    let id;
    for (let i = 0; i < 15 && !id; i++) {
      const list = await scope.list();
      id = list.find(
        (w) =>
          scope.choices.get(w.id)?.pid === child.pid && w.name.includes(title),
      )?.id;
      if (!id && !i)
        console.log(
          "Fixture windows",
          list.filter((w) => scope.choices.get(w.id)?.pid === child.pid),
        );
      if (!id) await wait(150);
    }
    assert(id, "Child missing from window picker");
    scope.select(id);
    assert.equal(scope.target.pid, child.pid);
    console.log("Found private Electron window and verified its owner.");
    const thumb = await scope.thumbnail(scope.target, scope.readBounds());
    const sample = thumb.resize({ width: 1, height: 1 }).toBitmap();
    console.log("Window thumbnail", thumb.getSize(), scope.readBounds());
    assert(sample[0] > sample[2] + 20, "Expected the light blue fixture");
    if (process.argv.includes("--capture-only")) {
      if (scope.api.active() !== scope.target.handle)
        assert.throws(() => scope.check(), /Selected window/);
      console.log("Electron capture passed. No desktop input requested.");
      return;
    }
    const driver = require("../app/native");
    assert(
      driver.inputAvailable(),
      "An active interactive desktop is required. Use --capture-only for background checks.",
    );
    // Use the same activation gate as Pilot. Never click to acquire focus.
    assert(!driver.physicalClick() && !driver.typing(), "Desktop is busy");
    await scope.activate();
    const bounds = scope.check();
    const signal = AbortSignal.timeout(8000);
    const cap = new WindowCapture(scope);
    cap.select(1);
    const image = await scope.image(signal);
    const { width, height } = image.getSize();
    const pixel = image.resize({ width: 1, height: 1 }).toBitmap();
    assert(pixel[0] > pixel[2] + 20, "Expected the light blue fixture");
    console.log(
      "Window-only capture verified",
      width,
      height,
      bounds.width,
      bounds.height,
    );
    const { analyzeView } = require("../app/windows/visual-centers");
    const { centers } = analyzeView(image);
    const button = centers.find(
      ([x, y]) => x > 700 && x < 900 && y > 100 && y < 400,
    );
    assert(button, "Missing visual fixture button: " + JSON.stringify(centers));
    console.log("Verified normalized visual target", button);
    const receipt = { completed: 0 };
    const text = "AnyDive 测试";
    const point = () => screen.getCursorScreenPoint();
    const ctx = {
      point,
      bounds,
      validate: validateScope,
      checkTarget: () => scope.check(),
      taken: () => driver.typing() || driver.physicalClick(),
      smoothClicks: true,
      mode: "standard",
      driver: {
        ...driver,
        move: (p) => driver.move(screen.dipToScreenPoint(p)),
        click(p, ...args) {
          alignWindowsPointer(p, screen, driver, "standard");
          scope.check(p);
          assert.deepEqual(driver.cursorPosition(), screen.dipToScreenPoint(p));
          driver.click(p, ...args);
        },
      },
    };
    await execute(parse("click " + button.join(",")), ctx, signal, receipt);
    await expectEvent("HIT", 1000, "Visual center missed the fixture button");
    await execute(parse("click 500,500"), ctx, signal, receipt);
    await expectEvent(
      "FOCUSED",
      1000,
      "The text box did not receive the second click",
    );
    await cap.frame(null, signal);
    await execute(parse('type "' + text + '"'), ctx, signal, receipt);
    await expectEvent("TYPED", 1500, "Unicode input did not arrive");
    await execute(parse("hotkey ctrl+a"), ctx, signal, receipt);
    await expectEvent("SELECTED", 1000, "Ctrl+A did not select the test text");
    assert.equal(receipt.completed, 4);
    console.log(
      "Real Win32 pointer, clicks, Unicode input and Ctrl+A verified.",
    );
    child.kill();
    await wait(350);
    assert.throws(() => scope.check(), /Selected window/);
    console.log("Closed window invalidated.");
  } finally {
    if (child.exitCode === null && !child.killed) child.kill();
  }
}
app
  .whenReady()
  .then(exercise)
  .then(
    () => app.exit(0),
    (err) => {
      console.error(err);
      app.exit(1);
    },
  );
