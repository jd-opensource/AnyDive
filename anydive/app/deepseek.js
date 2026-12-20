const questions = require("./questions");
const interaction = require("./interaction");
const ChatCompletions = require("./chat-completions");
const { maxSteps, validate } = require("./commands");
const { normalize } = require("./applications");
const { readMessage } = require("./chat-stream");
const model = "deepseek-flash";
const endpoint = "https://api.deepseek.com/chat/completions";

class DeepSeekVision extends ChatCompletions {
  static label = "DeepSeek";
  static visualDesktop = require("./vision-desktop");
  static endpoint = endpoint;
  static stream = true;
  options() {
    return { thinking: { type: "disabled" } };
  }
}

const fields = {
  open: ["text", "document"],
  open_url: ["text"],
  create_text: ["text"],
  press: ["text"],
  type: ["text"],
  click: ["text"],
  scroll: ["dy"],
  wait: [],
};
const instructions = `Translate natural language into a JSON desktop action plan for a local executor on ${process.platform}. Your output is a proposed plan. The executor handles local permissions and review after planning.
For action requests always plan all feasible requested steps. Application launch and file operations are native APIs independent of screen state. Paths are automatically generated. Never guess recipients, controls or input focus, or run scripts. For informational answers only, return {"answer":"..."} in the user's language.
For actions return {"targets":[],"steps":[]}. First enumerate ALL explicitly requested application launch targets in order as strings in targets, preserving the user's spelling and language. Include repeated launches. Websites are not applications: use open_url and do not put websites or an assumed browser in targets. If no applications are requested use [].
Then plan the ENTIRE task in one ordered batch of 1 to ${maxSteps} steps. Emit one open step per launch target. Do not omit later steps. Use only these shapes:
{"action":"open","text":"exact application display name","document":false} opens an application. Set document to true to pass the latest new file from this batch. Never use paths or URLs for applications.
{"action":"open_url","text":"https://example.com/"} asks the OS default browser to open a website. Use this for website requests without guessing an installed browser name or typing into an unknown field. Do not report the page as loaded: this action only confirms that the browser was asked to open it. If the intended website address is uncertain, ask the user. If the user explicitly requests a different browser, respect that choice instead of silently using the default.
{"action":"create_text","text":"literal full file contents"} creates a new plain text file.
{"action":"click","text":"exact visible control label given by user"}
{"action":"type","text":"literal text"}
{"action":"press","text":"primary+space"} sends one key with optional primary, meta, ctrl, alt, shift modifiers joined by +. Use enter, escape, space, tab or left/right/up/down for special keys.
{"action":"scroll","dy":integer from -3000 to 3000}
{"action":"wait"}`;

