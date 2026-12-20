const {
  voiceInput,
  migrateVoicePreferences,
  inputMethod,
  inputMethodReviews,
  voiceShortcuts,
} = require("./voice-input");
const { speechLocale } = require("./mac-speech");
const { speechModel } = require("./speech-models");
const { speechRate } = require("./mac-narration");

function macSpeechLanguage(config) {
  return (
    config.macSpeechLanguage ||
    (config.language && config.language !== "auto"
      ? speechLocale(config.language)
      : config.interfaceLanguage === "en"
        ? "auto"
        : "zh-CN")
  );
}

function saveVoiceSettings(
  config,
  prefs,
  storage,
  platform = process.platform,
) {
  const locale = prefs.macSpeechLanguage ?? macSpeechLanguage(config);
  if (
    typeof locale !== "string" ||
    !/^(auto|[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*)$/.test(locale)
  )
    throw Error("Choose a recognition language.");
  const next = {
    ...config,
    voiceInput: voiceInput(prefs.voiceInput ?? config.voiceInput, platform),
    macSpeechLanguage: locale,
    macSpeechOnline: (prefs.macSpeechOnline ?? config.macSpeechOnline) === true,
    inputMethod: inputMethod(prefs.inputMethod ?? config.inputMethod),
    inputMethodSwitch:
      (prefs.inputMethodSwitch ?? config.inputMethodSwitch) !== false,
    localVoice: (prefs.localVoice ?? config.localVoice) === true,
    realtimeSpeech: (prefs.realtimeSpeech ?? config.realtimeSpeech) === true,
    speechModel: speechModel(prefs.speechModel ?? config.speechModel),
    speakReplies: (prefs.speakReplies ?? config.speakReplies) === true,
    ...(platform === "darwin"
      ? {
          speakQuestions:
            (prefs.speakQuestions ?? config.speakQuestions) !== false,
          speechRate: speechRate(prefs.speechRate ?? config.speechRate),
        }
      : {}),
    voiceOutput: "system",
    autoListen:
      config.onboarded === true &&
      (prefs.autoListen ?? config.autoListen) === true,
  };
  if (prefs.voiceShortcuts !== undefined)
    next.voiceShortcuts = {
      ...config.voiceShortcuts,
      [platform]: voiceShortcuts(prefs.voiceShortcuts, platform),
    };
  if (prefs.inputMethodReviews !== undefined)
    next.inputMethodReviews = {
      ...config.inputMethodReviews,
      [platform]: inputMethodReviews(prefs.inputMethodReviews),
    };
  const hotkey = next.voiceHotkey ?? "ctrl+alt+space";
  if (
    platform !== "darwin" &&
    hotkey &&
    Object.values(next.voiceShortcuts?.[platform] || {}).includes(hotkey)
  )
    throw Error(
      "Use different shortcuts for AnyDive and the input method to avoid triggering a loop.",
    );
  if (next.voiceInput !== "provider" || next.realtimeSpeech)
    next.autoListen = false;
  return migrateVoicePreferences(next, platform);
}

module.exports = { saveVoiceSettings, macSpeechLanguage };
