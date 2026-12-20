const { languageCode } = require("./languages");
const { randomUUID } = require("node:crypto");
const {
  voiceInput,
  migrateVoicePreferences,
  inputMethod,
  inputMethodReviews,
  voiceShortcuts,
  voiceShortcut,
} = require("./voice-input");
const { localModel, studioId } = require("./local-services");
const { normalizeBaseUrl, openAIBase } = require("./gateway-url");
const { keyScope, rememberedKey } = require("./key-selection");
const names = {
  deepseek: "DeepSeek",
  api: "OpenAI",
  vercel: "Vercel AI Gateway",
  custom: "OpenAI-compatible API",
  openrouter: "OpenRouter",
  routerlive: "OpenRouter",
  gemini: "Google Gemini",
};
const slots = {
  deepseek: "deepseekSecret",
  api: "secret",
  vercel: "gatewaySecret",
  custom: "customSecret",
  openrouter: "routerSecret",
  routerlive: "routerSecret",
  gemini: "geminiSecret",
};
const variables = {
  deepseek: "DEEPSEEK_API_KEY",
  api: "OPENAI_API_KEY",
  vercel: "AI_GATEWAY_API_KEY",
  custom: "ANYDIVE_CUSTOM_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
  routerlive: "OPENROUTER_API_KEY",
  gemini: "GEMINI_API_KEY",
};
const liveModels = {
  gemini: ["gemini-4-live", "gemini-3.8-live"],
  routerlive: ["google/gemini-3.8-live"],
};
const defaults = {
  deepseek: "deepseek-flash",
  api: "gpt-realtime-2.1",
  vercel: "google/gemini-4-neon-fast",
  custom: "",
  openrouter: "google/gemini-4-neon",
  gemini: liveModels.gemini[0],
  routerlive: liveModels.routerlive[0],
  ollama: "qwen3-vl:2b-instruct",
  studio: "",
  minicpm: "MiniCPM-o 4.5",
  chatgpt: "",
};

function availableKey(config, env = process.env) {
  return ["gemini", "api", "openrouter", "vercel"].find(
    (id) => env[variables[id]] || encryptedKey(id, config),
  );
}
const keyGroup = (id) => (id === "routerlive" ? "openrouter" : id);
function savedKeys(id, config) {
  const group = keyGroup(id);
  if (Object.hasOwn(config.keyProfiles || {}, group))
    return config.keyProfiles[group];
  // Legacy ciphertext is migrated without decrypting or requesting keychain access.
  return config[slots[id]]
    ? [
        {
          id: "legacy-" + group,
          name: "Saved key",
          secret: config[slots[id]],
          ...(id === "custom" ? { baseUrl: config.customBaseUrl } : {}),
        },
      ]
    : [];
}
function selectedKey(id, config) {
  const list = savedKeys(id, config);
  const selected = config.activeKeys?.[keyGroup(id)] ?? list[0]?.id;
  return list.find(
    (entry) =>
      entry.id === selected &&
      (id !== "custom" || entry.baseUrl === config.customBaseUrl),
  );
}
function encryptedKey(id, config) {
  return selectedKey(id, config)?.secret || "";
}
function modelSettings(config, env = process.env) {
  return {
    ...defaults,
    ollama: config.model || defaults.ollama,
    api: env.ANYDIVE_MODEL || defaults.api,
    ...config.models,
  };
}
function customEnvRoot(env) {
  if (!env.ANYDIVE_CUSTOM_API_KEY || !env.ANYDIVE_CUSTOM_BASE_URL) return "";
  try {
    return normalizeBaseUrl(env.ANYDIVE_CUSTOM_BASE_URL);
  } catch {
    return "";
  }
}
function activeVariable(id, config, env) {
  if (
    id === "custom" &&
    (!config.customBaseUrl || config.customBaseUrl !== customEnvRoot(env))
  )
    return null;
  return env[variables[id]] ? variables[id] : null;
}
function credentials(config, env = process.env) {
  const result = Object.fromEntries(
    Object.keys(slots).map((id) => [
      id,
      {
        saved: Boolean(encryptedKey(id, config)),
        env: activeVariable(id, config, env),
        active: selectedKey(id, config)?.id || "",
        selections: { ...config.keySelections?.[keyGroup(id)] },
        profiles: savedKeys(id, config).map(({ id, name, baseUrl }) => ({
          id,
          name,
          ...(baseUrl ? { baseUrl } : {}),
        })),
      },
    ]),
  );
  result.custom.envBaseUrl = customEnvRoot(env);
  return result;
}
function readKey(id, config, storage, env = process.env) {
  if (!Object.hasOwn(slots, id)) return null;
  const variable = activeVariable(id, config, env);
  if (variable) return env[variable];
  const value = encryptedKey(id, config);
  if (!value) return "";
  const secret = storage.decryptString(Buffer.from(value, "base64"));
  return boundKey(id, config, secret);
}
function keyForCheck(config, draft, storage, env = process.env) {
  const id = draft.provider;
  if (!Object.hasOwn(slots, id)) throw Error("Unknown connection.");
  const next = { ...config };
  if (id === "custom") next.customBaseUrl = normalizeBaseUrl(draft.baseUrl);
  const group = keyGroup(id);
  // Check the explicitly selected profile without switching the live connection.
  if (draft.keyId !== undefined)
    next.activeKeys = { ...config.activeKeys, [group]: draft.keyId };
  if (draft.keyId && !selectedKey(id, next))
    throw Error(
      "This saved key is unavailable for this connection. Choose a key again.",
    );
  return {
    provider: id,
    baseUrl: next.customBaseUrl,
    key: readKey(id, next, storage, env),
  };
}
function boundKey(id, config, secret) {
  if (id !== "custom") return secret;
  const prefix = config.customBaseUrl + "\n";
  return secret.startsWith(prefix) ? secret.slice(prefix.length) : "";
}

