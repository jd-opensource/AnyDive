const routes = require("./routes");
const { gatewayVoices, customVoiceRoute } = require("../speech-models");
const { openAIBase } = require("../gateway-url");
const fs = require("node:fs");
const { randomUUID } = require("node:crypto");

function vision(r) {
  return {
    role: "vision",
    host: r.host,
    base: r.base,
    model: r.model,
    effort: r.effort,
  };
}
function voice(host, line, custom, model) {
  if (host === "compatible")
    return {
      role: "voice",
      host,
      ...customVoiceRoute(custom.base, custom.model),
    };
  if (host === "gateway")
    return { role: "voice", host, base: routes.gatewayLine(line), model };
  if (host === "official")
    return { role: "voice", host, base: openAIBase, model };
  return null;
}
function currentVoice(c) {
  if (!c.deepseekRealtime || c.appleSpeech) return null;
  const host = c.customPilotVoice
    ? "compatible"
    : gatewayVoices.includes(c.deepseekSpeechModel)
      ? "gateway"
      : "official";
  return voice(
    host,
    c.gatewayLine || "cdn",
    c.customPilotVoice,
    c.deepseekSpeechModel,
  );
}
const id = (t) => (t ? JSON.stringify([t.role, t.host, t.base]) : "");
function list(c) {
  return Array.isArray(c.pilotAccounts) ? c.pilotAccounts : [];
}
function metadata(c) {
  return list(c).map(
    ({ role, host, base, model, effort, encrypted, remember }) => ({
      role,
      host,
      base,
      model,
      effort,
      saved: !!encrypted,
      remember: remember !== false,
    }),
  );
}
function get(c, target, storage) {
  if (!target) return "";
  const entry = list(c).find((r) => id(r) === id(target));
  if (!entry?.encrypted) return "";
  try {
    const data = JSON.parse(
      storage.decryptString(Buffer.from(entry.encrypted, "base64")),
    );
    if (data.scope === id(target) && typeof data.key === "string" && data.key)
      return data.key;
  } catch {}
  throw Error(
    "Cannot unlock this saved key. Unlock Keychain or replace the key in Settings.",
  );
}
// Change only the selected account. Reuse an existing ciphertext if possible.
function put(c, target, key, remember, storage) {
  if (!target || target.host === "ollama") return;
  const entries = list(c),
    scope = id(target),
    old = entries.find((r) => id(r) === scope);
  const record = { ...target, remember: remember ?? old?.remember ?? true };
  if (record.remember && key) {
    if (typeof key !== "string" || key.length > 4096 || /[\r\n\0]/.test(key))
      throw Error("Invalid API key.");
    if (!storage.isEncryptionAvailable())
      throw Error("Unlock Keychain or turn off Remember key.");
    if (old?.encrypted) {
      try {
        if (get(c, target, storage) === key) record.encrypted = old.encrypted;
      } catch {}
    }
    if (!record.encrypted)
      record.encrypted = storage
        .encryptString(JSON.stringify({ scope, key }))
        .toString("base64");
  }
  c.pilotAccounts = [record, ...entries.filter((r) => id(r) !== scope)];
}
function forget(c, scope) {
  const account = list(c).find((r) => id(r) === scope);
  if (!account) throw Error("Saved connection not found.");
  c.pilotAccounts = list(c).map((r) => {
    if (r !== account) return r;
    const { encrypted, ...rest } = r;
    return { ...rest, remember: false };
  });
}
function write(path, config) {
  const tmp = path + "." + randomUUID() + ".tmp";
  try {
    fs.writeFileSync(tmp, JSON.stringify(config), { mode: 0o600, flag: "wx" });
    fs.renameSync(tmp, path);
  } finally {
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
  }
}
module.exports = {
  vision,
  voice,
  currentVoice,
  id,
  metadata,
  get,
  put,
  forget,
  write,
};
