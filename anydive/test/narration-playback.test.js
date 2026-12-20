const test = require("node:test");
const assert = require("node:assert/strict");
const { NarrationPlayback } = require("../app/narration-playback");
const audio = { samples: new Float32Array(2400), sampleRate: 24000 };

test("echo-controlled playback keeps microphone forwarding open; missing AEC stays gated", async () => {
  const sent = [];
  const playback = new NarrationPlayback((value) => sent.push(value));
  const controller = new AbortController();
  const pending = playback.play(audio, controller.signal);
  assert.equal(playback.blocksMicrophone, false); // connection has no sound yet
  playback.receive({ id: 1, state: "playing", echoControlled: true });
  assert.equal(playback.blocksMicrophone, false);
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(playback.blocksMicrophone, false);
  assert.deepEqual(sent.at(-1), { id: 1, stop: true });
  const next = playback.play(audio, new AbortController().signal);
  assert.equal(playback.receive({ id: 1, state: "ended" }), false);
  playback.receive({ id: 2, state: "playing", echoControlled: false });
  assert.equal(playback.blocksMicrophone, true);
  playback.receive({ id: 2, state: "ended" });
  await next;
  assert.equal(playback.blocksMicrophone, true); // acoustic tail
});

test("answering before the first audio packet cancels narration without dropping the microphone preroll", async () => {
  const sent = [];
  const playback = new NarrationPlayback((value) => sent.push(value));
  const controller = new AbortController();
  const waiting = playback.play(audio, controller.signal);
  assert.equal(playback.blocksMicrophone, false);
  controller.abort();
  await assert.rejects(waiting, { name: "AbortError" });
  assert.equal(playback.blocksMicrophone, false);
  assert.equal(
    playback.receive({ id: 1, state: "playing", echoControlled: true }),
    false,
  );
  assert.deepEqual(sent.at(-1), { id: 1, stop: true });
});

test("stalled or malformed playback cannot leave narration stuck", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sent = [];
  const playback = new NarrationPlayback((value) => sent.push(value));
  const pending = playback.play(audio, new AbortController().signal);
  t.mock.timers.tick(16000);
  await assert.rejects(pending, /timed out/);
  assert.equal(playback.pending, null);
  assert.deepEqual(sent.at(-1), { id: 1, stop: true });
  await assert.rejects(
    playback.play(
      { samples: "path", sampleRate: 24000 },
      new AbortController().signal,
    ),
    /Invalid/,
  );
});

test("explicit stop clears an already settled renderer sequence and remains idempotent", async () => {
  const sent = [];
  const playback = new NarrationPlayback((value) => sent.push(value));
  const controller = new AbortController();
  const pending = playback.play(audio, controller.signal);
  playback.stop();
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(playback.pending, null);
  assert.deepEqual(sent.at(-1), { id: 1, stop: true });
  playback.stop();
  assert.deepEqual(sent.at(-1), { id: 1, stop: true });
});