function visionKeys(storage, env = process.env) {
  let current, expiry;
  function clear() {
    clearTimeout(expiry);
    current = null;
  }
  async function read(config) {
    if (config.provider !== "custom" || config.customBaseUrl !== openAIBase)
      throw Error("Expected official OpenAI settings.");
    const variable = activeVariable("custom", config, env);
    if (variable) return env[variable];
    const value = encryptedKey("custom", config);
    if (!value) return "";
    if (current?.value === value) return current.promise;
    clear();
    const entry = { value };
    current = entry;
    entry.promise = (async () => {
      try {
        const { result } = await storage.decryptStringAsync(
          Buffer.from(value, "base64"),
        );
        if (entry !== current) throw Error("Cancelled");
        expiry = setTimeout(clear, 90000);
        expiry.unref();
        return boundKey("custom", config, result);
      } catch {
        if (entry === current) clear();
        throw Error("Could not read the OpenAI API key. Check your keychain.");
      }
    })();
    return entry.promise;
  }
  return { read, clear };
}

function validModel(id, model) {
  if (typeof model !== "string") return false;
  if (id === "deepseek") return model === defaults.deepseek;
  if (id === "studio") return studioId(model);
  if (id === "minicpm") return model === defaults.minicpm;
  if (id === "custom")
    return !!model.trim() && /^[^\p{Cc}]{1,256}$/u.test(model);
  return /^[~a-zA-Z0-9._:/-]{1,160}$/.test(model);
}
function saveConfig(
  config,
  prefs,
  storage,
  env = process.env,
  platform = process.platform,
) {
  const { provider: id, model } = prefs;
  if (!Object.hasOwn(defaults, id)) throw Error("Unknown connection.");
  if (!validModel(id, model)) throw Error("Choose a model first.");
  if (id === "ollama" && !localModel(model))
    throw Error("Use a locally installed model.");
  if (liveModels[id] && !liveModels[id].includes(model))
    throw Error("Select a supported Gemini Live model.");
  const next = {
    ...config,
    provider: id,
    models: { ...config.models, [id]: model },
    slow: (prefs.slow ?? config.slow) === true,
    shareControls:
      id !== "deepseek" &&
      id !== "minicpm" &&
      (prefs.shareControls ??
        (id === config.provider && config.shareControls)) === true,
    localVoice:
      id === "chatgpt" && typeof prefs.localVoice === "boolean"
        ? prefs.localVoice
        : !!config.localVoice,
    voiceInput: voiceInput(prefs.voiceInput ?? config.voiceInput, platform),
    macSpeechOnline: (prefs.macSpeechOnline ?? config.macSpeechOnline) === true,
    inputMethod: inputMethod(prefs.inputMethod ?? config.inputMethod),
    inputMethodSwitch:
      (prefs.inputMethodSwitch ?? config.inputMethodSwitch) !== false,
    voiceHotkey: voiceShortcut(
      prefs.voiceHotkey ?? config.voiceHotkey ?? "ctrl+alt+space",
    ),
    speed:
      id === "chatgpt"
        ? ["priority", "ultrafast"].includes(prefs.speed)
          ? prefs.speed
          : ""
        : config.speed,
    interfaceLanguage:
      (prefs.interfaceLanguage ?? config.interfaceLanguage ?? "zh-Hans") ===
      "zh-Hans"
        ? "zh-Hans"
        : "en",
    language: languageCode(prefs.language ?? config.language),
    preferences: (prefs.preferences ?? config.preferences ?? "").slice(0, 3000),
    onboarded: prefs.pendingSetup === true ? !!config.onboarded : true,
    autoListen:
      prefs.pendingSetup !== true &&
      voiceInput(prefs.voiceInput ?? config.voiceInput, platform) ===
        "provider" &&
      id !== "deepseek" &&
      (prefs.autoListen ?? (id === config.provider && config.autoListen)) ===
        true,
  };
  if (prefs.voiceShortcuts !== undefined) {
    next.voiceShortcuts = {
      ...config.voiceShortcuts,
      [platform]: voiceShortcuts(prefs.voiceShortcuts, platform),
    };
  }
  if (prefs.inputMethodReviews !== undefined) {
    next.inputMethodReviews = {
      ...config.inputMethodReviews,
      [platform]: inputMethodReviews(prefs.inputMethodReviews),
    };
  }
  if (
    platform !== "darwin" &&
    next.voiceHotkey &&
    Object.values(next.voiceShortcuts?.[platform] || {}).some(
      (value) => value && voiceShortcut(value) === next.voiceHotkey,
    )
  )
    throw Error(
      "Use different shortcuts for AnyDive and the input method to avoid triggering a loop.",
    );
  if (id === "custom") {
    next.customBaseUrl = normalizeBaseUrl(prefs.baseUrl);
    if (next.customBaseUrl === openAIBase) next.shareControls = false;
    if (config.customBaseUrl !== next.customBaseUrl) {
      delete next[slots.custom];
      if (config.customBaseUrl) next.shareControls = false;
      if (config.customBaseUrl) next.autoListen = false;
    }
  }
  saveKeys(config, next, prefs, storage, env);
  return migrateVoicePreferences(next, platform);
}
function saveKeys(config, next, prefs, storage, env) {
  const { provider: id, key, remove } = prefs;
  if (slots[id]) {
    const slot = slots[id];
    const group = keyGroup(id);
    let list = savedKeys(id, config).map((entry) => ({ ...entry }));
    const selections = { ...config.keySelections?.[group] };
    const oldKey = selectedKey(id, config);
    // Seed the currently configured model when upgrading old preferences.
    if (oldKey) {
      for (const model of ["", modelSettings(config, env)[id]]) {
        const scope = keyScope(id, model, config.customBaseUrl);
        if (!Object.hasOwn(selections, scope)) selections[scope] = oldKey.id;
      }
    }
    const model = prefs.model ?? modelSettings(next, env)[id];
    const previous = rememberedKey(
      { profiles: list, selections, active: config.activeKeys?.[group] },
      id,
      model,
      next.customBaseUrl,
    );
    const requested = prefs.keyId ?? previous;
    let entry = list.find((item) => item.id === requested);
    if (
      requested &&
      (!entry || (id === "custom" && entry.baseUrl !== next.customBaseUrl))
    )
      throw Error(
        "This saved key is unavailable for this connection. Choose a key again.",
      );
    if (remove && key) throw Error("Remove or replace a key, not both.");
    let active = requested;
    if (remove) {
      if (!entry) throw Error("Choose the key to remove.");
      list = list.filter((item) => item.id !== requested);
      active = previous === requested ? "" : previous;
      for (const scope of Object.keys(selections))
        if (selections[scope] === requested) selections[scope] = "";
      entry = null;
    }
    if (key) {
      if (activeVariable(id, next, env))
        throw Error("The environment key is active.");
      if (id !== "vercel" && id !== "custom" && /^vck[_-]/.test(key))
        throw Error("Choose Vercel AI Gateway for this key.");
      if (id === "vercel" && /^(sk-|AIza|AQ\.|vcp_)/.test(key))
        throw Error("Use a Vercel AI Gateway API key.");
      if (id === "api" && key.startsWith("sk-or-"))
        throw Error("Choose OpenRouter for this key.");
      if (slot === "routerSecret" && !key.startsWith("sk-or-"))
        throw Error("Use an OpenRouter key beginning with sk-or-.");
      if (id === "gemini" && key.startsWith("sk-"))
        throw Error("Use a Gemini API key from Google AI Studio.");
      if (id === "api" && /^(AIza|AQ\.)/.test(key))
        throw Error("Choose Gemini Live · Google for this key.");
      if (
        !storage.isEncryptionAvailable() ||
        (typeof storage.getSelectedStorageBackend === "function" &&
          storage.getSelectedStorageBackend() === "basic_text")
      )
        throw Error(
          id === "custom"
            ? "Unlock the system key store or set both ANYDIVE_CUSTOM_BASE_URL and ANYDIVE_CUSTOM_API_KEY."
            : "Unlock the system key store or set " + variables[id] + ".",
        );
      const secret = id === "custom" ? next.customBaseUrl + "\n" + key : key;
      if (!entry) {
        const names = new Set(
          list
            .filter(
              (item) => id !== "custom" || item.baseUrl === next.customBaseUrl,
            )
            .map((item) => item.name),
        );
        let name = "Default",
          index = 2;
        while (names.has(name)) name = "Key " + index++;
        entry = {
          id: randomUUID(),
          name,
          ...(id === "custom" ? { baseUrl: next.customBaseUrl } : {}),
        };
        list.push(entry);
      }
      entry.secret = storage.encryptString(secret).toString("base64");
      active = entry.id;
    }
    if (entry && typeof prefs.keyName === "string" && prefs.keyName.trim())
      entry.name = prefs.keyName
        .trim()
        .replace(/[\p{Cc}]/gu, "")
        .slice(0, 80);
    next.keyProfiles = { ...config.keyProfiles, [group]: list };
    next.activeKeys = { ...config.activeKeys, [group]: active };
    if (!remove) {
      selections[keyScope(id, "", next.customBaseUrl)] = active;
      if (validModel(id, model))
        selections[keyScope(id, model, next.customBaseUrl)] = active;
    }
    next.keySelections = { ...config.keySelections, [group]: selections };
    delete next[slot];
    if (
      id !== "custom" &&
      !activeVariable(id, next, env) &&
      !encryptedKey(id, next) &&
      !remove
    )
      throw Error("Enter your " + names[id] + " API key.");
    if (remove && !key) next.autoListen = false;
  }
}

