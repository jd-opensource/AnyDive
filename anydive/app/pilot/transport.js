const WebSocket = require("ws");
const questions = require("../questions");
const { tool, desktopFunction } = require("./dsl");
const { openAIBase } = require("../gateway-url");
const url = openAIBase + "/responses";
const auth = (key) => ({ Authorization: "Bearer " + key });
const err = (code) =>
  new Error(
    {
      401: "Check your OpenAI API key.",
      429: "OpenAI rate limit reached. Try again shortly.",
    }[code] || "OpenAI request failed (" + code + ").",
  );
function rejected(code, param) {
  return Object.assign(err(code), { code, param: String(param || "") });
}
class Transport {
  constructor(key, { Socket = WebSocket, request = fetch } = {}) {
    if (typeof key !== "string" || !key.trim())
      throw Error("No OpenAI API key loaded. Connection not started.");
    this.key = key;
    this.Socket = Socket;
    this.request = request;
    this.grammar = process.env.ANYDIVE_DSL_GRAMMAR === "lark";
    this.wrapped = false;
  }
  close() {
    const ws = this.ws;
    this.ws = null;
    this.opening = null;
    this.previous = null;
    if (ws && ws.readyState < 2) ws.terminate();
  }
  warm() {
    if (this.http || this.opening || this.ws?.readyState === 1) return;
    void this.connect(AbortSignal.timeout(5500)).catch(() => {});
  }
  async connect(signal) {
    signal.throwIfAborted();
    if (this.ws?.readyState === 1) return;
    if (this.opening) return this.opening;
    this.close();
    const opening = (this.opening = this.open(signal));
    try {
      await opening;
    } finally {
      if (this.opening === opening) this.opening = null;
    }
  }
  async open(signal) {
    const ws = (this.ws = new this.Socket(url.replace("https:", "wss:"), {
      headers: auth(this.key),
      handshakeTimeout: 5000,
      perMessageDeflate: false,
      followRedirects: false,
      maxPayload: 8 * 1024 * 1024,
    }));
    ws.on("error", () => {});
    await new Promise((resolve, reject) => {
      const failed = () => finish(false),
        opened = () => finish(true);
      function finish(ok) {
        signal.removeEventListener("abort", failed);
        ws.off("open", opened);
        ws.off("error", failed);
        ws.off("close", failed);
        ok ? resolve() : reject(Error("OpenAI socket unavailable"));
      }
      ws.once("open", opened);
      ws.once("error", failed);
      ws.once("close", failed);
      signal.addEventListener("abort", failed, { once: true });
    });
  }
  exchange(body, signal, times, status, stream) {
    const ws = this.ws;
    return new Promise((resolve, reject) => {
      const start = performance.now();
      const end = (error, result) => {
        ws.off("message", message);
        ws.off("error", lost);
        ws.off("close", lost);
        signal.removeEventListener("abort", cancel);
        if (error) reject(error);
        else resolve(result);
      };
      const lost = () => end(Error("OpenAI connection interrupted"));
      const cancel = () => end(signal.reason);
      let id,
        item,
        first = false,
        partial = "";
      function message(data) {
        let e;
        try {
          e = JSON.parse(data.toString());
        } catch {
          return lost();
        }
        if (e.type === "response.created") id = e.response?.id;
        if (e.type === "error" || e.type === "response.failed") {
          const reason = e.error || e.response?.error || e;
          return end(rejected(reason.code || "response_failed", reason.param));
        }
        if (e.type === "response.incomplete")
          return end(
            rejected("incomplete", e.response?.incomplete_details?.reason),
          );
        if (e.type === "response.cancelled") return end(rejected("cancelled"));
        if (e.type?.endsWith(".delta") && !first) {
          times.first = performance.now() - start;
          first = true;
        }
        if (
          e.type === "response.output_item.added" &&
          e.item?.type === "custom_tool_call" &&
          e.item.name === "desktop"
        ) {
          if (item) return lost();
          item = e.item;
        }
        if (e.type === "response.custom_tool_call_input.delta") {
          if (typeof e.delta !== "string" || (item && item.id !== e.item_id))
            return lost();
          partial += e.delta;
          if (partial.length > 16000) return end(err("tool size"));
          const lines = partial.split("\n").length;
          if (lines > 1 && e.delta.includes("\n"))
            status("Generating actions · {count}", { count: lines - 1 });
          if (id && item?.id && item.call_id && e.delta.includes("\n")) {
            try {
              stream?.feed(item.call_id, partial);
              if (stream?.started)
                times.firstAction ??= performance.now() - start;
            } catch (error) {
              return end(error);
            }
          }
        }
        if (
          e.type === "response.custom_tool_call_input.done" ||
          e.type === "response.function_call_arguments.done"
        )
          times.actionReady = performance.now() - start;
        if (e.type === "response.completed") {
          if (!id || id !== e.response?.id) return lost();
          end(null, e.response);
        }
      }
      signal.addEventListener("abort", cancel, { once: true });
      ws.on("message", message);
      ws.on("error", lost);
      ws.on("close", lost);
      try {
        const payload = JSON.stringify({ type: "response.create", ...body });
        times.bytes = Buffer.byteLength(payload);
        ws.send(payload, (error) => {
          times.write = performance.now() - start;
          if (error) lost();
        });
      } catch {
        lost();
      }
    });
  }
  async send(base, input, checkpoint, signal, times, status, stream) {
    const start = performance.now();
    const timeout = AbortSignal.any([signal, AbortSignal.timeout(90000)]);
    for (let i = 0; i < 4; i++) {
      timeout.throwIfAborted();
      const options = {
        ...base,
        tools: [
          this.wrapped
            ? { type: "function", ...desktopFunction }
            : this.grammar
              ? tool
              : { ...tool, format: { type: "text" } },
          ...(base.allowQuestions
            ? [{ type: "function", ...questions.tool, strict: true }]
            : []),
        ],
      };
      delete options.allowQuestions;
      if (base.tool_choice === "none") {
        delete options.tools;
        delete options.parallel_tool_calls;
      }
      try {
        let result;
        if (!this.http) {
          await this.connect(timeout);
          timeout.throwIfAborted();
          times.connect = performance.now() - start;
          times.transport = "WS";
          const batch = this.previous
            ? { previous_response_id: this.previous, input }
            : { input: checkpoint() };
          result = await this.exchange(
            { ...options, ...batch },
            timeout,
            times,
            status,
            stream,
          );
          this.previous = result.id;
        } else {
          times.transport = "HTTPS";
          const body = JSON.stringify({ ...options, input: checkpoint() });
          times.bytes = Buffer.byteLength(body);
          const r = await this.request(url, {
            method: "POST",
            redirect: "error",
            headers: { ...auth(this.key), "Content-Type": "application/json" },
            body,
            signal: timeout,
          });
          times.headers = performance.now() - start;
          const json = await r.json();
          if (!r.ok) throw rejected(r.status, json?.error?.param);
          result = json;
          this.http = false;
        }
        if (result?.status === "incomplete")
          throw rejected("incomplete", result.incomplete_details?.reason);
        times.response = performance.now() - start;
        return result;
      } catch (e) {
        signal.throwIfAborted();
        this.close();
        if (stream?.started) throw e;
        timeout.throwIfAborted();
        if (
          !this.wrapped &&
          (e.code === "incomplete" || /tools.*type/.test(e.param)) &&
          e.param !== "content_filter"
        ) {
          this.wrapped = true;
          this.grammar = false;
          continue;
        }
        if (
          this.grammar &&
          (/tools.*format|grammar/.test(e.param) ||
            e.code === "invalid_grammar")
        ) {
          this.grammar = false;
          continue;
        }
        if (
          e.code === "previous_response_not_found" ||
          e.param === "previous_response_id"
        )
          continue;
        if (
          this.http ||
          (e.code &&
            !["ECONNRESET", "ETIMEDOUT", "ENOTFOUND", "ECONNREFUSED"].includes(
              e.code,
            ))
        )
          throw e;
        this.http = true;
      }
    }
    throw Error("OpenAI connection unavailable.");
  }
}
module.exports = { Transport };
