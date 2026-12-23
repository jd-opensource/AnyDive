const questions = require("../questions");
const interaction = require("../interaction");
const { DesktopFormatError } = require("../chat-stream");
const { Memory, excerpt } = require("./memory");
const { Transport } = require("./transport");
const { planBatch, pilotInstructions } = require("./dsl");
const {
  newTaskMemory,
  recordUpdate,
  answeredAside,
  recordInputs,
  recordChoice,
  taskContext,
} = require("./task-memory");
const { CommandStream } = require("./stream");
const { execute, sendsInput } = require("./execute");
const { diffScore } = require("../freefall/change");
const {
  Reobserve,
  Takeover,
  WindowsInputError,
  WindowsPointerStalled,
  PointerAlignmentError,
} = require("../input-guard");
function options(p = {}) {
  const integer = (v, d, max) =>
    Number.isInteger(v) && v >= 1 && v <= max ? v : d;
  return {
    effort: ["low", "medium", "high"].includes(p.effort) ? p.effort : "low",
    tier: ["default", "priority"].includes(p.tier) ? p.tier : "default",
    speed: ["fast", "balanced", "deliberate"].includes(p.speed)
      ? p.speed
      : "balanced",
    minutes: integer(p.minutes, 15, 180),
    tokens: integer(p.tokens, 200000, 5000000),
  };
}
function decision(r) {
  if (r?.status !== "completed" || r.error || !Array.isArray(r.output))
    throw Error("Incomplete OpenAI response.");
  const calls = [],
    answers = [];
  for (const o of r.output) {
    if (o.status && o.status !== "completed")
      throw Error("Incomplete OpenAI output.");
    if (o.type === "reasoning") continue;
    if (
      o.type === "function_call" &&
      ["desktop", "ask_user"].includes(o.name) &&
      o.call_id &&
      typeof o.arguments === "string"
    ) {
      let args;
      try {
        args = JSON.parse(o.arguments);
      } catch {
        throw new DesktopFormatError("Invalid tool response.");
      }
      if (o.name === "ask_user") {
        calls.push({ ...o, question: questions.validate(args) });
        continue;
      }
      if (typeof args?.commands !== "string")
        throw new DesktopFormatError("Invalid tool response.");
      calls.push({ ...o, input: args.commands });
      continue;
    }
    if (o.type === "message") {
      for (const p of o.content) answers.push(p.text || p.refusal || "");
    } else if (
      o.type === "custom_tool_call" &&
      o.name === "desktop" &&
      typeof o.input === "string" &&
      typeof o.call_id === "string" &&
      o.call_id
    )
      calls.push(o);
    else throw Error("Unexpected OpenAI output.");
  }
  if (calls.length > 1 || (!calls.length && !answers.join("").trim()))
    throw Error("Expected one desktop batch or an answer.");
  return { call: calls[0], answer: answers.join("\n") };
}
const stats = [];
function clearStats() {
  stats.length = 0;
}
function summary() {
  const groups = new Map();
  for (const row of stats) {
    const label = [row.model, row.effort, row.tier].join(" / ");
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(row);
  }
  return [...groups].map(([key, list]) => {
    const samples = list.map((t) => t.total).sort((a, b) => a - b);
    const pct = (p) => Math.round(samples[Math.ceil(samples.length * p) - 1]);
    const sum = (k) => list.reduce((n, t) => n + (t[k] || 0), 0);
    return {
      key,
      count: list.length,
      p50: pct(0.5),
      p95: pct(0.95),
      actions: sum("actions"),
      tokens: sum("tokens"),
      last: list.at(-1),
      lastVoice: list.findLast((row) => row.voice)?.voice,
    };
  });
}
class Pilot {
  constructor(client, env) {
    this.c = client;
    this.env = env;
    this.settings = options(env.options);
    this.wire = env.wire || new Transport(client.key);
    if (env.beta) this.wire.enableObservations?.();
    this.log = [];
    this.seen = new Set();
    this.sequence = 0;
    this.screen = 1;
    this.memory = new Memory();
  }
  candidate(probability) {
    this.holdUntil = probability >= 0.6 ? performance.now() + 120 : 0;
  }
  controls(display, input, revision) {
    const ctx = this.env.controls(display);
    const checkWindow = ctx.checkTarget ?? this.env.firstWindow?.check;
    return {
      ...ctx,
      ...input,
      checkTarget: () => {
        checkWindow?.();
        if (revision !== this.env.displayRevision?.()) throw new Reobserve();
      },
      hesitating: () => performance.now() < this.holdUntil,
    };
  }
  listen() {
    if (this.listening) return;
    this.env.capture.select(this.screen);
    this.listening = true;
  }
  clearSpeechFrame() {
    this.onset?.abort();
    this.onset = null;
    this.speechFrame = null;
  }
  speaking() {
    this.wire.warm?.();
    if (!this.listening) return;
    this.clearSpeechFrame();
    const capture = this.env.capture;
    const ctrl = (this.onset = new AbortController());
    capture.fence();
    void capture
      .frame(null, ctrl.signal)
      .then((frame) => {
        if (!ctrl.signal.aborted) this.speechFrame = frame;
      })
      .catch(() => {});
  }
  pause() {
    this.holdUntil = 0;
    this.run?.abort();
    this.wire.close();
    this.clearSpeechFrame();
    if (!this.listening) this.env.capture.stop();
  }
  // A lock or immediate correction can precede the executor's finally block.
  // Settle the dispatched prefix on the snapshot or the replacement turn.
  // The old executor must not credit the replacement turn a second time.
  captureInterrupted(task) {
    const batch = this.activeBatch;
    if (!batch || !task.taskMemory) return;
    const receipt = task.log.at(-1);
    if (receipt?.frame !== batch.receipt.frame) return;
    if (batch.callId) task.seen.add(batch.callId);
    receipt.interrupted = true;
    receipt.remaining = receipt.requested - receipt.completed;
    task.progress += receipt.completed;
    if (batch.steps) recordInputs(task.taskMemory, batch.steps, receipt);
  }
  // A settings round trip closes the transport and capture. Only retain
  // conversational state. Never transfer a frame or a proposed input batch.
  suspendedTask(includeConversation = false) {
    if (!this.pending && !(includeConversation && this.memory.context()))
      return;
    const task = {
      goal: this.goal,
      pending: !!this.pending,
      progress: this.progress,
      taskMemory: structuredClone(this.taskMemory),
      seen: new Set(this.seen),
      sequence: this.sequence,
      clarification: this.clarification,
      log: structuredClone(this.log),
      conversation: this.memory.context(),
      screen: this.screen,
    };
    this.captureInterrupted(task);
    return task;
  }
  restoreTask(task) {
    const { conversation, ...state } = task;
    Object.assign(this, state);
    this.memory.turns = conversation?.previousTurns ?? [];
    this.memory.summary = conversation?.olderExcerpts ?? [];
    this.wire.previous = null;
  }
  close() {
    this.listening = false;
    this.memory.clear();
    this.taskMemory = undefined;
    this.pause();
    this.activeBatch = undefined;
    this.run = null;
    this.log = [];
    this.goal = "";
    this.clarification = null;
    this.pending = false;
    this.seen.clear();
  }
  async ask(text) {
    const c = this.c,
      env = this.env,
      cap = env.capture;
    if (this.run) {
      this.pause();
      this.captureInterrupted(this);
      this.activeBatch = undefined;
    }
    const run = (this.run = new AbortController());
    const signal = run.signal;
    const tr = c.translate;
    const audit = env.audit?.();
    const voice = env.voiceMetrics;
    const onset = voice ? this.speechFrame : null;
    this.clearSpeechFrame();
    env.voiceMetrics = undefined;
    const cmd = text
      .trim()
      .toLowerCase()
      .replace(/[.。!！?？,，]+$/u, "");
    const windows = (env.platform ?? process.platform) === "win32";
    const assisted =
      windows &&
      require("../windows/grounding").assistedModel(c.model, env.beta);
    const nativeHints = assisted && !!env.controlHints;
    const visualHints = assisted && !nativeHints && !!env.analyzeView;
    const confirm = windows && /^(?:确认|确认执行|确定|confirm)$/u.test(cmd);
    const resume =
      interaction.resume(cmd) &&
      (!windows || !!this.pending || !this.memory.context());
    let local;
    if (/^(停|暂停|停一下|等一下|先别动|pause|wait|hold on)$/.test(cmd))
      local = tr("Paused · Resume or add instructions");
    else if (
      /^(取消|取消任务|停止|停止任务|stop|cancel|cancel task)$/.test(cmd)
    ) {
      this.pending = false;
      this.goal = "";
      this.clarification = null;
      this.log = [];
      this.taskMemory = undefined;
      if (windows) this.seen.clear();
      this.memory.clear();
      this.wire.previous = null;
      local = tr("Task cancelled");
    } else if (confirm)
      local = tr(
        this.pending
          ? "Paused · Resume or add instructions"
          : "No task is paused.",
      );
    else if (!this.pending && resume) local = tr("No task is paused.");
    else if (
      !windows &&
      this.pending &&
      /^(进度怎么样|进度如何|现在到哪了|你在做什么|what are you doing|status)$/.test(
        cmd,
      )
    ) {
      local = tr("Paused · Actions completed {count}", {
        count: this.progress,
      });
    }
    if (local) {
      this.run = null;
      env.voiceMetrics = env.submitted = env.clientWait = undefined;
      return c.done(local);
    }
    const wasPending = !!this.pending;
    // Windows uses one visual session. Wording never changes desktop access.
    const question =
      !windows &&
      ((!!c.askUser && interaction.readOnly(text)) ||
        (wasPending &&
          /^(为什么|现在是什么情况|你看到了什么|屏幕上有什么|进展如何|现在进度|还要多久|你刚才|what (did you|is on|do you see)|why |how (far|long) )/i.test(
            cmd,
          )));
    const priorGoal = this.goal;
    const priorClarification = this.clarification;
    if (!this.pending) {
      this.clarification = null;
      this.progress = 0;
      if (windows) {
        this.log = [];
        // Compatible gateways may reuse call IDs across independent tasks.
        this.seen = new Set();
      }
      this.taskMemory = windows ? newTaskMemory() : undefined;
    }
    const redirected = windows && wasPending && !resume;
    if (redirected)
      this.goal = recordUpdate(
        (this.taskMemory ??= newTaskMemory()),
        this.goal,
        text,
        this.sequence,
      );
    else if (!resume && !question)
      this.goal =
        this.pending && this.goal
          ? excerpt(this.goal + "\nUser update: " + text, 12000)
          : text;
    if (!question) this.pending = true;
    const started = env.submitted ?? performance.now();

    const clientWait = env.clientWait;
    env.submitted = env.clientWait = undefined;
    const settings = this.settings;
    const budget = new AbortController();
    const deadline = budget.signal;
    let remaining = settings.minutes * 60000;
    let activeSince = performance.now();
    let timer = setTimeout(() => budget.abort(), remaining);
    const combined = AbortSignal.any([signal, deadline]);
    const base = {
      model: c.model,
      ...(question ? { tool_choice: "none" } : {}),
      ...(c.askUser && !question && { allowQuestions: true }),
      store: false,
      max_output_tokens: 2048,
      parallel_tool_calls: false,
      instructions: question
        ? interaction.answerOnly + "\n" + c.preferences
        : pilotInstructions(assisted, nativeHints, visualHints) +
          (c.macShortcuts ? "\n" + c.macShortcuts : "") +
          (c.askUser ? interaction.instructions : "") +
          (c.askUser ? questions.instructions : "") +
          "\n" +
          c.preferences,
      service_tier: settings.tier,
      ...(/^gpt-[56]/.test(c.model)
        ? { reasoning: { effort: settings.effort }, text: { verbosity: "low" } }
        : {}),
    };
    const correctionLimit = env.correctionLimit ?? 1;
    let checkClicks = env.clickLoop?.();
    let output,
      region,
      guardedBatch,
      spent = 0,
      corrections = 0;
    let staleClicks = 0;
    let retriedConnection = false;
    let passiveBaseline;
    let screenProgress;
    let acted = false,
      pointerReplanned = false;
    // One fresh decision per request, shared by streamed moves and final batches.
    const replanPointer = (error, receipt) => {
      if (
        !windows ||
        !(error instanceof WindowsPointerStalled) ||
        receipt.completed ||
        pointerReplanned
      )
        return false;
      pointerReplanned = true;
      return true;
    };
    const finish = (answer) => {
      // Gateways can answer an interruption in text or with desktop done.
      // Both leave the task resumable until a new action or clarification.
      const aside =
        redirected && !acted && this.clarification === priorClarification;
      this.memory.add(
        resume || (redirected && !aside) ? this.goal : text,
        answer,
      );
      if (question || aside) {
        if (question) this.goal = priorGoal;
        // A text-only acknowledgement must not undo instructions like
        // "don't send". Answered side questions stay in task context.
        else if (interaction.readOnly(text))
          this.goal = answeredAside(this.taskMemory);
        this.pending = wasPending;
        this.wire.previous = null;
        return c.done(answer, { kind: "answer" });
      }
      this.pending = false;
      this.taskMemory = undefined;
      this.clarification = null;
      this.log.push({
        completedTask: this.goal.slice(-500),
        answer: answer.slice(-500),
      });
      this.log = this.log.slice(-12);
      this.wire.previous = null;
      c.done(answer, { kind: interaction.replyKind(answer, { acted }) });
    };
    try {
      if (windows && !voice && env.activateTarget) {
        await env.activateTarget();
        combined.throwIfAborted();
      }
      this.wire.warm?.();
      await env.prepare();
      combined.throwIfAborted();
      cap.select(this.screen);
      if (voice || redirected) cap.fence();
      const startup = performance.now() - started;
      for (let i = 0; ; i++) {
        if (spent >= settings.tokens)
          throw Error(tr("Task token budget reached."));
        combined.throwIfAborted();
        const begin = performance.now();
        if (!question) c.arm();
        c.status("Looking…", "Looking");
        const revision = env.displayRevision?.();
        if (revision !== this.captureRevision) {
          if (this.captureRevision !== undefined) {
            checkClicks = env.clickLoop?.();
            // Refresh bounds and the native stream, even for the same display ID.
            cap.stop();
            cap.select(this.screen);
            region = null;
          }
          this.captureRevision = revision;
        }
        const foreground = assisted ? env.foreground?.() : undefined;
        const windowState = foreground && env.windowState?.(foreground);
        let frame;
        try {
          frame = await cap.frame(
            region,
            combined,
            visualHints ? env.analyzeView : undefined,
          );
        } catch (error) {
          if (!combined.aborted && revision !== env.displayRevision?.())
            continue;
          throw error;
        }
        combined.throwIfAborted();
        if (revision !== env.displayRevision?.()) continue;
        // A streamed prefix and its suffix can use separate controls. Keep
        // both guarded until the full input batch has a fresh, valid frame.
        if (env.firstWindow) {
          if (!frame.images?.[0])
            throw Error("Could not capture the main display.");
          env.firstWindow.check();
          if (guardedBatch === env.firstWindow) env.firstWindow = null;
        }
        region = null;
        const times = {
          model: c.model,
          startup,
          clientWait,
          voice: i === 0 ? voice : undefined,
          effort: c.pilotRoute?.effort ?? settings.effort,
          tier: settings.tier,
          ...frame.metrics,
        };
        const description = { frame: ++this.sequence, ...frame.meta };
        if (passiveBaseline && env.sample && frame.images?.[0]) {
          try {
            const score = diffScore(
              passiveBaseline.sample,
              env.sample(frame.images[0]),
            );
            const noObviousChange = score < 1.5;
            const currentFrameTime = Number.isFinite(description.frameTime)
              ? description.frameTime
              : performance.now();
            const baselineFrameTime = Number.isFinite(passiveBaseline.frameTime)
              ? passiveBaseline.frameTime
              : passiveBaseline.sampledAt;
            const comparisonIntervalMs = Math.max(
              0,
              Math.round(currentFrameTime - baselineFrameTime),
            );
            const continuingNoChange =
              noObviousChange && screenProgress?.noObviousChange === true;
            screenProgress = {
              afterFrame: description.frame,
              lastPassiveActionDurationMs: passiveBaseline.actionDurationMs,
              comparisonIntervalMs,
              consecutiveNoObviousChange: noObviousChange
                ? (screenProgress?.consecutiveNoObviousChange ?? 0) + 1
                : 0,
              totalPassiveActionDurationMs: noObviousChange
                ? (continuingNoChange
                    ? screenProgress.totalPassiveActionDurationMs
                    : 0) + passiveBaseline.actionDurationMs
                : 0,
              totalLowDifferenceComparisonIntervalMs: noObviousChange
                ? (continuingNoChange
                    ? screenProgress.totalLowDifferenceComparisonIntervalMs
                    : 0) + comparisonIntervalMs
                : 0,
              meanPixelDifference: Math.round(score * 100) / 100,
              noObviousChange,
              measurement: "96x60 grayscale thumbnail comparison",
            };
          } catch {
            screenProgress = undefined;
          }
          passiveBaseline = undefined;
        }
        if (visualHints) {
          if (frame.analysis?.centers.length)
            description.visualCenters = frame.analysis.centers;
          if (description.crop)
            description.imageOrder = [
              "full view for coordinates",
              "detail only",
            ];
        }
        if (nativeHints) {
          const hints = await env.controlHints(
            cap.display,
            combined,
            foreground,
          );
          combined.throwIfAborted();
          if (revision !== env.displayRevision?.()) continue;
          if (
            hints.length &&
            (!foreground || env.windowState?.(foreground) === windowState)
          )
            description.controlCenters = hints;
        }
        const firstSpeechFrame = i === 0 && onset;
        const image = {
          role: "user",
          content: [
            ...(firstSpeechFrame
              ? [
                  {
                    type: "input_text",
                    text: JSON.stringify({
                      referenceOnly:
                        "Past screen near speech onset. Resolve references here, act only on the latest screen.",
                      speechStart: voice.start,
                      speechEnd: voice.end,
                      ...onset.meta,
                    }),
                  },
                  { type: "input_image", image_url: onset.images[0] },
                ]
              : []),
            { type: "input_text", text: JSON.stringify(description) },
            ...frame.images.map((image_url) => ({
              type: "input_image",
              image_url,
            })),
          ],
        };
        const checkpoint = (diagnostic = false) => [
          {
            role: "user",
            content: JSON.stringify({
              conversation: this.memory.context(),
              history: this.log.slice(-12),
              ...this.wire.observations?.context(this.taskMemory, diagnostic),
              ...taskContext(
                this.taskMemory,
                this.log,
                this.clarification?.answer,
              ),
              ...(windows && screenProgress && { screenProgress }),
              ...(windows &&
                this.progress > 0 && { completedSteps: this.progress }),
              clarification: this.clarification?.answer,
              request: question ? text : this.goal,
              pausedGoal: question ? this.goal : undefined,
              instruction: question
                ? "Only answer. Keep the task paused."
                : "Prior turns are context only. Apply the latest user correction to the current goal. Resume from actual progress. Never replay completed actions.",
            }),
          },
          image,
        ];
        if (i % 12 === 0) this.wire.previous = null;
        c.status("Thinking…", "Thinking");
        const stream = new CommandStream(
          this,
          combined,
          times,
          description.frame,
          revision,
        );
        let r, call, answer;
        // Keep the display trace separate from checkpoints, memory and stats.
        // A superseded turn must never update the replacement task's UI.
        const trace = (state, error) => {
          if (!audit && (!env.trace || this.run !== run)) return;
          const receipt = stream.receipt;
          const entry = {
            frame: description.frame,
            intent: redirected ? "redirect" : "task",
            model: c.model,
            elapsed: Math.round(performance.now() - begin),
            state,
            commands: call?.input ?? stream.prefix,
            discarded: call?.discarded,
            answer,
            completed: receipt.completed,
            requested: receipt.requested,
            partial: receipt.partialCharacters,
            ...(screenProgress && { screenProgress }),
            line: error?.line,
            win32Error:
              error instanceof WindowsInputError ? error.win32Error : undefined,
            detail: error?.hint || error?.message,
          };
          audit?.({
            ...entry,
            tokens: r?.usage?.total_tokens ?? 0,
            estimated: r?.usage?.estimated,
          });
          if (this.run === run) env.trace?.(entry);
        };
        try {
          audit?.({
            state: "request",
            frame: description.frame,
            model: c.model,
            detail: question ? text : this.goal,
            ...(env.beta && {
              diagnostics: {
                context: JSON.parse(checkpoint(true)[0].content),
                view: description,
                bounds: cap.display?.bounds,
                scale: cap.display?.scaleFactor,
                resume,
                redirected,
              },
            }),
          });
          r = await this.wire.send(
            base,
            output ? [output, image] : [],
            checkpoint,
            stream.signal,
            times,
            (message, values) => c.status(tr(message, values)),
            question ? undefined : stream,
          );
          combined.throwIfAborted();
          ({ call, answer } = decision(r));
          if (question && call) {
            trace("rejected");
            return finish(tr("Task still paused. No actions taken."));
          }
          await stream.finish(call);
          combined.throwIfAborted();
          if (!question && env.holdingForCommand?.()) {
            // Allow inference to finish while the user types. Submission,
            // dismissal, focus loss or the task deadline retires this plan.
            c.status("Send your instructions to continue", "Thinking");
            combined.throwIfAborted();
            await require("node:events").once(combined, "abort");
            combined.throwIfAborted();
          }
        } catch (error) {
          await stream.cancel();
          if (
            !combined.aborted &&
            (stream.error instanceof Reobserve ||
              replanPointer(stream.error, stream.receipt))
          ) {
            this.progress += stream.receipt.completed;
            stream.receipt.error =
              stream.error.recovery || stream.error.message;
            trace("replan", stream.error);
            this.wire.previous = null;
            output = undefined;
            cap.fence();
            continue;
          }
          if (
            windows &&
            env.recover &&
            !combined.aborted &&
            !stream.started &&
            !retriedConnection &&
            !env.holdingForCommand?.() &&
            (error.retryable ||
              ["ECONNRESET", "ETIMEDOUT", "UND_ERR_SOCKET"].includes(
                error.cause?.code,
              ))
          ) {
            retriedConnection = true;
            trace("retry", error);
            this.wire.previous = null;
            output = undefined;
            cap.fence();
            await require("node:timers/promises").setTimeout(500, null, {
              signal: combined,
            });
            continue;
          }
          if (
            !question &&
            !combined.aborted &&
            !stream.started &&
            error instanceof DesktopFormatError &&
            corrections < correctionLimit
          ) {
            trace("retry", error);
            corrections++;
            this.log.push({
              error:
                'No actions executed in this batch. Invalid desktop arguments. Reissue one desktop call with exactly one JSON field "commands" containing a non-empty string of command lines. No Markdown.',
            });
            this.log = this.log.slice(-12);
            this.wire.previous = null;
            output = undefined;
            cap.fence();
            continue;
          }
          trace(
            combined.aborted || stream.started ? "interrupted" : "failed",
            stream.error || error,
          );
          if (question && !combined.aborted)
            return finish(tr("Could not answer. Task still paused."));
          if (stream.started && combined.aborted && this.run === run)
            this.progress += stream.receipt.completed;
          if (stream.started && !combined.aborted) {
            if (stream.error instanceof WindowsInputError)
              stream.receipt.error = stream.error.message;
            this.pause();
            this.progress += stream.receipt.completed;
            return c.done(
              tr("Paused · Actions completed {count}", {
                count: stream.receipt.completed,
              }) +
                " · " +
                tr((stream.error || error).message),
            );
          }
          throw error;
        }
        times.tier = r.service_tier || settings.tier;
        times.tokens = r.usage?.total_tokens || 0;
        times.input = r.usage?.input_tokens || 0;
        times.output = r.usage?.output_tokens || 0;
        times.cached = r.usage?.input_tokens_details?.cached_tokens || 0;
        if (
          c.model === "gpt-6.1-sol" &&
          times.tier === "default" &&
          r.usage?.input_tokens != null &&
          r.usage?.output_tokens != null &&
          times.input <= 272000
        ) {
          times.cost =
            ((times.input - times.cached) * 2 +
              times.cached * 0.1 +
              times.output * 10) /
            1000000;
        }
        spent += times.tokens;
        const record = () => {
          times.total = performance.now() - begin;
          times.task = performance.now() - started;
          if (times.voice) {
            times.voice.toDecisionMs = performance.now() - voice.start;
            times.voice.afterSpeechMs =
              performance.now() - voice.end + voice.endpointMs;
            times.voice.onsetFrameMs =
              onset?.meta.frameTime == null
                ? undefined
                : onset.meta.frameTime - voice.start;
          }
          stats.push(times);
          if (stats.length > 200) stats.shift();
        };
        const waitForAnswer = async (value) => {
          if (!c.askUser) throw Error("Questions are unavailable.");
          // A gateway may end the turn with the same confirmation instead
          // of using the answer. Rebuild context once, without granting a
          // new approval or replaying an action. A changed choice is new.
          const previous = this.clarification;
          const prompt = JSON.stringify([value.question, value.options]);
          if (
            windows &&
            !question &&
            previous?.prompt === prompt &&
            previous.goal === this.goal &&
            previous.progress === this.progress &&
            (value.options.includes(previous.answer.userAnswer) ||
              /^(?:确认|确定|confirm)[。.!！]?$/iu.test(
                previous.answer.userAnswer,
              ))
          ) {
            if (previous.retried) {
              this.pause();
              c.done(
                tr(
                  "Paused · The model repeated an answered question. Add details or resume.",
                ),
              );
              return false;
            }
            previous.retried = true;
            this.wire.previous = null;
            output = undefined;
            cap.fence();
            record();
            return true;
          }
          clearTimeout(timer);
          remaining -= performance.now() - activeSince;
          env.disarm?.();
          const reply = await c.askUser(value, combined);
          combined.throwIfAborted();
          const choice = { question: value.question, userAnswer: reply };
          const answer = this.taskMemory
            ? recordChoice(this.taskMemory, choice, description.frame)
            : choice;
          checkClicks = env.clickLoop?.();
          if (windows && !question)
            this.clarification = {
              answer,
              prompt,
              progress: this.progress,
              goal: this.goal,
            };
          this.log.push(answer);
          this.log = this.log.slice(-12);
          acted = false;
          await env.prepare();
          combined.throwIfAborted();
          activeSince = performance.now();
          timer = setTimeout(() => budget.abort(), Math.max(1, remaining));
          output = call
            ? {
                type:
                  call.type === "function_call"
                    ? "function_call_output"
                    : "custom_tool_call_output",
                call_id: call.call_id,
                output: JSON.stringify({
                  answer: reply,
                  instruction:
                    "Inspect the current screen and continue the original task from completed actions.",
                }),
              }
            : undefined;
          if (!call) this.wire.previous = null;
          cap.fence();
          record();
          return true;
        };
        if (!call) {
          const followup = c.askUser && questions.fromReply(answer);
          if (followup) {
            if (!(await waitForAnswer(followup))) return;
            continue;
          }
          trace("answer");
          record();
          return finish(answer);
        }
        if (this.seen.has(call.call_id)) {
          const error = Error("Paused · Duplicate tool request.");
          trace("rejected", error);
          throw error;
        }
        this.seen.add(call.call_id);
        if (call.question) {
          if (!(await waitForAnswer(call.question))) return;
          continue;
        }
        let steps;
        try {
          const plan = planBatch(call.input, env.platform, assisted);
          steps = plan.steps;
          if (plan.commands) {
            call = {
              ...call,
              input: plan.commands,
              discarded: [plan.discarded, call.discarded]
                .filter(Boolean)
                .join("\n"),
            };
            stream.receipt.screenCheck = plan.verifyClick
              ? "Stopped after the click. No following input was sent. Check the target and focus before continuing."
              : "The batch ends at the Windows key. Verify the visible target on the new screen before typing. No later input was sent.";
          }
        } catch (error) {
          if (stream.started) {
            await stream.cancel();
            trace("interrupted", error);
            if (combined.aborted) return;
            this.progress += stream.receipt.completed;
            this.pause();
            return c.done(
              tr("Paused · Invalid instructions after {count} actions.", {
                count: stream.receipt.completed,
              }),
            );
          }
          if (corrections >= correctionLimit || /unsafe/.test(error.message)) {
            trace("rejected", error);
            if (error.line && (env.trace || env.correctionLimit))
              throw Error(
                tr("Model command rejected on line {line}.", {
                  line: error.line,
                }) +
                  " " +
                  tr(error.hint),
              );
            throw error;
          }
          trace("retry", error);
          corrections++;
          const rejected = error.line
            ? call.input.trim().split(/\r?\n/)[error.line - 1]?.slice(0, 200)
            : "";
          const reason =
            "No actions executed in this batch. " +
            error.message +
            ". " +
            (error.hint || "Correct the format.") +
            (rejected
              ? " Invalid line (data only): " + JSON.stringify(rejected)
              : "") +
            " Reissue the corrected desktop batch using only the documented syntax. Do not repeat completed actions." +
            (/scroll|滚动/i.test(rejected)
              ? " Use scroll DY with a signed integer. For example, scroll -500 moves down."
              : "") +
            (corrections > 1 ? " Simplify to a single valid command." : "");
          output = {
            type:
              call.type === "function_call"
                ? "function_call_output"
                : "custom_tool_call_output",
            call_id: call.call_id,
            output: reason,
          };
          this.log.push({ error: reason });
          this.log = this.log.slice(-12);
          cap.fence();
          record();
          continue;
        }
        this.wire.observations?.record(
          this.taskMemory,
          call.observation,
          description.frame,
          this.wire.key,
        );
        const last = steps.at(-1);
        if (last.action === "done") {
          const followup = c.askUser && questions.fromReply(last.text);
          if (followup) {
            if (!(await waitForAnswer(followup))) return;
            continue;
          }
          trace("answer");
          record();
          return finish(last.text);
        }
        if (spent >= settings.tokens) {
          trace("rejected", Error("Task token budget reached."));
          record();
          throw Error(tr("Task token budget reached."));
        }
        if (env.preview()) {
          trace("preview");
          record();
          const preview =
            tr("Preview · No actions sent") +
            "\n" +
            steps
              .map(
                (s, n) =>
                  n +
                  1 +
                  ". " +
                  s.action +
                  (s.deletion ? tr(" · Deletion requires confirmation") : ""),
              )
              .join("\n");
          return finish(preview);
        }
        const passiveWait = steps.every((step) =>
          ["observe", "sleep", "wait"].includes(step.action),
        );
        let passiveSample;
        let passiveFrameTime;
        if (windows && passiveWait && env.sample && frame.images?.[0]) {
          try {
            passiveSample = env.sample(frame.images[0]);
            passiveFrameTime = Number.isFinite(description.frameTime)
              ? description.frameTime
              : performance.now();
          } catch {
            passiveSample = undefined;
            passiveFrameTime = undefined;
          }
        }
        if (stream.started) checkClicks = env.clickLoop?.();
        const loop = !stream.started && checkClicks?.(steps, frame.images[0]);
        if (loop?.region || loop?.pause) {
          const reason =
            "Repeated click on a similar screen. This batch was skipped. Check the full view and detail crop before choosing a different visible target. Use full-view coordinates. Report uncertainty if the target cannot be identified.";
          trace(loop.pause ? "interrupted" : "replan", Error(reason));
          record();
          if (loop.pause) {
            this.pause();
            return c.done(
              tr("Paused · Repeated clicks without visible progress"),
            );
          }
          this.log.push({
            frame: description.frame,
            completed: 0,
            error: reason,
          });
          this.log = this.log.slice(-12);
          this.wire.previous = null;
          output = undefined;
          region = loop.region;
          cap.fence();
          continue;
        }
        const inputWatch = env.disarm();
        const receipt = Object.assign(stream.receipt, {
          requested: steps.length,
          commands: call.input.slice(0, 1400),
        });
        if (!stream.started) this.log.push(receipt);
        this.log = this.log.slice(-12);
        if (windows) this.activeBatch = { receipt, steps };
        c.status(
          tr("Executing actions · {count}", { count: steps.length }),
          "Executing",
        );
        const actionStart = performance.now();
        trace("running");
        // Stop can close the client before the executor's promise settles.
        const interrupted = () => trace("interrupted");
        if (env.trace || audit)
          signal.addEventListener("abort", interrupted, { once: true });
        try {
          const controls = this.controls(cap.display, inputWatch, revision);
          if (assisted && foreground) {
            controls.verifyClick = () => {
              if (
                env.foreground() !== foreground ||
                env.windowState?.(foreground) !== windowState
              )
                throw new Reobserve("Foreground window changed");
            };
            if (visualHints && frame.analysis) {
              controls.recheckCenter = async ({ x, y }) => {
                controls.verifyClick();
                const fresh = await cap.snapshot(false, combined);
                combined.throwIfAborted();
                controls.verifyClick();
                if (
                  require("../windows/visual-centers").changedAt(
                    frame.analysis,
                    env.analyzeView(fresh),
                    x,
                    y,
                  )
                )
                  throw new Reobserve("Visual target changed");
              };
            } else if (env.beta && description.controlCenters) {
              // Revalidate only a center the model actually used. Never snap
              // a screenshot-based prediction to an unrelated nearby control.
              controls.recheckCenter = async ({ x, y }) => {
                const match = description.controlCenters.find(
                  ([, cx, cy]) => x === cx && y === cy,
                );
                if (!match) return;
                controls.verifyClick();
                const current = await env.controlHints(
                  cap.display,
                  combined,
                  foreground,
                );
                combined.throwIfAborted();
                controls.verifyClick();
                if (
                  !current.some(
                    ([role, cx, cy]) =>
                      role === match[0] && cx === x && cy === y,
                  )
                )
                  throw new Reobserve("Control center changed");
              };
            }
          }
          await (env.execute || execute)(
            steps.slice(receipt.completed),
            controls,
            combined,
            receipt,
          );
          combined.throwIfAborted();
          loop?.commit?.();
          if (last.action === "display") {
            cap.select(last.index);
            this.screen = last.index;
          }
          if (last.action === "inspect") region = last;
          cap.fence();
          if (env.firstWindow && steps.some(sendsInput))
            guardedBatch = env.firstWindow;
          corrections = 0;
          staleClicks = 0;
          acted = true;
          trace("executed");
        } catch (error) {
          if (
            !combined.aborted &&
            (error instanceof Reobserve ||
              (!steps.some((step) => step.deletion) &&
                replanPointer(error, receipt)))
          ) {
            // Preserve partial receipts. Never run the remainder on the new screen.
            receipt.error = error.recovery || error.message;
            if (error instanceof Reobserve && ++staleClicks > 2) {
              trace("interrupted", error);
              throw Error(
                tr("The target keeps changing. Resume when it is stable."),
              );
            }
            trace("replan", error);
            cap.fence();
            this.wire.previous = null;
            output = undefined;
            continue;
          }
          if (error instanceof WindowsInputError)
            receipt.error =
              error.message +
              " Check the current screen on resume. Do not replay the interrupted batch.";
          // Only a verified pre-click miss can be replanned. Never replay
          // a partial batch, reviewed deletion or streamed input.
          const missedClick =
            error instanceof PointerAlignmentError &&
            ["click", "right", "double"].includes(
              steps[receipt.completed]?.action,
            );
          if (missedClick) {
            receipt.error =
              "Pointer alignment failed before the click. No click or subsequent steps were sent. Inspect the new screen and replan from completed actions.";
          }
          if (
            !missedClick ||
            combined.aborted ||
            receipt.completed ||
            stream.started ||
            steps.some((s) => s.deletion) ||
            corrections >= correctionLimit
          ) {
            if (!signal.aborted) trace("interrupted", error);
            throw error;
          }
          corrections++;
          cap.fence();
          trace("replan", error);
        } finally {
          if (env.trace || audit)
            signal.removeEventListener("abort", interrupted);
          if (this.run === run) {
            this.activeBatch = undefined;
            this.progress += receipt.completed;
          }
          times.actions = receipt.completed;
          times.execution =
            performance.now() - actionStart + (times.streamingMs || 0);
          receipt.remaining = steps.length - receipt.completed;
          if (combined.aborted || receipt.remaining) receipt.interrupted = true;
          if (this.run === run && this.taskMemory)
            recordInputs(this.taskMemory, steps, receipt);
          if (windows) {
            if (
              passiveSample &&
              passiveWait &&
              receipt.completed === steps.length &&
              !receipt.interrupted
            ) {
              passiveBaseline = {
                sample: passiveSample,
                frameTime: passiveFrameTime,
                sampledAt: passiveFrameTime,
                actionDurationMs: (receipt.durations ?? []).reduce(
                  (total, duration) => total + duration,
                  0,
                ),
              };
            } else {
              passiveBaseline = undefined;
              screenProgress = undefined;
            }
          }
          record();
        }
        const { commands, ...result } = receipt;
        output = {
          type:
            call.type === "function_call"
              ? "function_call_output"
              : "custom_tool_call_output",
          call_id: call.call_id,
          output: JSON.stringify(result),
        };
      }
    } catch (e) {
      if (!signal.aborted) {
        const message = deadline.aborted
          ? tr("Task time limit reached.")
          : e.message;
        if (!deadline.aborted && e instanceof PointerAlignmentError) {
          this.pause();
          c.done(tr("Paused · Could not verify the pointer position."));
        } else if (
          (!deadline.aborted &&
            (e instanceof Takeover || e instanceof WindowsInputError)) ||
          /took control|Deletion cancelled/.test(message)
        ) {
          this.pause();
          if (message === "Deletion cancelled") {
            this.pending = false;
            this.taskMemory = undefined;
            this.clarification = null;
            this.goal = "";
            this.log = [];
          }
          c.done(c.translate(message));
        } else if (windows && this.pending && env.recover) {
          // Close the broken transport, keeping only the current session.
          // A resume starts with a new image and the last known receipt.
          this.pause();
          this.wire.previous = null;
          env.recover(message);
        } else c.fail(message);
      }
    } finally {
      clearTimeout(timer);
      if (this.run === run) {
        this.run = null;
        if (!this.listening) cap.stop();
      }
    }
  }
}
module.exports = { Pilot, summary, options, decision, clearStats };
