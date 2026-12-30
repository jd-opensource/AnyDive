process.on("uncaughtException", (e) => {
  console.error(e);
  process.exitCode = 1;
});
setTimeout(() => {
  console.error("Smoke timeout");
  process.exit(1);
}, 35000).unref();
const {
  app,
  BrowserWindow,
  clipboard,
  ipcMain,
  nativeImage,
} = require("electron");
const { setTimeout: wait } = require("node:timers/promises");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const dir = fs.mkdtempSync(
  require("node:path").join(require("node:os").tmpdir(), "anydive-test-"),
);
app.setPath("userData", dir);
app.getPreferredSystemLanguages = () => ["zh-CN"];
delete process.env.DEEPSEEK_API_KEY;
delete process.env.OPENAI_API_KEY;
delete process.env.AI_GATEWAY_API_KEY;
process.env.ANYDIVE_CUSTOM_API_KEY = "synthetic-gateway-key";
process.env.ANYDIVE_CUSTOM_BASE_URL = "https://gateway.example.com/team/v1/";
delete process.env.OPENROUTER_API_KEY;
delete process.env.GEMINI_API_KEY;
delete process.env.HYPRLAND_INSTANCE_SIGNATURE;
require("../app/codex").Server = class {
  async account() {
    return false;
  }
  close() {}
};
// Real settings, VAD and Pilot flow with isolated audio, screen and network transports.
async function checkDualModelVoice(run, check, currentMic, gateway = false) {
  ipcMain.emit("stop", {});
  await run("openSettings()");
  const { randomUUID } = require("node:crypto");
  const voiceKey = randomUUID(),
    visionKey = randomUUID();
  if (gateway) {
    await run('$("provider").value="api";loadProvider()');
    await run(`$("key").value=${JSON.stringify(voiceKey)};save(false)`);
    await run("openSettings()");
    await run('$("provider").value="custom";loadProvider()');
    const base = require("../app/local-services").endpoint("studio", {});
    await run(
      `$("baseUrl").value=${JSON.stringify(base)};$("baseUrl").oninput();$("key").value=${JSON.stringify(visionKey)};true`,
    );
  }
  await run(
    '$("model").value="gpt-6.1-terra";$("speechModel").value="gpt-realtime-2.1";save(false)',
  );
  await run("openSettings()");
  assert(
    await run(
      '$("modelLabel").textContent==="Vision model" && modelId()==="gpt-6.1-terra" && $("speechModel").value==="gpt-realtime-2.1" && realtimeSpeech() && !usesWhisper() && $("localPanel").hidden',
    ),
  );
  if (gateway) {
    assert(
      await run(
        '!$("cloudVoice").hidden && $("notice").textContent.includes("Your gateway") && !prefs.autoListen',
      ),
    );
    await run('$("realtimeSpeech").click();save(false)');
    await run("openSettings()");
    assert(await run("!realtimeSpeech() && usesWhisper()"));
    await run('$("realtimeSpeech").click();save(false)');
  } else await run("closeSettings()");
  const Transport = gateway
    ? require("../app/windows/chat").ChatTransport
    : require("../app/pilot/transport").Transport;
  const { Capture } = require("../app/pilot/capture");
  const { frame } = Capture.prototype;
  const { send } = Transport.prototype;
  let requests = 0;
  try {
    Capture.prototype.frame = async () => ({
      images: ["fixture"],
      meta: {},
    });
    Transport.prototype.send = async function (body, _, checkpoint) {
      if (gateway) assert(this.key === visionKey && this.key !== voiceKey);
      requests++;
      assert.equal(body.model, "gpt-6.1-terra");
      const [goal, screen] = checkpoint();
      assert.equal(JSON.parse(goal.content).request, "Describe this window");
      assert.equal(screen.content.at(-1).image_url, "fixture");
      return {
        status: "completed",
        output: [
          {
            type: "message",
            content: [{ text: "Window described" }],
          },
        ],
      };
    };
    assert.equal(await voiceHandler({}, true), undefined);
    const session = await voiceHandler({}, false);
    const mic = currentMic();
    if (gateway) assert(mic.key === voiceKey && mic.key !== visionKey);
    assert.equal(session.rate, 24000);
    assert.equal(
      new URL(mic.session.url).searchParams.get("model"),
      "gpt-realtime-2.1",
    );
    assert(mic.session.conversation);
    for (let i = 0; i < 2; i++) mic.process(Buffer.alloc(960), 1);
    for (let i = 0; i < 13; i++) mic.process(Buffer.alloc(960), 0);
    mic.receive({
      type: "input_audio_buffer.committed",
      item_id: "turn",
    });
    const response = { id: "r", metadata: { utterance: "turn" } };
    mic.receive({ type: "response.created", response });
    mic.receive({
      type: "response.output_text.delta",
      response_id: "r",
      delta: "<transcript>Describe",
    });
    await check('$("draft").textContent==="Describe"');
    assert.equal(requests, 0);
    mic.receive({
      type: "response.done",
      response: {
        ...response,
        status: "completed",
        output: [
          {
            type: "message",
            role: "assistant",
            content: [
              {
                type: "output_text",
                text: "<transcript>Describe this window</transcript>",
              },
            ],
          },
        ],
      },
    });
    await check('$("answer").textContent==="Window described" && !busy');
    assert.equal(requests, 1);
    if (gateway) {
      mic.receive({
        type: "error",
        error: { type: "insufficient_quota", code: "credit_balance_exhausted" },
      });
      await check(
        '!voice && !busy && $("answer").textContent.includes("credits are exhausted") && !$("response").hidden',
      );
      assert(mic.closed);
    }
    console.log(
      gateway
        ? "Saved Realtime key and custom vision key stayed separate. Voice reached Terra without Whisper."
        : "Realtime 2.1 final transcript and screenshot reached Terra once without Whisper.",
    );
  } finally {
    ipcMain.emit("stop", {});
    Capture.prototype.frame = frame;
    Transport.prototype.send = send;
  }
}
const start = performance.now();
const logTiming = (...args) => {
  if (!process.env.CI) console.log(...args);
};
if (process.platform !== "linux") {
  const driver = require("../app/native");
  for (const method of ["click", "type", "press", "move", "scroll"])
    driver[method] = () => assert.fail("Unexpected desktop input: " + method);
}
const LocalVision = require("../app/local-vision");
let previewClosed = false;
LocalVision.prototype.ask = async function () {
  return this.act([
    { action: "click", x: 450, y: 350 },
    { action: "type", text: "hidden payload" },
  ]);
};
LocalVision.prototype.close = function () {
  previewClosed = true;
};
let voiceHandler;
const register = ipcMain.handle;
ipcMain.handle = function (name, handle) {
  if (name === "voice") voiceHandler = handle;
  return register.call(this, name, handle);
};
require("../app/permissions").requestMicrophone = async () => {};
require("../app/main");
ipcMain.handle = register;
let whisperReady = true;
ipcMain.removeHandler("gatewayModels");
ipcMain.handle("gatewayModels", (_, id) => ({
  models: [
    { id: "google/vision" },
    { id: "google/gemini-4-neon-fast" },
    { id: "openai/gpt-5.4-mini" },
  ],
  speech: id === "custom" || (id === "chatgpt" && whisperReady),
}));
ipcMain.removeHandler("localModels");
ipcMain.removeHandler("localSetup");
let guideData = {
  ollama: "qwen3-vl:4b-instruct",
  studio: "Qwen Local+adapter",
  speech: false,
};
ipcMain.handle("localSetup", () => guideData);
ipcMain.handle("localModels", (_, id) => ({
  models:
    id === "studio"
      ? ["Qwen Local+adapter"]
      : ["qwen3-vl:4b-instruct", "qwen3-vl:8b-instruct"],
  speech: id === "studio",
  error: "",
}));
app
  .whenReady()
  .then(async () => {
    let bar;
    for (let i = 0; i < 200; i++) {
      bar = BrowserWindow.getAllWindows().find(
        (w) => w.webContents.getURL().endsWith("bar.html") && w.isVisible(),
      );
      if (bar) break;
      await wait(50);
    }
    assert(bar, "Command window did not appear");
    await require("./smoke-controls")(bar);
    const run = (code) => bar.webContents.executeJavaScript(code);
    const check = async (code) => {
      for (let i = 0; i < 160; i++) {
        if (await run(code)) return;
        await wait(25);
      }
      throw Error(
        "Timeout waiting for " +
          code +
          " " +
          (await run("document.body.innerText")),
      );
    };
    assert(bar.isVisible());
    logTiming(
      "Visible after initial wait",
      Math.round(performance.now() - start),
      bar.getBounds(),
    );
    await check('!$("settings").hidden && $("provider").value==="gemini"');
    await check(
      '$("language").value==="auto" && $("language").options.length>150',
    );
    await run('$("tabOptions").click()');
    assert.equal(await run('$("shareControls").checked'), false);
    assert.equal(
      await run('anydive.invoke("settings").then(p=>p.shareControls)'),
      false,
    );
    assert.equal(await run('$("pointerMode").value'), "autonomous");
    await run(
      '$("pointerMode").value="controller"; $("pointerMode").onchange()',
    );
    assert.equal(
      await run('anydive.invoke("settings").then(p=>p.pointerMode)'),
      "controller",
    );
    assert.equal(
      JSON.parse(
        fs.readFileSync(
          require("node:path").join(dir, "preferences.json"),
          "utf8",
        ),
      ).pointerMode,
      "controller",
    );
    await run('$("tabConnection").click()');
    console.log("Controller preference saved without a provider");
    for (let i = 0; i < 100 && bar.getBounds().height <= 300; i++)
      await wait(50);
    assert(bar.getBounds().height > 300);
    await check("window.innerWidth === 480");
    if (process.env.ANYDIVE_TEST_IMAGES)
      fs.writeFileSync(
        require("node:path").join(dir, "anydive-connect.png"),
        (await bar.webContents.capturePage()).toPNG(),
      );
    await run('$("settings").requestSubmit()');
    await check(
      '$("setupError").textContent.includes("Google Gemini API key")',
    );
    assert.equal(await run("modelId()"), "gemini-4-live");
    await run('$("key").value="unsaved";$("chooseSetup").click()');
    await check(
      'page==="Guide" && !$("guideChoices").hidden && $("settingsActions").hidden',
    );
    await run('$("settings").requestSubmit()');
    assert(await run('page==="Guide" && !voice && !stream'));
    await run('document.querySelector("[data-route=live]").click()');
    await check('$("guideModel").textContent==="gemini-4-live"');
    await run('$("useSetup").onclick()');
    assert(
      await run(
        'page==="Connection" && $("key").value==="unsaved" && !$("autoListen").checked',
      ),
    );
    await run('$("chooseSetup").click();suggest("live","routerlive")');
    await run('$("useSetup").onclick()');
    assert(
      await run(
        'selected()==="routerlive" && !$("key").value && modelId()==="google/gemini-3.8-live"',
      ),
    );
    await run('$("chooseSetup").click();suggest("local")');
    await check(
      '$("guideModel").textContent==="qwen3-vl:4b-instruct" && $("guideStatus").textContent.includes("Text only")',
    );
    await run('$("guideBack").click();$("guideBack").click()');
    assert(await run('selected()==="routerlive" && page==="Connection"'));
    guideData = { ollama: "", studio: "", speech: false };
    await run('$("chooseSetup").click();suggest("local")');
    await check('!$("guideInstall").hidden');
    await run('$("useSetup").onclick()');
    assert(
      await run('selected()==="ollama" && !modelId() && !$("model").hidden'),
    );
    await run('$("rescan").onclick()');
    assert.equal(await run("modelId()"), "qwen3-vl:4b-instruct");
    await run('$("chooseSetup").click();suggest("chat")');
    await check('$("guideStatus").textContent.includes("Sign in")');
    await run('$("guideBack").click();$("guideBack").click()');
    ipcMain.removeHandler("account");
    ipcMain.handle("account", () => [
      { id: "native", audio: true, tiers: [] },
      { id: "vision", audio: false, tiers: [{ id: "priority", name: "Fast" }] },
    ]);
    await run('$("provider").value="chatgpt";loadProvider()');
    await check(
      '!$("chatVoice").hidden && !$("localVoice").checked && canSpeak()',
    );
    await run(
      '$("modelList").value="vision";$("modelList").onchange();$("speed").value="priority"',
    );
    assert.equal(await run("canSpeak()"), false);
    await run('$("autoListen").checked=true;$("localVoice").click()');
    await check(
      'canSpeak() && !$("autoListen").checked && $("localState").textContent==="Whisper ready"',
    );
    whisperReady = false;
    await run('$("rescan").onclick()');
    assert(
      await run(
        '!canSpeak() && modelId()==="vision" && $("speed").value==="priority"',
      ),
    );
    await run('$("modelList").value="native";$("modelList").onchange()');
    assert.equal(await run("canSpeak()"), false);
    await run('$("localVoice").click()');
    await check('canSpeak() && $("localPanel").hidden');
    whisperReady = true;
    await run('$("chooseSetup").click();suggest("chat")');
    await check(
      '!$("useSetup").disabled && $("guideStatus").textContent.includes("Whisper ready")',
    );
    await run('$("useSetup").onclick()');
    await check(
      'chatWhisper() && canSpeak() && !$("autoListen").checked && !voice',
    );
    console.log("Setup recommendations, key isolation and consent passed");
    await run('$("provider").value="vercel";loadProvider()');
    assert(await run('$("chatVoice").hidden'));
    assert.equal(await run("modelId()"), "google/gemini-4-neon-fast");
    await run(
      '$("modelList").value="openai/gpt-5.4-mini"; $("modelList").onchange()',
    );
    assert.equal(await run("modelId()"), "openai/gpt-5.4-mini");
    assert.equal(await run("canSpeak()"), false);
    assert.equal(await run('$("localPanel").hidden'), false);
    await run('$("settings").requestSubmit()');
    await check(
      '$("setupError").textContent.includes("Vercel AI Gateway API key")',
    );
    await run('$("provider").value="custom";loadProvider()');
    await check(
      '!$("customBase").hidden && $("modelList").hidden && !$("model").hidden && canSpeak()',
    );
    assert.equal(
      await run('$("baseUrl").value'),
      "https://gateway.example.com/team/v1",
    );
    assert(
      await run(
        '$("key").disabled && $("key").placeholder.includes("ANYDIVE_CUSTOM_API_KEY")',
      ),
    );
    assert(
      !(await run('JSON.stringify(prefs).includes("synthetic-gateway-key")')),
    );
    await run(
      '$("baseUrl").value="http://remote.example.com/v1";$("baseUrl").oninput();$("settings").requestSubmit()',
    );
    await check(
      '!$("connectionPage").hidden && $("setupError").textContent.includes("HTTPS")',
    );
    for (const [provider, model, label] of [
      ["gemini", "gemini-4-live", "Google Gemini"],
      ["routerlive", "google/gemini-3.8-live", "OpenRouter"],
    ]) {
      await run(
        `$("autoListen").checked=true;$("provider").value="${provider}";loadProvider()`,
      );
      assert.equal(await run("modelId()"), model);
      assert.equal(await run('$("keyLabel").textContent'), label + " API key");
      assert(
        await run(
          '!$("autoListen").checked && $("notice").textContent.includes("silence")',
        ),
      );
      await run('$("settings").requestSubmit()');
      await check(`$("setupError").textContent.includes("${label} API key")`);
    }
    await run('$("provider").value="api";loadProvider()');
    await run('$("key").value="fake-test";$("settings").requestSubmit()');
    await check('!$("permissionPage").hidden');
    await wait(150);
    if (process.env.ANYDIVE_TEST_IMAGES)
      fs.writeFileSync(
        require("node:path").join(dir, "anydive-perms.png"),
        (await bar.webContents.capturePage()).toPNG(),
      );
    await run('$("back").click()');
    await check('$("settings").hidden');
    const send = (value) =>
      run(
        'document.getElementById("prompt").value=' +
          JSON.stringify(value) +
          ';document.getElementById("command").requestSubmit()',
      );
    await send("type preview-only");
    await check(
      '$("answer").textContent.includes("Preview · No actions sent")',
    );
    assert.equal(
      await run('$("answer").textContent.includes("preview-only")'),
      false,
    );
    await run('$("modeBadge").onclick()');
    await check('!$("optionsPage").hidden && $("dryRun").checked');
    await run('$("dryRun").checked=false; $("dryRun").onchange()');
    assert.equal(
      await run('anydive.invoke("settings").then(p=>p.dryRun)'),
      false,
    );
    await run('$("back").click()');
    const t = performance.now();
    await send("label Hello");
    await check('document.getElementById("answer").textContent==="Done"');
    logTiming(
      "Label dispatch observed within",
      Math.round(performance.now() - t),
      "ms",
    );
    const overlay = BrowserWindow.getAllWindows().find((w) => w !== bar);
    const waitForLabel = (text) =>
      overlay.webContents.executeJavaScript(`new Promise((resolve, reject) => {
        const expected = ${JSON.stringify(text)}
        const observer = new MutationObserver(check)
        const timer = setTimeout(() => {
          observer.disconnect()
          reject(Error("Missing overlay label " + expected))
        }, 4000)
        function check() {
          if (document.body.innerText !== expected) return
          observer.disconnect()
          clearTimeout(timer)
          resolve(true)
        }
        observer.observe(document.body, { childList: true, subtree: true })
        check()
      })`);
    await waitForLabel("Hello");
    assert(
      await overlay.webContents.executeJavaScript(`
      [[500,400],[0,0],[1000,1000],[5,998],[995,1]].every(([x,y])=>{
        const el=document.createElement("div");
        el.className="label";
        el.style.left=x/10+"vw";
        el.style.top=y/10+"vh";
        document.body.append(el);
        placeLabel(el,{x,y,text:"Start timer"});
        const label=el.firstChild.getBoundingClientRect();
        const inside=label.left>=7 && label.right<=innerWidth-7 &&
          label.top>=7 && label.bottom<=innerHeight-7;
        const visible=label.bottom<y*innerHeight/1000 ||
          label.top>y*innerHeight/1000;
        el.remove();
        return inside && visible;
      })`),
    );
    const times = [];
    for (let i = 0; i < 20; i++) {
      const begin = performance.now();
      await send("label Test" + i);
      await waitForLabel("Test" + i);
      times.push(performance.now() - begin);
    }
    if (process.env.ANYDIVE_SAMPLE_TIMES)
      logTiming(
        JSON.stringify({ labelMs: times.map((t) => Number(t.toFixed(3))) }),
      );
    times.sort((a, b) => a - b);
    logTiming(
      "Warm submit to overlay DOM (20 samples), median",
      ((times[9] + times[10]) / 2).toFixed(1),
      "ms, p95",
      times[18].toFixed(1),
      "ms",
    );
    await send("What is this?");
    await check('!$("settings").hidden && $("prompt").value==="What is this?"');
    assert.equal(await run('$("pointerMode").value'), "controller");
    for (const id of ["studio", "minicpm", "ollama"]) {
      await run('$("provider").value="' + id + '";loadProvider()');
      await check(
        '!$("localPanel").hidden && $("api").hidden && !$("save").disabled',
      );
      assert.equal(await run("canSpeak()"), id !== "ollama");
      if (id === "ollama") {
        await run(
          '$("modelList").value="custom";$("modelList").onchange();$("model").value="local";const scan=$("rescan").onclick();$("model").value="local:vision";scan',
        );
        assert.equal(await run("modelId()"), "local:vision");
        assert.equal(await run('$("model").hidden'), false);
        await run(
          '$("modelList").value="qwen3-vl:8b-instruct";$("modelList").onchange();Promise.all([$("rescan").onclick(),$("rescan").onclick()])',
        );
        assert.equal(await run("modelId()"), "qwen3-vl:8b-instruct");
      }
      if (id === "studio") {
        assert.equal(await run("modelId()"), "Qwen Local+adapter");
        await run('$("language").value="ig";$("language").onchange()');
        await check(
          '!canSpeak() && !$("micRow").hidden && $("languageHint").textContent.includes("Text only")',
        );
        await run('$("language").value="ar";$("language").onchange()');
        await check(
          'canSpeak() && $("languageExamples").textContent.includes("مرر")',
        );
      }
      if (id === "minicpm")
        assert.equal(
          await run('$("capability").textContent'),
          "Live audio + video",
        );
    }
    await run('$("settings").requestSubmit();$("settings").requestSubmit()');
    await check('$("settings").hidden');
    assert.equal(
      await run('anydive.invoke("settings").then(p=>p.provider)'),
      "ollama",
    );
    assert.equal(
      await run('anydive.invoke("settings").then(p=>p.models.ollama)'),
      "qwen3-vl:8b-instruct",
    );
    await check('input.lang==="ar" && input.placeholder.includes("مرر")');
    assert.equal(
      await run('anydive.invoke("settings").then(p=>p.language)'),
      "ar",
    );
    assert.equal(
      await run('anydive.invoke("settings").then(p=>p.pointerMode)'),
      "controller",
    );
    assert(!overlay.isVisible());
    await run('$("modeBadge").onclick()');
    await run('$("dryRun").checked=true; $("dryRun").onchange()');
    await run('$("back").click()');
    await send("Show the proposed steps");
    await check('$("answer").textContent.includes("Click (45%, 35%)")');
    assert(previewClosed);
    assert.equal(
      await run('$("answer").textContent.includes("hidden payload")'),
      false,
    );
    await waitForLabel("1. Click");
    await run('$("modeBadge").onclick()');
    await run('$("dryRun").checked=false; $("dryRun").onchange()');
    await run('$("back").click()');
    console.log("Model preview stopped before execution and marked its target");
    const compactWidth = process.platform === "darwin" ? 398 : 360;
    if (process.platform === "win32") {
      await check('innerWidth === 720 && panel.dataset.mode==="composer"');
      await run('$("expand").click()');
    }
    await check(`innerWidth === ${compactWidth} && innerHeight <= 66`);
    assert.equal(bar.getBounds().width, compactWidth);
    await check(
      process.platform === "win32"
        ? '!$("identity").offsetHeight && !$("activeModel").textContent'
        : '!$("identity").hidden && $("activeModel").clientWidth > 0',
    );
    await run(
      'displayModel("ollama", "very-long-id-".repeat(30)); status("مرحبا ".repeat(200))',
    );
    await check(
      `innerHeight > 200 && innerHeight < 310 && innerWidth === ${compactWidth}`,
    );
    await check(
      'panel.scrollWidth <= panel.clientWidth && $("answer").scrollHeight > $("answer").clientHeight && $("activeModel").title === $("activeModel").textContent',
    );
    await run('$("dismiss").click()');
    await check('innerHeight <= 66 && $("response").hidden');
    await run('$("gear").click()');
    await check('innerWidth === 480 && !$("settings").hidden');
    await run('$("back").click()');
    await check(
      `innerWidth === ${compactWidth} && innerHeight <= 66 && document.activeElement === input`,
    );
    console.log(
      "Compact bar, long reply, model label and settings round trip passed",
    );
    await send("label مرحبًا");
    await check('$("answer").textContent==="تم"');
    await waitForLabel("مرحبًا");
    assert.equal(
      await overlay.webContents.executeJavaScript(
        "getComputedStyle(document.querySelector('.label span')).direction",
      ),
      "rtl",
    );
    console.log("Language selection and RTL labels passed");
    console.log("Settings, overlay and offline error passed");
    await run("openSettings()");
    await run('$("provider").value="custom";loadProvider()');
    await run(
      '$("model").value="@org/vision+local";$("autoListen").checked=true;save(false)',
    );
    await check(
      process.platform === "win32"
        ? '$("settings").hidden && prefs.models.custom==="@org/vision+local" && !$("activeModel").textContent'
        : '$("settings").hidden && $("activeModel").textContent.includes("@org/vision+local")',
    );
    await run("openSettings()");
    await check('$("autoListen").checked && $("key").disabled');
    await run('$("baseUrl").value+="/";$("baseUrl").oninput()');
    assert(await run('$("autoListen").checked && $("key").disabled'));
    await run(
      '$("baseUrl").value="https://gateway.example.com/other/v1";$("baseUrl").oninput()',
    );
    assert(
      await run(
        '!$("autoListen").checked && $("autoListen").disabled && !$("key").disabled',
      ),
    );
    await run(
      '$("key").value="unsaved";$("baseUrl").value="http://127.0.0.1:8081/v1/";$("baseUrl").oninput()',
    );
    assert.equal(await run('$("key").value'), "");
    await run('$("rescan").click()');
    await check('canSpeak() && modelId()==="@org/vision+local"');
    await run("save(false)");
    await run("openSettings()");
    assert(
      await run(
        '!$("autoListen").checked && !$("autoListen").disabled && !$("key").disabled',
      ),
    );
    assert.equal(await run('$("baseUrl").value'), "http://127.0.0.1:8081/v1");
    await run('$("back").click()');
    console.log(
      "Custom gateway validation, credential isolation and keyless save passed",
    );
    bar.hide();
    const proof = await run(`(async()=>{
    navigator.mediaDevices.getDisplayMedia=async()=>{
      const canvas=document.createElement('canvas')
      canvas.width=1920;canvas.height=1080
      const ctx=canvas.getContext('2d')
      const timer=setInterval(()=>ctx.fillRect(0,0,100,100),40)
      setTimeout(()=>clearInterval(timer),2000)
      return canvas.captureStream(24)
    }
    const frame=await media('frame')
    const crop=await media('crop',{x:0,y:0,w:500,h:500})
    const data=await media('record',1)
    release()
    return [frame.slice(0,15),crop.slice(0,14),data.byteLength]
  })()`);
    bar.showInactive();
    assert.equal(proof[0], "data:image/jpeg");
    assert.equal(proof[1], "data:image/png");
    assert(proof[2] > 100);
    const { screen } = require("electron");
    const originalCursor = screen.getCursorScreenPoint;
    const driver =
      process.platform === "linux" ? null : require("../app/native");
    const originalTyping = driver?.typing;
    // Exercise the local screenshot shortcut outside the visual task loop.
    if (process.platform === "win32")
      await run(
        'anydive.invoke("save",{provider:"studio",model:"local",preferences:"",language:"auto",autoListen:false})',
      );
    const originalWrite = clipboard.write;
    let items;
    const intercept = async (entries) => {
      items = entries;
    };
    try {
      assert.equal(typeof originalWrite, "function");
      let offset = 12;
      let firstRead = true;
      screen.getCursorScreenPoint = () => {
        const x = firstRead ? 1 : 1 + offset;
        firstRead = false;
        return { x, y: 1 };
      };
      if (driver) driver.typing = () => false;
      clipboard.write = intercept;
      assert.equal(clipboard.write, intercept);
      bar.hide();
      await send("screenshot");
      await check('$("answer").textContent==="Screenshot copied"');
      const png = await items[0].getType("image/png");
      const bytes = Buffer.from(await png.arrayBuffer());
      assert.deepEqual(nativeImage.createFromBuffer(bytes).getSize(), {
        width: 1920,
        height: 1080,
      });
      firstRead = true;
      offset = 17;
      items = null;
      await send("screenshot");
      await check('$("answer").textContent==="Paused · Pointer moved"');
      assert.equal(items, null);
      console.log(
        "Controller drift accepted and deliberate takeover stopped input",
      );
      await run('anydive.invoke("pointerMode", "smart")');
      firstRead = true;
      offset = 40;
      await send("screenshot");
      await check('$("answer").textContent==="Screenshot copied"');
      assert.ok(items);
      firstRead = true;
      offset = 120;
      items = null;
      await send("screenshot");
      await check('$("answer").textContent==="Paused · Pointer moved"');
      assert.equal(items, null);
      console.log("Smart resumed a bump and paused a large movement");
      await run('anydive.invoke("pointerMode", "autonomous")');
      firstRead = true;
      offset = 40;
      await send("screenshot");
      await check('$("answer").textContent==="Screenshot copied"');
      assert.ok(items);
      items = null;
      firstRead = true;
      offset = 120;
      await send("screenshot");
      await check('$("answer").textContent==="Paused · Pointer moved"');
      assert.equal(items, null);
      if (driver) {
        offset = 0;
        const click = driver.physicalClick;
        try {
          driver.physicalClick = () => true;
          await send("screenshot");
          await check(
            '$("answer").textContent==="Paused · Mouse click detected"',
          );
          assert.equal(items, null);
          driver.physicalClick = () => false;
          driver.typing = () => true;
          await send("screenshot");
          await check(
            '$("answer").textContent==="Paused · Keyboard input detected"',
          );
          assert.equal(items, null);
        } finally {
          driver.physicalClick = click;
        }
      }
      console.log(
        "Autonomous resumed a bump and paused for movement, clicks and typing",
      );
    } finally {
      screen.getCursorScreenPoint = originalCursor;
      if (driver) driver.typing = originalTyping;
      clipboard.write = originalWrite;
      bar.showInactive();
    }
    console.log("Screenshot clipboard item passed");
    ipcMain.removeHandler("voice");
    let rate = 24000;
    ipcMain.handle("voice", async () => {
      await run(`(()=>{
        const source=new AudioContext()
        const dest=source.createMediaStreamDestination()
        navigator.mediaDevices.getUserMedia=async()=>dest.stream
      })()`);
      return { capture: false, rate };
    });
    await run(
      'anydive.invoke("save",{provider:"chatgpt",model:"test-model",preferences:"",language:"auto",autoListen:true})',
    );
    const loaded = new Promise((resolve) =>
      bar.webContents.once("did-finish-load", resolve),
    );
    bar.reload();
    await loaded;
    await check('voice && $("state").textContent==="Listening"');
    await run('$("stop").click()');
    await check("!voice && !stream && !context");
    console.log("Automatic listening with synthetic audio and Stop passed");
    await run(`{
      const original = AudioWorklet.prototype.addModule;
      AudioWorklet.prototype.addModule = function () {
        AudioWorklet.prototype.addModule = original;
        return new Promise((_,reject)=>{ window.abortOld = () => reject(Error("stale worklet")); });
      };
      window.oldStart = beginVoice(); void 0;
    }`);
    await check('typeof window.abortOld==="function"');
    await run('$("stop").click()');
    await check("!voice && !stream && !context");
    await run("beginVoice()");
    await run("window.abortOld(); window.oldStart");
    await run('anydive.invoke("settings")');
    await check('voice && stream && context?.state==="running"');
    await run('$("stop").click()');
    await check("!voice && !stream && !context");
    for (const [provider, sampleRate] of [
      ["gemini", 16000],
      ["routerlive", 24000],
    ]) {
      rate = sampleRate;
      const block = new Promise((resolve) =>
        ipcMain.once("audio", (_, data) => resolve(data.byteLength)),
      );
      await run(`prefs.provider="${provider}";beginVoice()`);
      await check('voice && $("state").textContent==="Sharing mic + screen"');
      await run('status("Listening…")');
      await check(
        'innerHeight <= 66 && !$("stop").hidden && $("response").hidden && $("state").clientWidth >= $("state").scrollWidth && $("state").clientWidth > 0 && $("go").getBoundingClientRect().right <= innerWidth',
      );
      assert.equal(await block, (rate / 50) * 2);
      await run('$("stop").click()');
      await check("!voice && !stream && !context");
    }
    console.log("Gemini Live indicators, PCM rates and Stop passed");
    ipcMain.removeHandler("permissions");
    let mic = "allow",
      desktopReady = false;
    const requests = [];
    let prompts = 0;
    ipcMain.handle("permissions", (_, action) => {
      if (action) requests.push(action);
      if (action === "desktop") desktopReady = true;
      if (action === "mic") {
        prompts++;
        mic = "ready";
      }
      return {
        input: desktopReady ? "ready" : "allow",
        screen: desktopReady ? "ready" : "allow",
        mic,
        detail: "Test device",
      };
    });
    await run(
      'prefs.platform="darwin"; $("settings").hidden=false; tabs("Permissions")',
    );
    await check(
      '!$("micRow").hidden && $("micPerm").textContent.includes("Allow")',
    );
    await check(
      '!$("macAccess").hidden && !$("desktopPerm").disabled && $("checkAll").hidden',
    );
    await run('$("desktopPerm").click()');
    await check(
      '$("desktopPerm").disabled && $("inputPerm").textContent.includes("Ready") && $("screenPerm").textContent.includes("Ready")',
    );
    assert.deepEqual(requests, ["desktop"]);
    desktopReady = false;
    await run('$("refreshAccess").click()');
    await check('!$("desktopPerm").disabled && !$("screenPerm").disabled');
    assert.deepEqual(requests, ["desktop"]);
    await run('checkAccess(["screen"])');
    assert.deepEqual(requests, ["desktop", "screen"]);
    assert.equal(prompts, 0);
    console.log(
      "Desktop access requests and read-only recheck passed without microphone",
    );
    await run('$("micPerm").click()');
    await check('$("micPerm").textContent.includes("Ready")');
    assert.equal(prompts, 1);
    mic = "settings";
    await run('window.dispatchEvent(new Event("focus"))');
    await check(
      '$("micPerm").textContent.includes("Settings") && !$("micPerm").disabled',
    );
    assert.equal(prompts, 1);
    console.log("Microphone permission request and revocation refresh passed");
    await run(
      'setUiLanguage("ko-KR"); applyLanguage(prefs); refreshVoice(); refreshPermissions()',
    );
    await check(
      'document.documentElement.lang==="ko" && $("micPerm").textContent==="설정 ↗"',
    );
    assert.equal(await run('$("micRow").hidden'), false);
    assert.equal(await run('$("prompt").placeholder'), "AnyDive에 요청하세요…");
    assert.equal(
      await run(
        '$("provider").querySelector("option[value=custom]").textContent',
      ),
      "OpenAI 호환 API",
    );
    console.log("Korean settings and microphone recovery passed");
    await run('setUiLanguage("en");applyLanguage(prefs)');
    await run("closeSettings(); desktopPermissions(true,prefs)");
    await check(
      '!$("settings").hidden && !$("permissionPage").hidden && $("micRow").hidden && $("settingsActions").hidden && $("voiceOptions").hidden && $("inputPerm").disabled && $("screenPerm").disabled',
    );
    assert.equal(prompts, 1);
    assert.equal(requests.at(-1), "desktop");
    console.log("Standalone desktop permission page passed");
    await run("closeSettings(); openSettings()");
    await run('$("provider").value="deepseek";loadProvider()');
    await run('$("key").value="temporary-test";save(false)');
    const automaticVision = process.platform === "win32";
    await check(
      automaticVision
        ? '!$("vision") && prefs.visionEnabled && prefs.autoInput'
        : '!$("vision").hidden && $("vision").getAttribute("aria-pressed")==="false"',
    );
    const { dialog } = require("electron");
    const show = dialog.showMessageBox;
    dialog.showMessageBox = async () => assert.fail("No per-session dialog");
    try {
      if (!automaticVision) {
        await run('$("vision").onclick()');
        await check(
          'prefs.visionEnabled && $("vision").getAttribute("aria-pressed")==="true" && panel.scrollWidth<=panel.clientWidth',
        );
        assert.equal(
          await run('anydive.invoke("settings").then(p=>p.visionEnabled)'),
          true,
        );
        assert.equal(await run("prefs.autoInput"), true);
        await run('$("vision").onclick()');
        assert.equal(await run("prefs.autoInput"), false);
        await run('$("vision").onclick()');
      }
      await check(
        "prefs.visionEnabled && prefs.autoInput && panel.scrollWidth<=panel.clientWidth",
      );
      assert.equal(
        await run('anydive.invoke("settings").then(p=>p.autoInput)'),
        true,
      );
      const { DeepSeekVision } = require("../app/deepseek");
      const ask = DeepSeekVision.prototype.ask;
      const commands = [];
      DeepSeekVision.prototype.ask = async function (text) {
        commands.push(text);
        this.done("Visual input received");
      };
      try {
        await send("label local-command");
        await check(
          '$("answer").textContent==="Visual input received" && !busy',
        );
        assert.deepEqual(commands, ["label local-command"]);
        if (process.platform === "darwin") {
          const { globalShortcut, systemPreferences } = require("electron");
          const { register, unregister, isRegistered } = globalShortcut;
          const trusted = systemPreferences.isTrustedAccessibilityClient;
          const { press, typing } = driver;
          let stopKey;
          let presses = 0;
          try {
            systemPreferences.isTrustedAccessibilityClient = () => true;
            globalShortcut.register = (key, cb) => {
              assert.equal(key, "Escape");
              stopKey = cb;
              return true;
            };
            globalShortcut.isRegistered = () => Boolean(stopKey);
            globalShortcut.unregister = () => {
              stopKey = null;
            };
            driver.typing = () => false;
            bar.hide();
            const savedCount = driver.clickCount;
            const savedCursor = screen.getCursorScreenPoint;
            try {
              let clicks = 0,
                x = 0;
              driver.clickCount = () => clicks;
              screen.getCursorScreenPoint = () => ({ x, y: 0 });
              DeepSeekVision.prototype.ask = async function (kind) {
                this.arm();
                this.status("Thinking…");
                if (kind === "motion") x += 120;
                if (kind === "button") clicks++;
                if (kind === "key") driver.typing = () => true;
              };
              for (const [kind, reason] of [
                ["motion", "Pointer moved"],
                ["button", "Mouse click detected"],
                ["key", "Keyboard input detected"],
              ]) {
                await send(kind);
                await check(
                  '!busy && $("answer").textContent==="Paused · ' +
                    reason +
                    '"',
                );
              }
              console.log(
                "Autonomous paused on movement, a short click and typing during inference",
              );
            } finally {
              driver.clickCount = savedCount;
              screen.getCursorScreenPoint = savedCursor;
              driver.typing = () => false;
            }
            DeepSeekVision.prototype.ask = async function () {
              this.observe("synthetic");
              await this.act([{ action: "press", text: "escape" }]);
              this.status("Waiting after Escape");
            };
            // Drive the real DeepSeek loop with synthetic captures and responses.
            // The first plan uses the old layout. The second is interrupted
            // after one key. The third must see progress, not replay that key.
            const { desktopCapturer } = require("electron");
            const getSources = desktopCapturer.getSources;
            const getStatus = systemPreferences.getMediaAccessStatus;
            const synthetic = DeepSeekVision.prototype.ask;
            let reads = 0,
              responses = 0;
            try {
              systemPreferences.getMediaAccessStatus = (what) =>
                what === "screen"
                  ? "granted"
                  : getStatus.call(systemPreferences, what);
              desktopCapturer.getSources = async () => [
                {
                  thumbnail: {
                    isEmpty: () => false,
                    toJPEG: () => Buffer.from("image" + ++reads),
                  },
                },
              ];
              driver.typing = () => false;
              driver.press = (key) => {
                assert.equal(key, "tab");
                presses++;
                screen.emit(
                  "display-metrics-changed",
                  {},
                  screen.getPrimaryDisplay(),
                  ["scaleFactor"],
                );
              };
              DeepSeekVision.prototype.ask = async function (text) {
                const target = this.pilot ? this.pilot.wire : this;
                const original = target.request;
                target.request = async (_, init) => {
                  const body = JSON.parse(init.body);
                  const i = ++responses;
                  assert.equal(reads, i);
                  if (i === 1) {
                    screen.emit(
                      "display-metrics-changed",
                      {},
                      screen.getPrimaryDisplay(),
                      ["workArea"],
                    );
                    await wait(85);
                  } else if (this.pilot) {
                    const last = JSON.parse(
                      body.messages[1].content,
                    ).history.at(-1);
                    assert.match(last.error, /Display changed/);
                    assert.equal(last.completed, i === 2 ? 0 : 1);
                    assert.equal(last.requested, i === 2 ? 1 : 2);
                  } else {
                    assert.match(
                      body.messages.at(-2).content,
                      /Display changed/,
                    );
                    assert.match(
                      body.messages.at(-2).content,
                      i === 2
                        ? /Completed steps: 0\/1/
                        : /Completed steps: 1\/2/,
                    );
                  }
                  const message =
                    i === 3
                      ? { content: "Replanned visually" }
                      : {
                          tool_calls: [
                            {
                              id: "display-" + i,
                              type: "function",
                              function: {
                                name: "desktop",
                                arguments: JSON.stringify(
                                  this.pilot
                                    ? {
                                        commands:
                                          i === 1
                                            ? "press enter"
                                            : "press tab\npress enter",
                                      }
                                    : {
                                        steps:
                                          i === 1
                                            ? [
                                                {
                                                  action: "press",
                                                  text: "enter",
                                                },
                                              ]
                                            : [
                                                {
                                                  action: "press",
                                                  text: "tab",
                                                },
                                                {
                                                  action: "press",
                                                  text: "enter",
                                                },
                                              ],
                                      },
                                ),
                              },
                            },
                          ],
                        };
                  return Response.json({ choices: [{ message }] });
                };
                try {
                  await ask.call(this, text);
                } finally {
                  target.request = original;
                }
              };
              await send("continue after display changes");
              await check(
                '!busy && $("answer").textContent==="Replanned visually"',
              );
              assert.equal(presses, 1);
              assert.equal(responses, 3);
              console.log(
                "DeepSeek resumed twice after display changes, with no stale or duplicate key",
              );
            } finally {
              desktopCapturer.getSources = getSources;
              systemPreferences.getMediaAccessStatus = getStatus;
              DeepSeekVision.prototype.ask = synthetic;
              driver.typing = () => false;
              driver.press = (key) => {
                assert.equal(key, "escape");
                assert.equal(typeof stopKey, "function");
                presses++;
              };
              presses = 0;
            }
            await send("test escape");
            await check(
              '$("answer").textContent==="Waiting after Escape" && busy',
            );
            assert.equal(presses, 1);
            stopKey();
            await check(
              '!busy && $("answer").textContent.includes("Esc again to close")',
            );
            stopKey();
            assert(!bar.isVisible());
            console.log("Model Escape keeps the manual stop shortcut active");
          } finally {
            systemPreferences.isTrustedAccessibilityClient = trusted;
            Object.assign(globalShortcut, {
              register,
              unregister,
              isRegistered,
            });
            Object.assign(driver, { press, typing });
            bar.showInactive();
          }
        }
      } finally {
        DeepSeekVision.prototype.ask = ask;
      }
      if (!automaticVision) await run('$("vision").onclick()');
      assert.equal(
        await run('anydive.invoke("settings").then(p=>p.visionEnabled)'),
        automaticVision,
      );
      assert.equal(
        await run('anydive.invoke("settings").then(p=>p.autoInput)'),
        automaticVision,
      );
    } finally {
      dialog.showMessageBox = show;
    }
    console.log("DeepSeek screen sharing and layout passed");
    await run("openSettings()");
    await run('$("provider").value="custom";loadProvider()');
    await run(
      '$("baseUrl").value="https://api.openai.com/v1/";$("baseUrl").oninput()',
    );
    assert(
      await run(
        '$("baseHint").textContent.includes("Responses API") && $("model").placeholder==="gpt-6.1-sol"',
      ),
    );
    if (process.platform !== "linux") {
      assert(
        await run(
          '!$("cloudVoice").hidden && !$("realtimeSpeech").checked && $("speechModelRow").hidden && !$("speakReplies").checked && $("interfaceLanguage").value==="en" && usesWhisper()',
        ),
      );
      await run('$("realtimeSpeech").click()');
      assert(
        await run(
          'realtimeSpeech() && !$("speechModelRow").hidden && $("speechModel").value==="gpt-realtime-2.1" && !usesWhisper()',
        ),
      );
      await run('$("realtimeSpeech").click()');
      assert(await run('!realtimeSpeech() && $("speechModelRow").hidden'));
      await run('$("realtimeSpeech").click()');
      await run(
        '$("speechModel").value="gpt-realtime";$("speechModel").onchange();$("interfaceLanguage").value="zh-Hans"',
      );
      assert(
        await run(
          '$("speechModelDetail").textContent.includes("GPT Realtime")',
        ),
      );
      assert(
        await run(
          'canSpeak() && !usesWhisper() && $("voiceOptions").hidden && $("localPanel").hidden',
        ),
      );
      const vad = await require("../app/silero").Silero.create();
      await vad.score(Buffer.alloc(960));
      assert((await vad.score(Buffer.alloc(960))) < 0.35);
      await vad.close();
    }
    await run('$("model").value="gpt-6.1-sol";save(false)');
    if (process.platform !== "linux") {
      await check(
        'prefs.realtimeSpeech && !prefs.autoListen && prefs.speechModel==="gpt-realtime" && document.documentElement.lang==="zh-Hans"',
      );
      await run("openSettings()");
      assert(
        await run(
          '$("tabOptions").textContent==="偏好设置" && $("speechModel").value==="gpt-realtime" && $("pilotPanel").textContent.includes("视觉控制")',
        ),
      );
      await run(
        '$("interfaceLanguage").value="en";$("speechModel").value="gpt-live-transcribe";save(false)',
      );
      await check(
        'prefs.locale==="en" && prefs.speechModel==="gpt-live-transcribe" && $("tabOptions").textContent==="Preferences" && $("pilotPanel").textContent.includes("Visual control")',
      );
      console.log(
        "Independent interface language and speech model settings passed",
      );
    }
    await check(
      automaticVision
        ? 'prefs.visionProvider==="OpenAI" && !$("vision") && prefs.visionEnabled'
        : 'prefs.visionProvider==="OpenAI" && !$("vision").hidden && !prefs.visionEnabled',
    );
    dialog.showMessageBox = async () => assert.fail("No extra confirmation");
    try {
      if (!automaticVision) await run('$("vision").onclick()');
      await check("prefs.autoInput && prefs.visionEnabled");
      if (process.platform !== "linux") {
        const { OpenAIResponses } = require("../app/vercel");
        process.env.ANYDIVE_CUSTOM_BASE_URL = "https://api.openai.com/v1";
        const original = OpenAIResponses.prototype.ask;
        const { Transport } = require("../app/pilot/transport");
        const warm = Transport.prototype.warm;
        let warmed;
        Transport.prototype.warm = function () {
          warmed = this;
        };
        // Use one simulated pointer across arm(), streamed actions and the
        // final batch. Mixing real and fake coordinates mimics a takeover.
        screen.getCursorScreenPoint = () => ({ x: 1, y: 2 });
        const events = [];
        OpenAIResponses.prototype.ask = async function (text) {
          assert(this.pilot);
          const p = this.pilot;
          assert.equal(p.wire.key, "synthetic-gateway-key");
          assert(p.wire === warmed);
          p.env.prepare = async () => {};
          p.env.capture = {
            select() {},
            stop() {},
            fence() {},
            frame: async () => ({ images: ["fake"], meta: {} }),
          };
          p.env.controls = () => ({
            driver: {
              type: (t) => events.push(t),
              press: (k) => events.push(k),
            },
            point: screen.getCursorScreenPoint,
            taken: () => false,
            approve: () => assert.fail("Unexpected confirmation"),
          });
          p.wire = {
            close() {},
            send: async () => ({
              status: "completed",
              output: [
                {
                  type: "custom_tool_call",
                  name: "desktop",
                  call_id: events.length ? "done" : "input",
                  input: events.length
                    ? 'done "DSL complete"'
                    : 'type "test"\npress enter',
                },
              ],
            }),
          };
          return original.call(this, text);
        };
        try {
          bar.hide();
          await run(
            'input.value="测试";input.dispatchEvent(new InputEvent("input",{data:"测试"}));true',
          );
          for (let i = 0; i < 80 && !warmed; i++) await wait(20);
          assert(warmed);
          assert.equal(events.length, 0);
          await send("exercise vision");
          await check('$("answer").textContent==="DSL complete" && !busy');
          assert.deepEqual(events, ["test", "enter"]);
          console.log("OpenAI batch, feedback and completion passed");
          const { Dictation } = require("../app/dictation");
          const connect = Dictation.prototype.connect;
          let mic;
          Dictation.prototype.connect = function () {
            mic = this;
            this.disconnect();
            this.socket = { readyState: 1, send() {}, terminate() {} };
            this.receive({ type: "session.updated" });
          };
          try {
            assert.equal(await voiceHandler({}, true), undefined);
            const session = await voiceHandler({}, false);
            assert.equal(session.rate, 24000);
            assert.equal(session.capture, false);
            assert(mic);
            assert.equal(
              mic.session.update.session.audio.input.transcription.model,
              "gpt-live-transcribe",
            );
            let waiting;
            const ready = new Promise((resolve) => {
              waiting = resolve;
            });
            OpenAIResponses.prototype.ask = async function (text) {
              if (text === "barge") {
                this.pilot.env.controls = () => ({
                  driver: { press: (k) => events.push(k) },
                  point: screen.getCursorScreenPoint,
                  taken: () => false,
                });
                this.pilot.wire.send = async () => ({
                  status: "completed",
                  output: [
                    {
                      type: "custom_tool_call",
                      name: "desktop",
                      call_id: "barge",
                      input: "sleep 3000\npress enter",
                    },
                  ],
                });
                const exec = require("../app/pilot/execute").execute;
                this.pilot.env.execute = (...args) => {
                  waiting();
                  return exec(...args);
                };
              }
              return original.call(this, text);
            };
            const task = send("barge");
            await ready;
            for (let i = 0; i < 2; i++) mic.process(Buffer.alloc(960), 1);
            await task;
            mic.receive({
              type: "conversation.item.input_audio_transcription.delta",
              item_id: "speech",
              delta: "partial",
            });
            await check(
              '$("draft").textContent==="partial" && $("answer").textContent!=="partial" && !busy',
            );
            for (let i = 0; i < 13; i++) mic.process(Buffer.alloc(960), 0);
            mic.receive({
              type: "input_audio_buffer.committed",
              item_id: "speech",
            });
            mic.receive({
              type: "conversation.item.input_audio_transcription.completed",
              item_id: "speech",
              transcript: "取消任务",
            });
            await check(
              '$("answer").textContent.includes("Task cancelled") && $("spoken").textContent.includes("取消任务") && !$("draft").textContent && !busy',
            );
            assert.deepEqual(events, ["test", "enter"]);
            console.log(
              "Synthetic speech paused a running batch and cancelled without sending Enter",
            );
            if (process.platform === "win32") {
              OpenAIResponses.prototype.ask = original;
              await checkDualModelVoice(run, check, () => mic);
              await checkDualModelVoice(run, check, () => mic, true);
            }
          } finally {
            Dictation.prototype.connect = connect;
            ipcMain.emit("stop", {});
          }
        } finally {
          screen.getCursorScreenPoint = originalCursor;
          Transport.prototype.warm = warm;
          OpenAIResponses.prototype.ask = original;
          bar.showInactive();
        }
      }
      await run("openSettings()");
      if (process.platform !== "linux") {
        await run('$("tabOptions").click();$("pilotPanel").open=true');
        await check(
          '!$("pilotPanel").hidden && $("pilotEffort").value==="low" && $("pilotStats").textContent.length>0',
        );
        await run('$("tabConnection").click()');
      }
      await run('$("model").value="different-model";save(false)');
      await check(
        automaticVision
          ? 'prefs.autoInput && prefs.visionEnabled && !$("vision")'
          : "!prefs.autoInput && !prefs.visionEnabled",
      );
    } finally {
      dialog.showMessageBox = show;
    }
    console.log(
      "Official Responses API selection and vision after model change passed",
    );
    console.log("Synthetic capture, crop and recording passed");
    app.exit(process.exitCode || 0);
  })
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
