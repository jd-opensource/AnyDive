const $ = (id) => document.getElementById(id);
const input = $("prompt");
const composition = new CompositionGuard(input);
let externalInput = false,
  startingDictation = false,
  dictationToken;
const imeListener = new InputMethodListener(input, {
  caption: (text) => caption({ text, final: false }),
  async final(text) {
    const token = dictationToken;
    externalInput = false;
    refresh();
    try {
      const accepted = await anydive.invoke("dictation", "commit", token, text);
      if (token !== dictationToken) return;
      if (accepted && input.value.trim() === text) input.value = "";
      if (!accepted)
        status(
          tr("Dictation paused. Review the text or start voice input again."),
        );
    } catch (error) {
      if (token === dictationToken) fail(error);
    }
    refresh();
  },
  review() {
    cancelInputMethod();
    status(tr("Text received. Review it and press Send."));
    refresh();
  },
  reviewing() {
    status(tr("Text received. Review it and press Send."));
  },
  stopped(reason) {
    cancelInputMethod();
    externalInput = false;
    status(
      tr(
        reason === "activation"
          ? "Voice activation timed out. Return to the command field and start again."
          : "Dictation paused. Review the text or start voice input again.",
      ),
    );
    refresh();
  },
});
function cancelInputMethod() {
  const token = dictationToken;
  dictationToken = undefined;
  externalInput = false;
  if (token !== undefined)
    void anydive.invoke("dictation", "cancel", token).catch(() => {});
}
const externalVoice = () =>
  voiceInput(prefs?.voiceInput, prefs?.platform) !== "provider";
const defaultPrompt = input.placeholder;
let commandDone;
function applyLanguage(settings) {
  panel.classList.toggle("mac", settings.platform === "darwin");
  showMode(settings.dryRun);
  if (settings.platform === "win32") windowsBar.init();
  const entry = settings.languages.find((l) => l.id === settings.language);
  commandDone = entry?.status?.done;
  input.lang = $("answer").lang = entry?.id || "";
  input.placeholder =
    entry?.examples && entry.id !== "en"
      ? "“" + entry.examples[0] + "”"
      : tr(defaultPrompt);
  refresh();
}
let awaitingAnswer = false,
  readingAloud = false;
let voice = false,
  busy = false,
  stream,
  context,
  recorder,
  display,
  opening,
  version = 0;
const voicePlayback = new VoicePlayback(
  (value) => anydive.send("narrationState", value),
  () => stream?.getAudioTracks()[0],
);
const video = document.createElement("video");
video.muted = true;
const panel = document.querySelector("main");
function resizeBar() {
  const style = getComputedStyle(panel);
  const height =
    panel.offsetHeight +
    parseFloat(style.marginTop) +
    parseFloat(style.marginBottom);
  anydive.send("resize", height, !$("settings").hidden, panel.dataset.mode);
}
new ResizeObserver(resizeBar).observe(panel);