class PlanError extends Error {}
function decode(message) {
  let args;
  try {
    args = JSON.parse(message?.content);
  } catch {
    throw new PlanError("Expected a JSON object.");
  }
  if (
    args?.question &&
    Object.keys(args).every((k) => ["question", "options"].includes(k))
  )
    return { question: questions.validate(args) };
  if (
    typeof args?.answer === "string" &&
    args.answer.trim() &&
    Object.keys(args).length === 1
  )
    return { answer: args.answer };
  if (
    !Array.isArray(args?.steps) ||
    !Array.isArray(args.targets) ||
    Object.keys(args).length !== 2 ||
    !args.steps.length ||
    args.steps.length > maxSteps
  )
    throw new PlanError("Expected targets and one complete batch of steps.");
  for (const s of args.steps) {
    if (
      typeof s?.action !== "string" ||
      !Object.hasOwn(fields, s.action) ||
      Object.keys(s).some(
        (k) => k !== "action" && !fields[s.action].includes(k),
      ) ||
      (s.action === "click" &&
        (typeof s.text !== "string" || !s.text.trim() || s.text.length > 96))
    )
      throw new PlanError("Use only the exact fields shown for each action.");
  }
  const launches = args.steps.filter((s) => s.action === "open");
  if (
    launches.length !== args.targets.length ||
    launches.some(
      (s, i) =>
        !normalize(s.text) || normalize(s.text) !== normalize(args.targets[i]),
    )
  )
    throw new PlanError(
      "The open steps must cover every launch target in order.",
    );
  try {
    return { steps: validate(args.steps) };
  } catch (error) {
    if (["Invalid text", "Unsupported shortcut"].includes(error.message))
      throw new PlanError(
        error.message +
          ". Use a non-empty text string and one supported chord per press.",
      );
    throw error;
  }
}
async function query(
  key,
  text,
  signal,
  request = fetch,
  canAsk = false,
  readOnly = false,
) {
  if (!key) throw Error("DeepSeek API key required.");
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(45000)]);
  const metrics = {
    headers: 0,
    body: 0,
    validation: 0,
    review: 0,
    requests: 0,
  };
  let correction = "";
  for (;;) {
    timeout.throwIfAborted();
    const start = performance.now();
    metrics.requests++;
    const response = await request(endpoint, {
      method: "POST",
      signal: timeout,
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + key,
      },
      body: JSON.stringify({
        model,
        thinking: { type: "disabled" },
        stream: true,
        max_tokens: 2048,
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content:
              (readOnly
                ? 'Answer in JSON {"answer":"..."}. ' + interaction.answerOnly
                : instructions + (canAsk ? interaction.instructions : "")) +
              (canAsk
                ? '\nFor a missing choice, return {"question":"...","options":[]} instead of an answer or steps. The app waits for the user before continuing. Options may contain up to four short strings. Never include steps with a question. A spoken answer can contain corrections: "A, no, B" means B. If the final choice is unclear, ask again. Follow the latest correction while retaining the original task, unless the user explicitly starts a different task. Local execution status describes earlier actions: never replay completed steps; if an interrupted step has an uncertain effect, ask before repeating it.'
                : '\nFor a required clarification, return {"answer":"..."}.') +
              correction,
          },
          ...(Array.isArray(text) ? text : [{ role: "user", content: text }]),
        ],
      }),
    });
    const headers = performance.now();
    metrics.headers += headers - start;
    if (!response.ok) throw Error("DeepSeek HTTP " + response.status);
    const message = await readMessage(response, timeout, undefined, "DeepSeek");
    timeout.throwIfAborted();
    const complete = performance.now();
    metrics.body += complete - headers;
    try {
      const plan = decode(message);
      if (readOnly && plan.steps)
        throw new PlanError(
          'This turn is read-only. Return {"answer":"..."} or a clarification; no actions.',
        );
      return { ...plan, metrics };
    } catch (error) {
      if (correction || !(error instanceof PlanError)) throw error;
      correction = "\nPrevious plan rejected. " + error.message;
    } finally {
      metrics.validation += performance.now() - complete;
    }
  }
}