// Permission setup must not depend on a model or unrelated voice settings.
// Persist only the edited credential; a different custom URL keeps its own
// profile and does not replace the connection that is already configured.
function savePermissionKey(config, prefs, storage, env = process.env) {
  const id = prefs.provider;
  if (!Object.hasOwn(slots, id)) throw Error("Unknown connection.");
  const next = { ...config, autoListen: false };
  if (id === "custom") next.customBaseUrl = normalizeBaseUrl(prefs.baseUrl);
  saveKeys(config, next, prefs, storage, env);
  const keyId = next.activeKeys[keyGroup(id)];
  const changedUrl =
    id === "custom" &&
    config.customBaseUrl &&
    config.customBaseUrl !== next.customBaseUrl;
  const changedModel =
    prefs.model && config.models?.[id] && prefs.model !== config.models[id];
  if (changedUrl || changedModel) {
    if (changedUrl) next.customBaseUrl = config.customBaseUrl;
    const previous = selectedKey(id, config)?.id || "";
    next.activeKeys[keyGroup(id)] = savedKeys(id, next).some(
      (entry) => entry.id === previous,
    )
      ? previous
      : "";
  }
  return { config: next, keyId };
}

function codexModels(data) {
  return data
    .filter((m) => m.inputModalities?.includes("image") && !m.hidden)
    .map((m) => ({
      id: m.model,
      audio: m.inputModalities.includes("audio"),
      preferred: !!m.isDefault,
      tiers: (m.serviceTiers || [])
        .filter((t) => ["priority", "ultrafast"].includes(t.id))
        .map((t) => ({ id: t.id, name: t.name })),
    }))
    .sort(
      (a, b) =>
        Number(b.audio) - Number(a.audio) ||
        Number(b.preferred) - Number(a.preferred),
    );
}
function routerModels(data) {
  return data
    .filter(
      (m) =>
        m.architecture?.input_modalities?.includes("image") &&
        m.supported_parameters?.includes("tools") &&
        !m.id.endsWith(":batch"),
    )
    .map((m) => ({
      id: m.id,
      audio: m.architecture.input_modalities.includes("audio"),
    }))
    .sort(
      (a, b) => Number(b.audio) - Number(a.audio) || a.id.localeCompare(b.id),
    );
}
module.exports = {
  availableKey,
  modelSettings,
  credentials,
  readKey,
  keyForCheck,
  encryptedKey,
  visionKeys,
  saveConfig,
  savePermissionKey,
  codexModels,
  routerModels,
  liveModels,
  defaults,
};