let listeningMessage = false;
function syncResponse() {
  $("response").hidden =
    !$("answer").textContent ||
    (listeningMessage && voice && !$("identity").hidden);
}
function refresh() {
  const listening = voice || externalInput;
  const text = !!input.value.trim();
  const textOnly = prefs?.provider === "deepseek" && !externalVoice();
  const vision = $("vision");
  if (vision) {
    vision.hidden = !prefs?.visionProvider;
    vision.disabled = busy;
    vision.setAttribute("aria-pressed", String(!!prefs?.visionEnabled));
    vision.textContent = tr(
      prefs?.autoInput
        ? "Auto vision"
        : prefs?.visionEnabled
          ? "Vision on"
          : "Vision",
    );
    vision.title = tr(
      prefs?.visionEnabled
        ? "Turn off screen sharing"
        : "Share the main display with {provider}?",
      { provider: prefs?.visionProvider },
    );
  }
  $("go").disabled = startingDictation || (textOnly && !text);
  $("go").classList.toggle("text", text || textOnly);
  $("go").classList.toggle("voice", listening);
  $("go").title =
    text || textOnly
      ? tr("Run command")
      : listening
        ? tr("End voice")
        : tr(externalVoice() ? "Dictate a command" : "Start voice");
  $("go").setAttribute("aria-label", $("go").title);
  $("stop").hidden = !busy && !listening && !awaitingAnswer;
  $("state").textContent = readingAloud
    ? tr("Reading aloud")
    : awaitingAnswer
      ? tr("Waiting for your answer")
      : listening
        ? !externalVoice() &&
          (prefs?.liveModels?.[prefs.provider] || prefs?.provider === "minicpm")
          ? tr("Sharing mic + screen")
          : tr("Listening")
        : busy
          ? tr("Working")
          : "";
  $("identity").classList.toggle("listening", listening);
  if (prefs?.platform === "win32") windowsBar.update();
  syncResponse();
}
function status(text) {
  listeningMessage = text === "Listening…" || text === tr("Listening…");
  $("answer").textContent =
    text === "Done"
      ? commandDone || tr(text)
      : text === "Listening…"
        ? tr(text)
        : text;
  syncResponse();
  if (prefs?.platform === "win32") windowsBar.status(text);
  $("answer").scrollTop = $("answer").scrollHeight;
}
function fail(e) {
  status(
    tr(e.message.replace(/^Error invoking remote method '[^']+': Error: /, "")),
  );
}
input.oninput = (event) => {
  refresh();
  if (
    $("settings").hidden &&
    input.value &&
    (input.value.length === 1 || input.value === event?.data)
  )
    anydive.send("warm");
};
$("stopNarration").onclick = () => anydive.send("stopNarration");
$("dismiss").onclick = () => {
  status("");
  if (prefs?.platform === "win32") traceView.clear();
};
function release() {
  version++;
  if (recorder?.state === "recording") recorder.stop();
  display?.getTracks().forEach((t) => t.stop());
  display = null;
  video.srcObject = null;
  frameCanvas.width = 0;
  opening = null;
}
function caption(data) {
  const history = $("spoken"),
    draft = $("draft"),
    panel = $("captions");
  if (!data) history.textContent = draft.textContent = "";
  else if (data.final) {
    history.textContent = (history.textContent + data.text + "\n").slice(-4000);
    draft.textContent = "";
  } else draft.textContent = data.text;
  panel.hidden = !history.textContent.trim() && !draft.textContent.trim();
  panel.scrollTop = panel.scrollHeight;
}
function reset() {
  voicePlayback.close();
  imeListener.stop();
  dictationToken = undefined;
  externalInput = false;
  caption(null);
  release();
  context?.close();
  context = null;
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  voice = busy = false;
  refresh();
}
async function startVoice(automatic, testing = false) {
  const v = version;
  const session = await anydive.invoke(
    testing ? "testVoice" : "voice",
    automatic,
  );
  if (v !== version || !session) return;
  voice = true;
  refresh();
  const mic = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
  });
  if (v !== version) {
    mic.getTracks().forEach((t) => t.stop());
    return;
  }
  stream = mic;
  stream.getAudioTracks()[0].onended = () => {
    if (stream === mic) anydive.send("stop", "microphone-ended");
  };
  context = new AudioContext({ sampleRate: session.rate || 24000 });
  await context.audioWorklet.addModule("audio.js");
  if (v !== version) return;
  const processor = new AudioWorkletNode(context, "pcm");
  processor.port.onmessage = (e) => {
    if (voice && v === version) anydive.send("audio", e.data);
  };
  context
    .createMediaStreamSource(stream)
    .connect(processor)
    .connect(context.destination);
  await context.resume();
  if (v === version && session.capture) await capture();
  return v === version && voice;
}
$("command").onsubmit = async (e) => {
  e.preventDefault();
  if (!$("settings").hidden || !composition.allowsSubmit()) return;
  if (input.value.trim()) {
    imeListener.stop();
    externalInput = false;
    anydive.send("command", input.value);
    input.value = "";
    refresh();
  } else if (voice || externalInput) anydive.send("stop", "command-submit");
  else if (externalVoice() || prefs?.provider !== "deepseek")
    await beginVoice();
};
async function beginDictation() {
  if (startingDictation) return;
  if (input.value.trim()) {
    status(
      tr("Send or clear the existing text before starting input method voice."),
    );
    return;
  }
  startingDictation = true;
  refresh();
  try {
    const prepared = await anydive.invoke("dictation", "prepare");
    if (!$("settings").hidden) return;
    const requested = version;
    externalInput = true;
    dictationToken = prepared.token;
    input.focus();
    // Chromium must publish the editable first responder before AppKit starts.
    await new Promise(requestAnimationFrame);
    if (requested !== version || !$("settings").hidden) return;
    const review = inputMethodReview(
      prefs.inputMethod,
      prefs.inputMethodReviews,
    );
    imeListener.start({ review, activationGraceMs: 15000 });
    const started = await anydive.invoke("dictation", "start", prepared.token);
    if (requested !== version || !externalInput) return;
    status(
      tr(
        review
          ? "Start {method} here. Received text appears in captions for review; press Send when it is ready."
          : started
            ? "Listening to {method}. Captions update here; committed text sends after a 1.2-second pause. Start voice again for the next instruction."
            : "Start {method} voice input from its menu or shortcut, then return here before speaking. Captions update as text arrives; committed text sends after a 1.2-second pause.",
        { method: tr(inputMethodName(prefs.inputMethod)) },
      ),
    );
  } catch (error) {
    imeListener.stop();
    cancelInputMethod();
    fail(error);
  } finally {
    startingDictation = false;
    refresh();
  }
}
async function beginVoice(automatic = false) {
  const requested = version;
  try {
    if (!prefs?.onboarded) {
      await openSettings();
      return;
    }
    if (voiceInput(prefs?.voiceInput, prefs?.platform) === "input-method") {
      if (!automatic) await beginDictation();
      return;
    }
    await startVoice(automatic);
  } catch (e) {
    if (requested !== version) return;
    anydive.send("stop", "renderer-error");
    setTimeout(() => fail(e), 60);
  }
}
$("vision").onclick = async () => {
  const button = $("vision");
  button.disabled = true;
  try {
    Object.assign(prefs, await anydive.invoke("vision", !prefs.visionEnabled));
  } catch (e) {
    fail(e);
  } finally {
    refresh();
    input.focus();
  }
};
$("stop").onclick = () => anydive.send("stop", "stop-button");
document.onkeydown = (e) => {
  if (e.isComposing) return;
  if (e.key === "Escape") {
    if (externalInput) {
      imeListener.stop();
      cancelInputMethod();
      e.preventDefault();
      status(tr("Review the text, then send. Press Esc again to close."));
      return;
    }
    if (!$("settings").hidden) $("back").click();
    else anydive.send("hide");
  }
};
function capture() {
  if (opening) return opening;
  const v = version;
  opening = (async () => {
    const s = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: 24 },
      audio: false,
    });
    if (v !== version) {
      s.getTracks().forEach((t) => t.stop());
      throw Error("Cancelled");
    }
    display = s;
    s.getVideoTracks()[0].onended = () => {
      if (s === display) anydive.send("stop", "display-ended");
    };
    video.srcObject = s;
    await video.play();
  })();
  return opening;
}
const frameCanvas = document.createElement("canvas");
async function media(kind, arg) {
  await capture();
  if (kind === "record") {
    const parts = [];
    const blob = await new Promise((resolve, reject) => {
      recorder = new MediaRecorder(display, { mimeType: "video/webm" });
      const current = recorder;
      current.ondataavailable = (e) => parts.push(e.data);
      current.onerror = () => reject(Error("Recording failed"));
      current.onstop = () => resolve(new Blob(parts));
      current.start();
      setTimeout(() => {
        if (current.state === "recording") current.stop();
      }, arg * 1000);
    });
    return blob.arrayBuffer();
  }
  const { videoWidth: w, videoHeight: h } = video;
  const c = kind === "crop" ? document.createElement("canvas") : frameCanvas;
  const r = kind === "crop" ? arg : { x: 0, y: 0, w: 1000, h: 1000 };
  const scale = kind === "crop" ? 1 : Math.min(1, 1440 / Math.max(w, h));
  const width = Math.max(1, Math.round(((w * r.w) / 1000) * scale));
  const height = Math.max(1, Math.round(((h * r.h) / 1000) * scale));
  if (c.width !== width) c.width = width;
  if (c.height !== height) c.height = height;
  c.getContext("2d").drawImage(
    video,
    (w * r.x) / 1000,
    (h * r.y) / 1000,
    (w * r.w) / 1000,
    (h * r.h) / 1000,
    0,
    0,
    c.width,
    c.height,
  );
  return kind === "crop" ? c.toDataURL() : c.toDataURL("image/jpeg", 0.78);
}
anydive.on("ui", async (name, data) => {
  switch (name) {
    case "speechAudio":
      void voicePlayback.receive(data);
      break;
    case "voiceTest":
      speechTestEvent(data);
      break;
    case "dictate":
      if (!$("settings").hidden) return;
      if (voice || externalInput) anydive.send("stop", "shortcut");
      else await beginVoice();
      break;
    case "desktopPermissions":
      await desktopPermissions(data === true);
      break;
    case "setup":
      input.value = data;
      refresh();
      if ($("settings").hidden) $("gear").click();
      break;
    case "reconnect":
      if ($("settings").hidden) openSettings(null, true);
      break;
    case "model":
      displayModel(prefs.provider, data);
      break;
    case "focus":
      input.focus();
      break;
    case "level":
      if (voice)
        $("state").textContent =
          tr("Listening") +
          " " +
          "▮".repeat(Math.min(5, Math.max(1, Math.round(data * 5))));
      break;
    case "question":
      awaitingAnswer = !!data;
      refresh();
      $("questionPanel").hidden = !data;
      $("questionText").textContent = data?.question || "";
      $("questionHint").textContent = tr(
        data?.voiceReply === false
          ? "Type your answer above. This voice source does not support spoken answers during a task."
          : "Reply by voice or type above. The task will continue after your answer.",
      );
      $("questionChoices").replaceChildren();
      for (const option of data?.options || []) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = option;
        button.onclick = () => {
          for (const child of $("questionChoices").children)
            child.disabled = true;
          anydive.send("command", option);
        };
        $("questionChoices").append(button);
      }
      break;
    case "narrating":
      readingAloud = !!data;
      refresh();
      $("stopNarration").hidden = !data;
      break;
    case "caption":
      caption(data);
      break;
    case "status":
      status(data);
      break;
    case "trace":
      if (data) traceView.add(data);
      else traceView.clear();
      break;
    case "action":
      windowsBar.action(data);
      break;
    case "busy":
      busy = data;
      refresh();
      break;
    case "reset":
      reset();
      if (typeof resetSpeechTest === "function") resetSpeechTest();
      break;
    case "release":
      release();
      break;
    case "cancel":
      if (recorder?.state === "recording") recorder.stop();
      break;
    case "media":
      try {
        anydive.send("result", data.id, await media(data.kind, data.arg));
      } catch (e) {
        anydive.send("result", data.id, null, e.message);
      }
  }
});
input.focus();
