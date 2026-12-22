// Interactive integration test. Only ever target the private child process.
const { app, screen, desktopCapturer } = require("electron");
const { spawn } = require("node:child_process");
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
  let reply = "";
  child.stdout.on("data", (b) => (reply += b));
  try {
    for (let i = 0; i < 90 && !reply.includes("READY"); i++) await wait(100);
    assert.match(reply, /READY/);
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
    const rect = scope.api.bounds(scope.target.handle);
    const center = {
      x: rect.x + Math.floor(rect.width / 2),
      y: rect.y + Math.floor(rect.height / 2),
    };
    if (scope.api.active() !== scope.target.handle) {
      assert.equal(scope.api.at(center), scope.target.handle);
      assert(!driver.physicalClick() && !driver.typing());
      driver.move(center);
      await wait(60);
      const current = driver.cursorPosition();
      assert.equal(scope.api.at(current), scope.target.handle);
      assert.equal(scope.api.pid(scope.target.handle), child.pid);
      assert(!driver.physicalClick() && !driver.typing());
      driver.click(current, "left", 1);
      await wait(100);
    }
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
    const { controlHints } = require("../app/windows/grounding");
    const hints = await controlHints(
      process.env.ANYDIVE_SMOKE_ASAR
        ? path.join(
            path.dirname(process.env.ANYDIVE_SMOKE_ASAR),
            "ControlHints.exe",
          )
        : path.join(__dirname, "../.build/ControlHints.exe"),
      scope,
      cap.display,
      signal,
    );
    const button = hints.find(
      ([role, x, y]) =>
        role === "Button" && x > 700 && x < 900 && y > 100 && y < 400,
    );
    assert(button, "Missing UIA fixture button: " + JSON.stringify(hints));
    console.log("Verified normalized UIA target", button);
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
    await execute(parse("click " + button.slice(1).join(",")), ctx, signal, {
      completed: 0,
    });
    for (let i = 0; i < 20 && !reply.includes("HIT"); i++) await wait(50);
    assert(reply.includes("HIT"), "UIA center missed the fixture button");
    await execute(parse("click 500,500"), ctx, signal, receipt);
    for (let i = 0; i < 20 && !reply.includes("FOCUSED"); i++) await wait(50);
    assert(
      reply.includes("FOCUSED"),
      "The text box did not receive the second click",
    );
    await cap.frame(null, signal);
    await execute(parse('type "' + text + '"'), ctx, signal, receipt);
    for (
      let i = 0;
      i < 30 && !reply.includes(Buffer.from(text).toString("base64"));
      i++
    )
      await wait(50);
    assert(
      reply.includes(Buffer.from(text).toString("base64")),
      "Unicode input did not arrive",
    );
    assert.equal(receipt.completed, 2);
    console.log("Real Win32 pointer, click and Unicode input verified.");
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
