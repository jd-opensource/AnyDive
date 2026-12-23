// Run against the isolated sample only. Use no saved keys, global screen images or network requests.
const {
  app,
  BrowserWindow,
  desktopCapturer,
  nativeImage,
  screen,
} = require("electron");
const path = require("node:path");
const appRoot = process.env.ANYDIVE_SMOKE_ASAR
  ? path.resolve(process.env.ANYDIVE_SMOKE_ASAR, "app")
  : path.resolve(__dirname, "../app");
const loadApp = (file) => require(path.join(appRoot, file));
const { endpoint } = loadApp("local-services");
const base = endpoint("studio", {});
const assert = require("node:assert/strict");
const { setTimeout: wait } = require("node:timers/promises");
const fs = require("node:fs");
if (process.platform !== "win32") throw Error("Windows only");
const root = fs.mkdtempSync(
  path.join(app.getPath("temp"), "anydive-windows-test-"),
);
app.setPath("userData", root);
app.setPath("temp", root);
for (const name of Object.keys(process.env))
  if (name.endsWith("API_KEY")) delete process.env[name];
const out = path.resolve(".build", "windows-check");
fs.mkdirSync(out, { recursive: true });
const firstLaunch = process.argv.includes("--first-launch");
const beta =
  process.argv.includes("--windows-beta") ||
  loadApp("../package.json").localWindowsBeta === true;
if (!firstLaunch)
  fs.writeFileSync(
    path.join(root, "preferences.json"),
    JSON.stringify({
      provider: "custom",
      models: { custom: "Fixture model" },
      customBaseUrl: base,
      language: "auto",
      onboarded: true,
      dryRun: true, // Imported legacy profiles must also run directly.
      autoVisionProvider: null,
    }),
  );
let bar, workspace;
const find = (name) =>
  BrowserWindow.getAllWindows().find((w) =>
    w.webContents.getURL().endsWith(name + ".html"),
  );
const run = (code, win = bar) => win.webContents.executeJavaScript(code);
async function until(test) {
  for (let i = 0; i < 160; i++) {
    if (await test()) return;
    await wait(30);
  }
  throw Error(
    "Timed out: " + test + " " + (await run('$("answer").textContent')),
  );
}
async function snapshot(win, file) {
  await wait(100);
  const shot = await win.webContents.capturePage();
  assert(!shot.isEmpty());
  fs.writeFileSync(path.join(out, file + ".png"), shot.toPNG());
}
const handoff = "Sample handoff. 交接完成。";
function desktopCall(commands) {
  return Response.json({
    choices: [
      {
        finish_reason: "tool_calls",
        message: {
          role: "assistant",
          tool_calls: [
            {
              id: require("node:crypto").randomUUID(),
              type: "function",
              function: {
                name: "desktop",
                arguments: JSON.stringify({ commands }),
              },
            },
          ],
        },
      },
    ],
  });
}
const simulateMiss = !process.argv.includes("--native");
let calls = 0,
  failure,
  progressSeen = false;
async function point(selector) {
  return run(
    `(()=>{const rect=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
    return {x:Math.round(1000*(rect.left+rect.width/2)/innerWidth),y:Math.round(1000*(rect.top+rect.height/2)/innerHeight)};})()`,
    workspace,
  );
}
let betaRequest;
let disconnect = false;
let desktopFrames = 0,
  desktopRequests = 0;
let clarify = 0;
let draftRequest;
let pointerFailure = false;
const mixedUpdate = "wait, 现在应该打开 wegame，看看我游戏有没有需要更新的";
let desktopTest = false,
  invalidBatch = false;
