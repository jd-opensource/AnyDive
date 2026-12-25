import { display } from '/i18n.js';

export function setupVoice({ button, caption, langSelect, useServerRealtime, onBrowserTranscript }) {
  let active = null;

  function postSpeechHold(hold) {
    fetch('/speech', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hold }),
    }).catch(() => {});
  }

  function stop(message = 'Voice input off', literal = false) {
    const session = active;
    active = null;
    if (session) {
      try { session.releaseHold?.(); } catch {}
      try { session.recognition?.stop(); } catch {}
      try { session.socket?.close(); } catch {}
      try { session.stream?.getTracks().forEach(tr => tr.stop()); } catch {}
      try { session.ctx?.close(); } catch {}
    }
    display(button, 'Start voice');
    button.removeAttribute('data-recording');
    if (message) display(caption, message, literal);
  }

  async function startServerRealtime(session) {
    display(caption, 'Opening microphone…');
    const ctx = (session.ctx = new AudioContext({ sampleRate: 24000 }));
    if (ctx.sampleRate !== 24000) {
      throw new Error('Browser requires 24 kHz AudioContext support.');
    }
    await ctx.resume();
    await ctx.audioWorklet.addModule('/pcm.js');
    if (active !== session) return;

    const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } });
    if (active !== session) {
      stream.getTracks().forEach(tr => tr.stop());
      return;
    }
    session.stream = stream;
    const pcm = new AudioWorkletNode(ctx, 'pcm');
    const wsProto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = (session.socket = new WebSocket(`${wsProto}//${location.host}/voice`));
    display(caption, 'Connecting to Realtime…');

    stream.getAudioTracks()[0].onended = () => {
      if (active === session) stop('Microphone disconnected');
    };
    socket.onmessage = ev => {
      if (active !== session) return;
      const data = JSON.parse(ev.data);
      display(caption, data.text, data.transcript === true);
      if (data.error) session.error = data.text;
      if (data.ready) {
        ctx.createMediaStreamSource(stream).connect(pcm);
        pcm.connect(ctx.destination);
      }
    };
    socket.onclose = () => {
      if (active === session) stop(session.error || 'Voice connection closed. Restart voice input.');
    };
    socket.onerror = () => {
      session.error = 'Voice connection closed. Restart voice input.';
    };
    pcm.port.onmessage = ev => {
      if (active !== session || socket.readyState !== WebSocket.OPEN) return;
      if (socket.bufferedAmount > 48000) {
        stop('Voice connection closed. Restart voice input.');
        return;
      }
      socket.send(ev.data);
    };
  }

  function startBrowserSpeech(session) {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      stop('Speech recognition not supported in this browser (use Chrome or Edge).');
      return;
    }
    const rec = (session.recognition = new SR());
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = langSelect.value || 'zh-CN';
    let holdingSpeech = false;
    const triggerHold = () => {
      if (!holdingSpeech) {
        holdingSpeech = true;
        postSpeechHold(true);
      }
    };
    const releaseHold = () => {
      if (holdingSpeech) {
        holdingSpeech = false;
        postSpeechHold(false);
      }
    };
    session.releaseHold = releaseHold;

    rec.onstart = () => {
      if (active === session) display(caption, 'Browser speech active · Speak to send or interrupt');
    };
    rec.onspeechstart = () => {
      if (active === session) triggerHold();
    };
    rec.onresult = ev => {
      if (active !== session) return;
      let interim = '';
      let finalText = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const res = ev.results[i];
        if (res.isFinal) finalText += res[0].transcript;
        else interim += res[0].transcript;
      }
      if (interim.trim()) {
        triggerHold();
        display(caption, `… ${interim.trim()}`, true);
      }
      if (finalText.trim()) {
        holdingSpeech = false;
        const clean = finalText.trim();
        display(caption, clean, true);
        onBrowserTranscript(clean);
      } else if (!interim.trim()) {
        releaseHold();
      }
    };
    rec.onerror = ev => {
      if (active !== session) return;
      releaseHold();
      if (ev.error === 'no-speech' || ev.error === 'aborted') return;
      stop(`Voice error: ${ev.error}`, true);
    };
    rec.onend = () => {
      releaseHold();
      if (active === session) {
        rec.lang = langSelect.value || 'zh-CN';
        try { rec.start(); } catch { stop('Voice input off'); }
      }
    };
    rec.start();
  }

  button.disabled = false;
  button.onclick = async () => {
    if (active) {
      stop('Voice input off');
      return;
    }
    const session = (active = {});
    display(button, 'Stop voice');
    button.setAttribute('data-recording', 'true');
    try {
      if (useServerRealtime()) {
        await startServerRealtime(session);
      } else {
        startBrowserSpeech(session);
      }
    } catch (err) {
      if (active === session) stop(`Voice setup failed: ${err.message}`, true);
    }
  };

  langSelect.onchange = () => {
    if (active?.recognition) {
      try { active.recognition.stop(); } catch {}
    }
  };

  return stop;
}
