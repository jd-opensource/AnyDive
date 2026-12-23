const fs = require("node:fs");
const path = require("node:path");

// Keep Electron's encryption context and single-instance lock. Only app-owned
// data goes here. Never read old task history or silently reimport deleted keys.
function betaDirectory(root, validCredential) {
  const dir = path.join(root, "windows-beta");
  if (fs.existsSync(dir)) return dir;
  let prefs = {};
  try {
    const saved = JSON.parse(
      fs.readFileSync(path.join(root, "preferences.json"), "utf8"),
    );
    prefs = {
      language: saved.language,
      interfaceLanguage: saved.interfaceLanguage,
      recordHistory: saved.recordHistory !== false,
    };
    const canUse = (provider) => {
      try {
        return validCredential(provider, saved);
      } catch {
        return false;
      }
    };
    const customReady = !!(
      saved.customBaseUrl &&
      (!saved.customSecret || canUse("custom"))
    );
    const deepseekConfigured = !!(
      saved.deepseekSecret ||
      saved.deepseekBaseUrl ||
      saved.provider === "deepseek"
    );
    const deepseekReady = deepseekConfigured && canUse("deepseek");
    if (customReady) {
      prefs.customBaseUrl = saved.customBaseUrl;
      if (saved.customSecret) prefs.customSecret = saved.customSecret;
      prefs.models = { custom: saved.models?.custom };
    }
    if (deepseekReady) {
      if (saved.deepseekBaseUrl) prefs.deepseekBaseUrl = saved.deepseekBaseUrl;
      if (saved.deepseekSecret) prefs.deepseekSecret = saved.deepseekSecret;
      prefs.models = {
        ...prefs.models,
        deepseek: saved.models?.deepseek,
      };
      if (saved.pilotVision?.host === "direct")
        prefs.pilotVision = {
          host: "direct",
          model: saved.pilotVision.model,
          effort: saved.pilotVision.effort,
          ...(saved.pilotVision.base && { base: saved.pilotVision.base }),
        };
    }
    const provider =
      saved.provider === "custom" && customReady
        ? "custom"
        : saved.provider === "deepseek" && deepseekReady
          ? "deepseek"
          : deepseekReady
            ? "deepseek"
            : customReady
              ? "custom"
              : "";
    if (provider)
      Object.assign(prefs, {
        provider,
        onboarded: true,
      });
    // Task preferences, history, voice keys and task data remain in the
    // standard profile. Only model connection settings are copied to Beta.
  } catch {
    // Missing or unreadable preferences leave the normal setup flow in place.
  }
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "preferences.json"), JSON.stringify(prefs), {
    flag: "wx",
    mode: 0o600,
  });
  return dir;
}
module.exports = { betaDirectory };
