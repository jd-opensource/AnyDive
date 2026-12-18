# AnyDive for Apple Silicon

[Download macOS Preview 2](https://github.com/jd-opensource/AnyDive/releases/download/macos-v0.1.0-preview.2/AnyDive-mac-arm64.dmg) · [SHA-256](https://github.com/jd-opensource/AnyDive/releases/download/macos-v0.1.0-preview.2/AnyDive-mac-arm64.dmg.sha256) · [Source](https://github.com/jd-opensource/AnyDive/tree/macos-v0.1.0-preview.2/anydive)

This development build uses an ad hoc signature and has not been notarized. Download both files from the release and run these commands in the download directory. The DMG and checksum stored in this Git folder belong to Preview 1.

```sh
shasum -a 256 -c AnyDive-mac-arm64.dmg.sha256
hdiutil verify AnyDive-mac-arm64.dmg
open AnyDive-mac-arm64.dmg
```

Drag AnyDive into Applications. Grant Accessibility for desktop input and Screen Recording for vision. Microphone access is optional. For OpenAI, set the base URL to `https://api.openai.com/v1` and enter your own API key. The default OpenAI voice model is `gpt-realtime-2.1`. The installer contains no API keys or local speech transcription model.

Autonomous mode now takes a fresh screenshot after display changes and continues from the actions already taken. Brief cursor bumps settle automatically. Deliberate pointer movement, clicks and typing pause the task. Press Escape to stop. macOS may request permissions again after an ad hoc update.

To build from source, run `npm ci` and `npm run dmg:mac` in [anydive](../../anydive/) on an Apple Silicon Mac with Xcode command line tools installed.