class DeepSeek {
  constructor(key, callbacks, request = fetch) {
    this.request = request;
    this.key = key;
    Object.assign(this, callbacks);
  }
  async ask(text) {
    this.turn?.abort();
    const { signal } = (this.turn = new AbortController());
    const readOnly = !!this.askUser && interaction.readOnly(text);
    const continuing = interaction.resume(text);
    const previous =
      continuing && this.pausedTask
        ? this.pausedTask
        : this.correction ||
          (readOnly || this.dialogue?.readOnly ? this.dialogue : null);
    if (readOnly && previous && !previous.readOnly && !previous.completed)
      this.pausedTask = previous;
    else if (!readOnly) this.pausedTask = null;
    this.correction = null;
    // A native action already dispatched may finish after interruption. Wait
    // for its progress record before planning the user's amendment.
    if (this.execution) await this.execution.catch(() => {});
    signal.throwIfAborted();
    const afterAnswer = !!previous?.readOnly;
    const dialogue =
      readOnly && previous
        ? { ...previous, messages: [...previous.messages] }
        : previous || { messages: [], questions: 0 };
    dialogue.readOnly = readOnly;
    dialogue.completed = false;
    this.dialogue = dialogue;
    if (!readOnly && !continuing && afterAnswer)
      dialogue.messages.push({
        role: "system",
        content:
          "The user is now giving a new action request after the informational answer. Keep the answer as context. Follow only the latest request; do not automatically resume earlier unfinished actions.",
      });
    dialogue.messages.push({ role: "user", content: text });
    this.running = true;
    try {
      if (!readOnly) this.arm();
      this.status(this.translate?.("Thinking…") ?? "Thinking…");
      let plan;
      for (;;) {
        plan = await query(
          this.key,
          dialogue.messages,
          signal,
          this.request,
          !!this.askUser,
          readOnly,
        );
        if (signal.aborted) return;
        plan.question ||= this.askUser && questions.fromReply(plan.answer);
        if (!plan.question) break;
        if (!this.askUser) throw Error("Questions are unavailable.");
        if (++dialogue.questions > 8)
          throw Error(
            "Too many clarification rounds. Please restate the task.",
          );
        const reply = await this.askUser(plan.question, signal);
        if (signal.aborted) return;
        dialogue.messages.push(
          { role: "assistant", content: JSON.stringify(plan.question) },
          { role: "user", content: reply },
        );
        dialogue.answeredAt = Date.now();
      }
      const { answer, steps, metrics } = plan;
      if (answer) {
        dialogue.completed = true;
        dialogue.messages.push({
          role: "assistant",
          content: JSON.stringify({ answer }),
        });
        return this.done(answer, {
          kind: interaction.replyKind(answer, {
            readOnly,
            acted: false,
          }),
        });
      }
      const start = performance.now();
      dialogue.messages.push({
        role: "assistant",
        content: JSON.stringify({
          targets: steps.filter((s) => s.action === "open").map((s) => s.text),
          steps,
        }),
      });
      let feedback,
        completed = false;
      const execution = (this.execution = Promise.resolve().then(() =>
        this.act(steps, false, metrics),
      ));
      try {
        feedback = await execution;
        completed = true;
      } finally {
        if (this.execution === execution) this.execution = null;
        dialogue.messages.push({
          role: "system",
          content:
            "Local execution status: " +
            JSON.stringify({
              completed:
                metrics.execution?.completed ?? (completed ? steps.length : 0),
              uncertainStep:
                completed ||
                metrics.execution?.completed > metrics.execution?.current
                  ? null
                  : (metrics.execution?.current ?? "unknown"),
              charactersEnteredInCurrentStep: metrics.execution?.partial ?? 0,
              feedback: feedback || "",
              interrupted: signal.aborted,
            }),
        });
      }
      if (signal.aborted) return;
      dialogue.completed = true;
      const tr = this.translate ?? ((s) => s);
      const local =
        performance.now() - start - metrics.review + metrics.validation;
      const times = [
        ["Response headers", metrics.headers],
        ["Response body", metrics.body],
        ["Local", local],
      ];
      if (metrics.review) times.push(["Review", metrics.review]);
      this.done(
        [
          feedback || tr("Done"),
          times
            .map(([k, v]) => tr(k) + " " + Math.round(v) + " ms")
            .join(" · "),
        ].join("\n"),
      );
    } finally {
      if (this.turn?.signal === signal) this.running = false;
    }
  }
  speechStarted() {
    if (
      !this.dialogue ||
      (!this.running && Date.now() - (this.dialogue.answeredAt || 0) > 30000)
    )
      return false;
    this.correction = this.dialogue;
    return true;
  }
  interrupt() {
    this.turn?.abort();
    this.cancel();
  }
  close() {
    this.turn?.abort();
    this.key = null;
    this.dialogue = this.correction = null;
    this.pausedTask = null;
  }
  fail(message) {
    if (!this.turn?.signal.aborted) this.error(message);
  }
}
module.exports = { DeepSeek, DeepSeekVision, query, model };