// Return synthetic desktop pixels. Once a window is selected, reject any display capture.
desktopCapturer.getSources = async ({ types, thumbnailSize }) => {
  if (types.includes("screen")) {
    desktopFrames++;
    assert(desktopTest && !workspace);
    const thumbnail = nativeImage.createFromBitmap(
      Buffer.alloc(64 * 64 * 4, 255),
      { width: 64, height: 64 },
    );
    return [{ display_id: String(screen.getPrimaryDisplay().id), thumbnail }];
  }
  assert.deepEqual(types, ["window"]);
  if (!workspace || workspace.isDestroyed()) return [];
  const handle = workspace.getNativeWindowHandle().readUInt32LE();
  const thumbnail = thumbnailSize.width
    ? (await workspace.webContents.capturePage()).resize(thumbnailSize)
    : undefined;
  return [{ id: `window:${handle}:0`, name: "Test workspace", thumbnail }];
};
const { WindowScope } = loadApp("windows/scope");
const list = WindowScope.prototype.list;
WindowScope.prototype.list = function () {
  const handle = workspace.getNativeWindowHandle().readUInt32LE();
  this.api.pid = (id) =>
    id === handle && !workspace.isDestroyed() ? process.pid + 1 : 0;
  this.api.bounds = () =>
    screen.dipToScreenRect(workspace, workspace.getContentBounds());
  return list.call(this);
};
global.fetch = async (url, options) => {
  assert.notEqual(url, endpoint("whisper") + "/health");
  try {
    assert.equal(url, base + "/chat/completions");
    const request = JSON.parse(options.body),
      content = request.messages.at(-1).content;
    assert.equal(request.tools[0].function.name, "desktop");
    assert.doesNotMatch(
      request.messages[0].content,
      /read-only conversation turn/,
    );
    const frame = nativeImage.createFromDataURL(content.at(-1).image_url.url);
    assert(!frame.isEmpty());
    const { width, height } = frame.getSize();
    if (desktopTest) {
      desktopRequests++;
      assert.equal(width, 64);
      assert.equal(height, 64);
      assert(!options.headers.Authorization);
      if (betaRequest) {
        const context = JSON.parse(request.messages[1].content);
        assert.equal(context.request, betaRequest);
        assert.deepEqual(context.history, []);
        assert(!context.conversation);
        betaRequest = undefined;
      }
      if (disconnect) {
        const context = JSON.parse(request.messages[1].content);
        assert.equal(context.request, "Keep the original request");
        if (disconnect === "fail") {
          disconnect = "resume";
          return new Response("", { status: 401 });
        }
        disconnect = false;
      }
      if (pointerFailure) {
        pointerFailure = false;
        return desktopCall('click 381,979\npaste "sample"');
      }
      if (draftRequest && !draftRequest.signal) {
        draftRequest.signal = options.signal;
        await draftRequest.reply.promise;
        return desktopCall("press enter");
      }
      if (draftRequest) {
        const context = JSON.parse(request.messages[1].content);
        assert.equal(context.request, "original\nUser update: " + mixedUpdate);
        assert.match(context.instruction, /Apply the latest user correction/);
        draftRequest = null;
        return desktopCall("press tab");
      }
      // A synchronous reply would finish before the first takeover check.
      await wait(180);
      if (clarify === 1) {
        assert(request.tools.some((item) => item.function.name === "ask_user"));
        clarify++;
        return Response.json({
          choices: [
            {
              finish_reason: "tool_calls",
              message: {
                role: "assistant",
                tool_calls: [
                  {
                    id: "choose-target",
                    type: "function",
                    function: {
                      name: "ask_user",
                      arguments: JSON.stringify({
                        question: "确认打开网易邮箱吗？",
                        options: ["取消", "确认"],
                      }),
                    },
                  },
                ],
              },
            },
          ],
        });
      }
      if (clarify === 2) {
        const context = JSON.parse(request.messages[1].content);
        assert.equal(context.request, "打开网易邮箱");
        assert.equal(context.history.at(-1).userAnswer, "确认");
        clarify = 0;
      }
      if (invalidBatch)
        return desktopCall('click 120,320\ntype "hello"\ndone "submitted"');
      return Response.json({
        choices: [
          {
            message: {
              content: "Desktop seen",
              role: "assistant",
            },
            finish_reason: "stop",
          },
        ],
      });
    }
    if (!calls)
      assert.equal(
        JSON.parse(request.messages[1].content).request,
        "Test handoff",
      );
    const b = workspace.getContentBounds();
    assert(Math.abs(width / height - b.width / b.height) < 0.01);
    assert(!options.headers.Authorization);
    // Keep the fixture on the overview until a verified click arrives.
    const index = Math.max(0, calls++ - Number(simulateMiss));
    if (simulateMiss && calls === 2) {
      const miss = JSON.parse(request.messages[1].content).history.at(-1);
      assert.equal(miss.completed, 0);
      assert.equal(miss.remaining, 1);
      assert.match(miss.error, /before the click/);
      assert(
        await run(
          '$("traceRows").querySelector("[data-state=replan]").innerText.includes("Replanning")',
        ),
      );
    }
    const tab = await run(
      'document.querySelector("section:not([hidden])").id',
      workspace,
    );
    assert.equal(
      tab,
      ["overview", "work", "work", "risks", "handoff", "handoff", "handoff"][
        index
      ],
    );
    if (index === 1) {
      await until(() =>
        run(
          'panel.dataset.mode==="activity" && !$("stop").hidden && $("traceLive").offsetHeight && $("traceLive").innerText.includes("1 action")',
        ),
      );
      const overlay = find("overlay");
      assert(overlay.isVisible() && bar.isVisible());
      progressSeen = await run(
        'document.querySelector("#pointer svg")?.getBoundingClientRect().width > 0 && document.getAnimations().some(a => a.animationName?.endsWith("feedback") && a.playState === "running")',
        overlay,
      );
      assert(
        await run(
          'matchMedia("(prefers-reduced-motion: reduce)").matches || document.getAnimations().some(a => a.animationName === "sweep" && a.playState === "running")',
        ),
      );
      await snapshot(bar, "activity");
      await snapshot(workspace, "workstreams");
    }
    if (index === 3) await snapshot(workspace, "risks");
    const click = async (selector) => ({
      action: "click",
      ...(await point(selector)),
    });
    const steps = await [
      () => click('nav [data-page="work"]'),
      async () => [
        { action: "move", ...(await point("#work .scroller")) },
        { action: "scroll", dy: 480 },
      ],
      () => click('nav [data-page="risks"]'),
      () => click("#risks button.primary"),
      async () => [await click("#editor"), { action: "type", text: handoff }],
      () => click("#save"),
      () => null,
    ][index]();
    if (index === 5)
      assert.equal(await run("editor.value", workspace), handoff);
    if (index === 6)
      await until(() =>
        run('receipt.textContent.includes("verified")', workspace),
      );
    assert.match(request.messages[0].content, /You operate Windows by sight/);
    let contentText = steps
      ? [steps]
          .flat()
          .map((s) => {
            if (s.action === "type") return "type " + JSON.stringify(s.text);
            if (s.action === "scroll") return "scroll " + -s.dy;
            return s.action + " " + s.x + "," + s.y;
          })
          .join("\n")
      : 'done "Handoff verified"';
    if (index === 4)
      contentText +=
        "\nobserve 100\nobserve 500\nclick 999,999\nobserve 100\nVerification pending.";
    if (index === 5) {
      const history = JSON.parse(request.messages[1].content).history;
      assert.equal(history.at(-1).completed, 3);
      assert(!JSON.stringify(history).includes("999,999"));
    }
    return desktopCall(contentText);
  } catch (e) {
    failure = e;
    throw e;
  }
};
// CI and background Windows sessions cannot take foreground from an unrelated app.
// Exercise the real Chromium controls on the test page without sending OS-wide input.
if (simulateMiss) {
  const driver = loadApp("native");
  const activate = WindowScope.prototype.activate;
  let cursor = { x: 5, y: 5 };
  const local = () => {
    const b = workspace.getContentBounds();
    return { x: cursor.x - b.x, y: cursor.y - b.y };
  };
  WindowScope.prototype.activate = function () {
    assert.equal(this.target.name, "Test workspace");
    const handle = this.target.handle;
    this.api.active = () => handle;
    this.api.at = () => handle;
    if (!workspace.isDestroyed()) workspace.focus();
    return activate.call(this);
  };
  app.whenReady().then(() => {
    screen.getCursorScreenPoint = () => cursor;
  });
  let physical;
  driver.cursorPosition = () => {
    const p = physical ?? screen.dipToScreenPoint(cursor);
    return calls === 1 ? { x: p.x + 1, y: p.y } : p;
  };
  driver.move = (p) => {
    physical = p;
    const { x, y } = screen.screenToDipPoint(p);
    cursor = { x: Math.round(x), y: Math.round(y) };
  };
  driver.click = () => {
    for (const type of ["mouseDown", "mouseUp"])
      workspace.webContents.sendInputEvent({
        type,
        ...local(),
        button: "left",
        clickCount: 1,
      });
  };
  driver.scroll = (dy) =>
    workspace.webContents.sendInputEvent({
      type: "mouseWheel",
      ...local(),
      deltaY: -dy,
      deltaX: 0,
    });
  driver.type = (text) => workspace.webContents.insertText(text);
  driver.inputAvailable = () => true;
  driver.typing = driver.physicalClick = () => false;
}
const { globalShortcut } = require("electron");
let toggleBar;
if (simulateMiss) {
  const register = globalShortcut.register.bind(globalShortcut);
  globalShortcut.register = (key, fn) => {
    if (key === "Control+Space") {
      toggleBar = fn;
      return true;
    }
    return register(key, fn);
  };
}
loadApp("main");
app
  .whenReady()
  .then(async () => {
    await until(() => (bar = find("bar")));
    if (process.env.ANYDIVE_SMOKE_ASAR)
      assert(bar.webContents.getURL().includes("/app.asar/app/bar.html"));
    if (firstLaunch) {
      await until(
        () =>
          bar.isVisible() &&
          run('!$("settings").hidden && panel.classList.contains("windows")'),
      );
      assert(
        await run(
          'matchMedia("(prefers-reduced-motion: reduce)").matches || panel.getAnimations().some(a => a.playState === "running")',
        ),
      );
      await snapshot(bar, "first-launch");
      console.log(
        "Fresh Windows profile displayed the welcome panel with opening feedback.",
      );
      return app.exit(0);
    }
    await until(
      () => bar.isVisible() && run('panel.dataset.mode==="composer"'),
    );
    assert(
      await run(
        'prefs.visionEnabled && prefs.autoInput && !$("vision") && !prefs.dryRun && !$("modeBadge") && !$("dryRun") && !$("dryHint")',
      ),
    );
    assert(
      await run(
        '$("pilotInputNotice").textContent.includes("without a confirmation prompt")',
      ),
    );
    assert.equal(desktopFrames, 0);
    if (beta) {
      await until(() =>
        run('document.querySelectorAll(".betaCard").length===8'),
      );
      await until(() =>
        run(
          '$("betaPanel").offsetHeight>150 && $("betaPanel").getBoundingClientRect().bottom<=innerHeight',
        ),
      );
      await snapshot(bar, "beta-cases");
      assert(
        await run(
          'document.querySelector(".betaModel").textContent.includes("Fixture model")',
        ),
      );
      assert(
        fs.existsSync(path.join(root, "windows-beta", "preferences.json")),
      );
    } else assert(await run('!$("betaPanel")'));
    await run("openSettings()");
    assert(
      await run(`prefs.locale === "en" && document.documentElement.lang === "en" &&
      $("interfaceLanguage").value === "en" && $("interfaceLanguage").options.length === 2 &&
      !$("customBase").hidden && !$("model").hidden && !$("key").disabled && $("cloudVoice").hidden`),
    );
    assert(
      await run(
        '$("baseHint").textContent.includes("OpenAI API · Realtime") && $("modelLabel").textContent==="Vision model" && !usesWhisper()',
      ),
    );
    await run('$("provider").value="api";loadProvider()');
    assert(
      await run(
        '$("customBase").hidden && !$("api").hidden && $("key").type==="password"',
      ),
    );
    await run(`$("modelList").value="custom";$("modelList").onchange();
      $("model").value="fixture-realtime"; $("key").value=crypto.randomUUID();
      $("interfaceLanguage").value="zh-Hans"; save(false)`);
    assert(
      await run(`$("settings").hidden && prefs.locale==="zh-Hans" &&
      $("pilotInputNotice").textContent.includes("发送和删除") &&
      prefs.models.api==="fixture-realtime" && prefs.credentials.api.saved &&
      !$("key").value && !voice`),
    );
    await run("openSettings()");
    assert(
      await run(
        'modelId()==="fixture-realtime" && !$("key").value && !$("remove").hidden',
      ),
    );
    await run(
      '$("remove").click();$("interfaceLanguage").value="en";save(false)',
    );
    assert(await run('!prefs.credentials.api.saved && prefs.locale==="en"'));
    await run("openSettings()");
    await run('$("provider").value="custom";loadProvider()');
    await run(`$("baseUrl").value+="/test";$("baseUrl").oninput();
      $("model").value="fixture-vision";$("key").value=crypto.randomUUID();save(false)`);
    assert(
      await run(
        'prefs.credentials.custom.saved && prefs.models.custom==="fixture-vision"',
      ),
    );
    await run("openSettings()");
    assert(
      await run(
        '!$("key").value && !$("remove").hidden && $("cloudVoice").hidden',
      ),
    );
    await run(
      `$("baseUrl").value=$("baseUrl").value.slice(0,-5);$("baseUrl").oninput();save(false)`,
    );
    assert(
      await run(
        "!prefs.credentials.custom.saved && !prefs.autoListen && prefs.visionEnabled && prefs.autoInput",
      ),
    );
    console.log(
      "Default English, language selection, custom models, saved keys and origin changes passed.",
    );
    assert(await run('!$("apps") && !$("tabHistory").hidden'));
    assert.equal(calls, 0);
    assert.equal(desktopFrames, 0);
    desktopTest = true;
    bar.focus();
    await run('input.value="Open Notepad";refresh();$("runTask").click()');
    await until(() =>
      run('!busy && $("answer").textContent.includes("Desktop seen")'),
    );
    assert.equal(desktopRequests, 1);
    assert.equal(desktopFrames, 1);
    assert(
      await run(
        '!$("trace").hidden && !$("trace").open && $("traceRows").children.length===1',
      ),
    );
    if (!process.argv.includes("--native")) {
      const driver = loadApp("native");
      driver.inputAvailable = () => false;
      assert(
        await run(
          'anydive.invoke("permissions").then(p=>p.input==="restricted" && p.screen==="test")',
        ),
      );
      driver.inputAvailable = () => true;
      assert(
        await run('anydive.invoke("permissions").then(p=>p.input==="ready")'),
      );
      const { typing, focus, beginKeyboardWatch, endKeyboardWatch } = driver;
      const { heldKeypadDigits, windowsTyping } = loadApp("input-guard");
      let carried;
      const stuck = (key) => (key === 0x69 ? -32768 : 0);
      driver.beginKeyboardWatch = () => {
        carried = heldKeypadDigits(stuck);
      };
      driver.endKeyboardWatch = () => {
        carried = undefined;
      };
      const blur = bar.blur;
      try {
        // Reproduce a stale Electron focus flag after Windows focus transfer.
        bar.blur = driver.focus = () => {};
        bar.focus();
        await until(() => bar.isFocused());
        await run(
          '$("dismiss").click();input.focus();input.value="Describe again";refresh()',
        );
        driver.typing = () => true;
        const enter = (type) =>
          bar.webContents.sendInputEvent({
            type,
            keyCode: type === "char" ? "\r" : "Return",
          });
        enter("keyDown");
        enter("char");
        await wait(125);
        assert.equal(desktopFrames, 1, "Submit waited for Enter release");
        driver.typing = () => windowsTyping(stuck, undefined, carried);
        enter("keyUp");
        await until(() =>
          run('!busy && $("answer").textContent==="Desktop seen"'),
        );
        assert.equal(desktopRequests, 2);
        assert.equal(desktopFrames, 2);
        assert.equal(carried, undefined);
        assert(!bar.isFocused() && bar.isVisible());
        await run('input.value="打开网易邮箱";refresh();$("runTask").click()');
        await until(() => desktopRequests === 3);
        assert(carried.has(0x69));
        driver.typing = () => true;
        await until(() =>
          run(
            '!busy && $("answer").textContent==="Paused · Keyboard input detected"',
          ),
        );
        driver.typing = typing;
        await wait(200);
        assert(
          await run(
            '$("answer").textContent==="Paused · Keyboard input detected"',
          ),
        );
        console.log("Enter release, stale focus and actual takeover passed.");
      } finally {
        driver.beginKeyboardWatch = beginKeyboardWatch;
        driver.endKeyboardWatch = endKeyboardWatch;
        driver.typing = typing;
        driver.focus = focus;
        bar.blur = blur;
      }
    }
    console.log(
      "Desktop requests included a frame without toggling Vision. App requests use screenshots, with no idle capture.",
    );
    clarify = 1;
    if (!process.argv.includes("--native")) {
      await snapshot(bar, "paused");
      await run("openSettings()");
      await run("save(false)");
      assert(await run('$("settings").hidden'));
      await run('input.value="继续";refresh();$("runTask").click()');
    } else
      await run('input.value="打开网易邮箱";refresh();$("runTask").click()');
    await until(() =>
      run(
        'waiting && panel.dataset.mode==="composer" && $("clarifyOptions").children.length===2 && $("scope").disabled',
      ),
    );
    const paused = desktopFrames;
    const promptId = await run("activeQuestion");
    await snapshot(bar, "question");
    assert.equal(desktopFrames, paused);
    await run('$("clarifyOptions").lastElementChild.click()');
    await until(() =>
      run(
        '!waiting && !busy && $("answer").textContent.includes("Desktop seen")',
      ),
    );
    assert.equal(clarify, 0);
    assert(desktopFrames > paused);
    const answered = desktopRequests;
    await run('anydive.send("command", "确认", ' + promptId + ")");
    await wait(240);
    assert.equal(desktopRequests, answered);
    assert(await run('$("answer").textContent==="Desktop seen"'));
    console.log("Clarification paused and resumed with a new frame.");
    if (simulateMiss) {
      const driver = loadApp("native");
      const { isForeground, typing, press } = driver;
      const sent = [];
      try {
        for (const sendEarly of [false, true]) {
          const pending = (draftRequest = { reply: Promise.withResolvers() });
          driver.press = (chord) => sent.push(chord);
          await run('input.value="original";refresh();$("runTask").click()');
          await until(() => pending.signal);
          await until(() =>
            run('busy && input.offsetWidth && $("stop").offsetWidth'),
          );
          driver.move(screen.dipToScreenPoint({ x: 250, y: 120 }));
          await wait(75);
          bar.focus();
          driver.isForeground = () => true;
          toggleBar();
          toggleBar();
          assert(bar.isVisible(), "Repeated shortcut closed the active task");
          driver.typing = () => true;
          await run(
            "input.focus(); input.value=" +
              JSON.stringify(mixedUpdate) +
              '; input.dispatchEvent(new Event("input"))',
          );
          await wait(110);
          assert(!pending.signal.aborted);
          if (!sendEarly) {
            pending.reply.resolve();
            await until(() =>
              run(
                'busy && $("progress").textContent.includes("Send your instructions")',
              ),
            );
          }
          assert(
            await run(
              "input.value===" +
                JSON.stringify(mixedUpdate) +
                ' && $("go").offsetWidth && !$("go").disabled',
            ),
          );
          assert.deepEqual(sent, []);
          driver.typing = typing;
          driver.isForeground = isForeground;
          if (sendEarly) await run('$("go").click()');
          else
            for (const type of ["keydown", "keyup"])
              await run(
                'input.dispatchEvent(new KeyboardEvent("' +
                  type +
                  '", {key:"Enter",bubbles:true}))',
              );
          await until(() =>
            run('!busy && $("answer").textContent==="Desktop seen"'),
          );
          assert(pending.signal.aborted);
          assert.equal(draftRequest, null);
          if (sendEarly) {
            pending.reply.resolve();
            await wait(80);
          }
          assert.deepEqual(sent.splice(0), ["tab"]);
        }
        // Reproduce the same wording after the preceding turn has finished.
        const beforeUpdate = desktopRequests;
        await run(
          '$("dismiss").click();input.value=' +
            JSON.stringify(mixedUpdate) +
            ';refresh();$("runTask").click()',
        );
        await until(() => desktopRequests > beforeUpdate);
        await until(() =>
          run(
            '!busy && !$("scope").disabled && $("answer").textContent==="Desktop seen"',
          ),
        );
        console.log(
          "Editing preserved inference. Enter and Send replanned with context and blocked late input.",
        );
        disconnect = "fail";
        await run(
          'input.value="Keep the original request";refresh();$("runTask").click()',
        );
        await until(() =>
          run('!busy && $("answer").textContent.includes("401")'),
        );
        assert(await run('$("scope").disabled'));
        assert(
          await run(
            'anydive.invoke("windows:select", null).then(()=>false,()=>true)',
          ),
          "Selecting a window should not discard a paused task",
        );
        require("electron").powerMonitor.emit("lock-screen");
        await until(() =>
          run(
            '$("scope").disabled && $("runTask").textContent==="Resume" && !$("answer").textContent.includes("401")',
          ),
        );
        assert(
          await run(
            'anydive.invoke("windows:select", null).then(()=>false,()=>true)',
          ),
        );
        await run('anydive.send("hide")');
        await until(() => !bar.isVisible());
        toggleBar();
        await until(() => bar.isVisible());
        assert(
          await run(
            '$("runTask").textContent==="Resume" && !$("runTask").disabled',
          ),
        );
        await run('$("runTask").click()');
        await until(() =>
          run('!busy && $("answer").textContent==="Desktop seen"'),
        );
        assert.equal(disconnect, false);
        console.log(
          "Gateway error, scope protection, simulated lock and shortcut preserved the original request.",
        );
        const { move, click, type, active } = driver;
        const { WindowsInputError } = loadApp("input-guard");
        const beforeFailure = desktopRequests;
        try {
          pointerFailure = true;
          driver.click = driver.type = () => sent.push("unexpected input");
          driver.move = () => {
            throw new WindowsInputError(
              "Paused · Windows could not move the pointer. Return to the desktop, check the active window and resume.",
              5,
            );
          };
          await run(
            'input.value="Check the selected item";refresh();$("runTask").click()',
          );
          await until(() =>
            run(
              '!busy && $("answer").textContent.includes("could not move the pointer")',
            ),
          );
          assert(await run('$("traceRows").textContent.includes("Win32 5")'));
          assert.equal(desktopRequests, beforeFailure + 1);
          assert.deepEqual(sent, []);
          await run('input.value="继续";refresh();$("runTask").click()');
          await until(() =>
            run('!busy && $("answer").textContent==="Desktop seen"'),
          );
          assert.equal(desktopRequests, beforeFailure + 2);
          assert.deepEqual(sent, []);
          console.log(
            "Pointer error paused, showed the native code and resumed without replay.",
          );
          pointerFailure = true;
          driver.active = () => 7;
          driver.move = (target) => {
            const before = driver.cursorPosition();
            const failure = new WindowsInputError(
              "Windows could not move the pointer.",
            );
            failure.foreground = 7;
            failure.nativeDiagnostic = {
              target,
              before,
              sameForeground: true,
              setCursorPos: Array(3).fill({ moved: false, error: 0 }),
              sendInput: { sent: true, sentCount: 1, error: 0 },
              cursorAvailable: true,
              actual: before,
            };
            throw failure;
          };
          await run(
            'input.value="Check the selected item again";refresh();$("runTask").click()',
          );
          await until(() => desktopRequests === beforeFailure + 4);
          await until(() =>
            run('!busy && $("answer").textContent==="Desktop seen"'),
          );
          assert.deepEqual(sent, []);
          console.log(
            "Stationary pointer prompted a fresh visual decision without a click or paste.",
          );
        } finally {
          Object.assign(driver, { move, click, type, active });
        }
      } finally {
        Object.assign(driver, { isForeground, typing, press });
      }
    }
    await run('$("dismiss").click()');
    await until(() =>
      run(
        'input.placeholder==="Ask AnyDive…" && $("scope").innerText.includes("Entire desktop") && !$("identity").offsetHeight && !$("activeModel").textContent && $("scope").getBoundingClientRect().top === $("runTask").getBoundingClientRect().top',
      ),
    );
    await snapshot(bar, "default");
    await run('$("expand").click()');
    await until(() => run('innerWidth===360 && !$("identity").offsetHeight'));
    await snapshot(bar, "compact");
    await run('$("expand").click()');
    await until(() => run("innerWidth===720"));
    await run("openSettings()");
    await run('$("interfaceLanguage").value="zh-Hans";save(false)');
    await until(() =>
      run(
        '$("scope").innerText.includes("整个桌面") && !$("apps") && $("runTask").innerText==="运行"',
      ),
    );
    await snapshot(bar, "zh-Hans");
    if (beta) {
      const readLab = () => run('anydive.invoke("windows:beta","read")');
      const item = (await readLab()).deck[0];
      const before = desktopRequests;
      assert.equal(desktopRequests, before);
      betaRequest = item.prompt;
      await run('document.querySelector(".betaCard .betaRun").click()');
      await until(() =>
        run(
          '!busy && !!document.querySelector(".betaResult") && $("answer").textContent==="Desktop seen"',
        ),
      );
      assert(!betaRequest && desktopRequests === before + 1);
      const first = (await readLab()).recent[0];
      assert.equal(first.seed, item.seed);
      assert.equal(first.model, "fixture-vision");
      await run('document.querySelector(".betaGrades button").click()');
      await until(async () => (await readLab()).recent[0]?.grade === "通过");
      await snapshot(bar, "beta-review");
      await run('document.querySelectorAll(".betaNav button")[1].click()');
      betaRequest = item.prompt;
      await run('document.querySelector(".betaAgain").click()');
      await until(
        async () =>
          !betaRequest &&
          (await run(
            '!busy && document.querySelectorAll(".betaResult").length===2',
          )),
      );
      const repeated = (await readLab()).recent[0];
      assert.notEqual(first.runId, repeated.runId);
      assert.equal(repeated.seed, first.seed);
      assert(!repeated.grade);
      assert.equal(desktopRequests, before + 2);
      assert.equal(
        JSON.parse(fs.readFileSync(path.join(root, "preferences.json"), "utf8"))
          .models.custom,
        "Fixture model",
      );
      console.log(
        "Beta startup, isolated preferences, fresh case, manual grade and same-task replay passed.",
      );
    }
    invalidBatch = true;
    const beforeRetry = desktopRequests;
    await run('input.value="Check the command";refresh();$("runTask").click()');
    await until(() =>
      run('!busy && $("answer").textContent.includes("第 3 行")'),
    );
    assert.equal(desktopRequests, beforeRetry + 4);
    await run('$("trace").querySelector("summary").click()');
    await until(() =>
      run(
        '$("trace").open && $("traceRows").getBoundingClientRect().bottom <= innerHeight',
      ),
    );
    assert(
      await run(
        '$("traceSummary").textContent.includes("已执行 0 步") && $("traceRows").children.length===4 && [...$("traceRows").querySelectorAll(".invalid")].every(el=>el.dataset.number==="3") && $("traceRows").querySelectorAll(".invalid").length===4 && $("traceRows").innerText.includes("单独发送 done")',
      ),
    );
    await snapshot(bar, "trace-error");
    await run('$("dismiss").click()');
    assert(await run('$("trace").hidden && !$("traceRows").childElementCount'));
    assert(await run('!$("endTask").hidden && $("scope").disabled'));
    await run('$("endTask").click()');
    await until(() => run('$("endTask").hidden && !$("scope").disabled'));
    desktopTest = invalidBatch = false;
    const initialFrames = desktopFrames;
    await run("openSettings()");
    await run('$("interfaceLanguage").value="en";save(false)');
    console.log(
      "Visual app request, localized trace, retry and line highlighting passed.",
    );
    workspace = await require("./fixtures/workspace").openTestWindow();
    bar.show();
    await run('$("scope").onclick()');
    await until(() => run('$("windowsChoices").children.length===2'));
    await run('$("windowsChoices").lastElementChild.click()');
    await until(() => run('$("scope").innerText.includes("Test workspace")'));
    assert(
      await run(
        'prefs.visionEnabled && prefs.autoInput && !$("vision") && !prefs.dryRun && !$("modeBadge") && !$("dryRun") && !$("dryHint")',
      ),
    );
    assert(
      await run(
        'anydive.invoke("settings").then(p=>p.visionEnabled && !!p.selectedWindow)',
      ),
    );
    await run('input.value="Test handoff";refresh()');
    await snapshot(bar, "composer");
    await snapshot(workspace, "overview");
    await run('$("runTask").click()');
    await until(() =>
      run('!busy && $("answer").textContent==="Handoff verified"'),
    );
    assert.equal(calls, 7 + Number(simulateMiss));
    assert(progressSeen);
    assert(
      await run(
        '$("traceRows").children.length===' +
          calls +
          ' && $("traceRows").querySelectorAll("[data-state=executed]").length===6 && $("traceSummary").textContent.includes("9 actions") && $("traceRows").querySelector(".skipped").textContent.includes("click 999,999")',
      ),
    );
    await run('$("trace").open=true');
    await snapshot(bar, "trace-result");
    await run('$("trace").open=false');
    const file = await run("receipt.title", workspace);
    assert.match(file, /^[\da-f-]+\.txt$/);
    assert.equal(
      fs.readFileSync(
        path.join(root, "test-output", "Documents", file),
        "utf8",
      ),
      handoff,
    );
    await snapshot(workspace, "verified");
    await snapshot(bar, "result");
    console.log(
      "Test window input, scoped model fixture, live feedback and file readback passed.",
    );
    workspace.close();
    await until(() => workspace.isDestroyed());
    await run('input.value="Closed target";refresh();$("runTask").click()');
    await until(() =>
      run('!busy && $("answer").textContent.includes("Selected window")'),
    );
    assert.equal(calls, 7 + Number(simulateMiss));
    assert.equal(desktopFrames, initialFrames);
    console.log(
      "Closed target blocked before another model request or desktop capture.",
    );
    await run("openSettings()");
    await run('tabs("History")');
    await until(() => run('$("historyRows").querySelector("details")!==null'));
    await snapshot(bar, "history");
    const rows = (await run('anydive.invoke("history")')).rows;
    const diagnostics = rows
      .flatMap((row) => row.events)
      .filter((e) => e.diagnostics);
    assert.equal(diagnostics.length > 0, beta);
    assert(!JSON.stringify(diagnostics).includes("data:image/"));
    await run("showControlHistory(false)");
    assert(!(await run('anydive.invoke("history")')).enabled);
    await run("showControlHistory(true)");
    assert((await run('anydive.invoke("history")')).enabled);
    await run('showControlHistory("clear")');
    assert.equal((await run('anydive.invoke("history")')).rows.length, 0);
    if (beta)
      assert.equal(
        (await run('anydive.invoke("windows:beta","read")')).recent.length,
        0,
      );
    await run(
      'tabs("Connection");$("provider").value="deepseek";loadProvider()',
    );
    assert(
      await run(
        '!$("pilotModels").hidden && $("chooseSetup").hidden && $("voiceHost").querySelector("[value=apple]").hidden && $("visionHost").querySelector("[value=ollama]").hidden',
      ),
    );
    await run('$("voiceHost").value="official";$("voiceHost").onchange()');
    assert(await run('$("earlyRow").hidden && !$("pilotRead").hidden'));
    await snapshot(bar, "pilot-settings");
    await run('tabs("Permissions")');
    await until(() => run('$("checkAll").textContent==="Recheck desktop"'));
    assert(await run('$("macAccess").hidden && $("localShortcuts").hidden'));
    await snapshot(bar, "windows-access");
    const { Narrator } = loadApp("narrator");
    let voices = 0;
    const voiceTest = new Narrator(
      assert.fail,
      "win32",
      async ({ samples, sampleRate }) => {
        assert.equal(sampleRate, 22050);
        assert(samples.some((value) => value !== 0));
        voices++;
      },
    );
    for (const sentence of ["Hello", "你好"]) {
      try {
        await voiceTest.say(sentence, 1);
      } catch (error) {
        if (error.code !== "SPEECH_VOICE_MISSING") throw error;
      }
    }
    console.log("Windows system voices verified with non-silent PCM", voices);
    console.log("Windows Pilot settings and history clear passed.");
    app.exit(0);
  })
  .catch((e) => {
    console.error(failure || e);
    app.exit(1);
  });
setTimeout(() => app.exit(1), 35000).unref();
