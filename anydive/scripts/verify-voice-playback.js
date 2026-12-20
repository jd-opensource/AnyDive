// Run with the packaged Electron executable. Uses a synthetic microphone and
// audio signal; no user's microphone, network service, model key or transcript.
const { app, BrowserWindow, session, ipcMain } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { pathToFileURL } = require("node:url");
const root = path.resolve(
  process.argv
    .find((value) => value.startsWith("--voice-app-root="))
    ?.slice("--voice-app-root=".length) || path.join(__dirname, "../app"),
);
const directory = fs.mkdtempSync(
  path.join(os.tmpdir(), "anydive-duplex-check-"),
);
app.setPath("userData", directory);
app.once("quit", () => {
  try {
    fs.rmSync(directory, { recursive: true, force: true, maxRetries: 3 });
  } catch {}
});
app.commandLine.appendSwitch("use-fake-device-for-media-stream");
app.commandLine.appendSwitch("use-fake-ui-for-media-stream");
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
const timer = setTimeout(() => {
  console.error("Voice playback verification timed out");
  app.exit(1);
}, 30000);
let window;
let systemAudio;
const playbackReports = [];
ipcMain.on("narrationState", (event, value) => {
  if (
    event.sender !== window?.webContents ||
    event.senderFrame !== window.webContents.mainFrame
  )
    throw Error("Unexpected playback sender");
  if (value.state === "fixtureReady")
    window.webContents.send("ui", "speechAudio", {
      id: 1,
      ...systemAudio,
    });
  else playbackReports.push(value);
});
app
  .whenReady()
  .then(async () => {
    const { Narrator } = require(path.join(root, "narrator"));
    const narrator = new Narrator(undefined, "darwin", async (audio) => {
      systemAudio = audio;
    });
    const languages = [];
    const options = {
      language: "en-US",
      onVoice: ({ locale, supported }) => {
        if (!supported) throw Error("Required system speech voice is missing");
        languages.push(locale);
      },
    };
    await narrator.say(
      "AnyDive is reading a model question while the microphone keeps listening.",
      1.5,
      options,
    );
    if (
      !systemAudio ||
      systemAudio.samples.length < 12000 ||
      !systemAudio.samples.some((value) => Math.abs(value) > 0.001)
    )
      throw Error("Mac system speech did not produce usable PCM audio");
    // Use Chinese PCM for the actual playback/continuous-mic check. An English
    // system default must not decide the language of a Chinese model reply.
    systemAudio = null;
    await narrator.say(
      "你想按年份筛选论文，还是打开 Google Scholar 搜索结果？请告诉我你的选择。",
      1.5,
      options,
    );
    if (
      languages[0] !== "en-US" ||
      !["zh-CN", "zh-TW"].includes(languages[1]) ||
      !systemAudio ||
      systemAudio.samples.length < 24000 ||
      !systemAudio.samples.some((value) => Math.abs(value) > 0.001)
    )
      throw Error("Chinese system speech did not produce usable PCM audio");
    session.defaultSession.setPermissionRequestHandler(
      (contents, permission, callback) =>
        callback(contents === window?.webContents && permission === "media"),
    );
    session.defaultSession.setPermissionCheckHandler(
      (contents, permission) =>
        contents === window?.webContents && permission === "media",
    );
    const html = path.join(directory, "index.html");
    fs.writeFileSync(
      html,
      '<!doctype html><meta charset="utf-8"><title>Voice playback verification</title>',
    );
    window = new BrowserWindow({
      show: false,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        backgroundThrottling: false,
        preload: path.join(root, "preload.js"),
      },
    });
    await window.loadFile(html);
    await window.webContents.executeJavaScript(
      fs.readFileSync(path.join(root, "voice-playback.js"), "utf8") +
        "\nwindow.VoicePlayback = VoicePlayback; void 0;",
    );
    const result = await window.webContents.executeJavaScript(`(async () => {
    const ensure = (condition, message) => { if (!condition) throw Error(message); };
    const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));
    const until = async (test) => {
      const end = performance.now() + 10000;
      while (!test()) { if (performance.now() > end) throw Error('Audio event timeout'); await wait(20); }
    };
    const mic = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
    const context = new AudioContext({sampleRate:24000});
    await context.audioWorklet.addModule(${JSON.stringify(pathToFileURL(path.join(root, "audio.js")).href)});
    let frames = 0;
    const processor = new AudioWorkletNode(context, 'pcm');
    processor.port.onmessage = ({data}) => { ensure(data.byteLength === 960, 'Invalid microphone frame'); frames++; };
    context.createMediaStreamSource(mic).connect(processor).connect(context.destination);
    await context.resume();
    const reports = [];
    const playback = new VoicePlayback(value => { reports.push(value); anydive.send('narrationState', value); }, () => mic.getAudioTracks()[0]);
    const samples = Float32Array.from({length:48000}, (_, i) => 0.1 * Math.sin(i * .07));
    anydive.on('ui', (name, value) => { if (name === 'speechAudio') void playback.receive(value); });
    anydive.send('narrationState', {state:'fixtureReady'});
    await until(() => reports.some(r => r.id === 1));
    ensure(reports[0].state === 'playing' && reports[0].echoControlled, 'Echo reference unavailable');
    const before = frames;
    await wait(400);
    ensure(frames - before >= 10, 'Microphone paused during playback');
    const stats = await playback.receiver.getStats();
    ensure([...stats.values()].some(s => s.type === 'inbound-rtp' && s.packetsReceived > 0), 'No local audio packets received');
    await playback.receive({id:1,stop:true});
    ensure(playback.audio.muted && !playback.source, 'Interruption did not mute audio');
    void playback.receive({id:2,samples:new Float32Array(6000),sampleRate:24000});
    await until(() => reports.some(r => r.id === 2 && r.state === 'ended'));
    playback.close();
    void playback.receive({id:3,samples,sampleRate:24000});
    playback.close();
    void playback.receive({id:4,samples:new Float32Array(6000),sampleRate:24000});
    await until(() => reports.some(r => r.id === 4 && r.state === 'ended'));
    ensure(!reports.some(r => r.id === 3 && r.state === 'playing'), 'Stale audio played after reset');
    playback.close();
    mic.getTracks().forEach(track => track.stop());
    await context.close();
    return { result:'passed', syntheticMicrophone:true, echoControlled:true, continuousCapture:true, interrupt:true, restart:true };
  })()`);
    if (
      !playbackReports.some(
        (value) =>
          value.id === 1 && value.state === "playing" && value.echoControlled,
      )
    )
      throw Error("Playback IPC failed");
    console.log(
      JSON.stringify({
        ...result,
        sandboxedIPC: true,
        systemSpeech: true,
        systemSpeechLanguages: languages,
        speechRate: 1.5,
      }),
    );
    clearTimeout(timer);
    window.destroy();
    app.exit(0);
  })
  .catch((error) => {
    console.error(error);
    clearTimeout(timer);
    window?.destroy();
    app.exit(1);
  });
