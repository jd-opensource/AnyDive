# AnyDive

**English** · [简体中文](README_zh.md)

New installations default to Simplified Chinese and preserve an existing language choice. Connection → Saved keys lets you name, add, select and delete individual keys for the same model; changes apply on Save. System/input method mode includes WeChat, Sogou, iFlytek, Baidu and generic choices. Configure the installed input method’s voice shortcut to trigger it from the mic button or the configurable AnyDive hotkey (default `Ctrl+Alt+Space`), review its text, then send. Availability depends on its version and OS.

Control the desktop with text or voice. The Electron client starts in Preview and uses one action protocol. It builds on Opensky and adapts Freefall's dry runs, input checks, screen change detection and repeat protection. No separate Python service is needed. See [third-party notices](NOTICE.md).

## Quick start

For the Windows x64 installer, see [Windows setup](docs/windows.md). To build from source, use Node.js 24 and npm. The minimum Node.js version is 22.13. Run these commands in the `anydive` directory.

```sh
npm ci
npm start
```

1. Skip model setup to try `label Hello` or preview `scroll down`. English is the default interface language. Select **Settings → Preferences → Interface language → 简体中文** to switch immediately. The selection is saved immediately; command language has a separate setting.
2. Select the **Preview** badge, then disable **Preview actions** to enter Control. The preference is saved immediately and ends the current session. Submit a new command in a blank document to test it.
3. Press **Ctrl + Space** to summon the bar. Check Settings for the active shortcut if another app uses it. Use **Stop** or **Esc** to interrupt work. Press Esc again to dismiss the bar.
4. Select ChatGPT via Codex CLI, Gemini, OpenAI, OpenRouter, Vercel, a compatible gateway or a local service under **Connection**. Choose **Voice input** independently to use macOS streaming speech, another input method, or the connection's voice service. See [local models and Whisper](docs/local.md) and [Linux setup](docs/linux.md).

**Preview still allows model requests, screenshots and audio.** It can show positions, steps and annotations without sending desktop input. A Windows trace can include proposed text. In Control, local shortcuts and visual tasks can click, type and send messages immediately. Read [Privacy and limits](SECURITY.md).

### Migrating settings

- For a packaged Mac installation with a `.legacy-storage` marker, set `ANYDIVE_LEGACY_KEYCHAIN_NAME` to the old case-sensitive app name without the ` Safe Storage` suffix if saved keys use the old keychain service. Use the name only.
- Migrate grammar and signing settings to `ANYDIVE_DSL_GRAMMAR` and `ANYDIVE_SIGN_IDENTITY` or `dist/.anydive-identity` respectively.

## Execution mode

Choose **Settings → Preferences → Execution mode**. Autonomous is the default. Previously saved selections are retained. Autonomous ignores brief bumps and bar focus alone. Large or sustained pointer movements, clicks and typing pause execution. Press **Esc** or **Stop** before using the same desktop. The 20-round cutoff is disabled, so longer tasks can incur more API charges. Display changes discard stale actions and prompt a fresh screenshot.

In **Smart takeover**, a brief bump delays input until the pointer settles for 225 ms. Movement of 120 logical pixels or sustained movement for 300 ms pauses the task. Dragging and holding modifiers keep a 5-pixel limit. A detected click, typing or focusing the input bar pauses execution. Press Esc to pause at any time.

## macOS desktop permissions

During first setup, **Continue** saves the connection and encrypts supported provider keys before opening Permissions. Selecting the Permissions tab also saves the connection. If macOS requires a restart, the saved connection is available when setup reopens. Automatic listening remains off until setup finishes. DeepSeek keys now use the same encrypted persistent storage as other API providers. Missing macOS desktop permissions trigger a one-time reminder with a settings action.

Choose **Desktop permissions** in the menu bar or **Settings → Permissions**. Request accessibility and screen recording together or separately. This step does not start voice, capture a frame or contact a model.

Enable AnyDive in **System Settings → Privacy & Security** under Accessibility and Screen & System Audio Recording. Reopen the same application if prompted and select **Recheck**. Both rows must be ready. Microphone access is separate. Development Electron and packaged AnyDive may need separate grants.

After rebuilding an ad hoc signed app, use **+** to add the running AnyDive.app if absent. If the setting is enabled but access fails, remove the old entry, add the current build and reopen it.

Run `node scripts/check-mac-access.js` with an optional `.app` path. The script uses Launch Services so the result reflects the packaged application. A terminal launch can inherit the terminal's permissions. With permission, `--frame` captures and decodes one primary-display image, reports dimensions and discards it locally.

## Official OpenAI API

Choose **OpenAI-compatible API**. Supply the official v1 base address, your key and an accessible vision model ID. Saving the official address selects Responses. Other compatible gateways use Chat Completions. Saved keys remain bound to their address. Select or add a key for the new address. Text commands work without Whisper.

Windows sends images of the desktop or selected window automatically for visual tasks, including previews. Control enables desktop input. See [Windows setup](docs/windows.md). On macOS and Linux, Vision is saved per provider. Changing the provider, key or OpenAI model disables Vision.

### Interface language

New installations default to Simplified Chinese; existing language choices are preserved. **Preferences → Interface language** switches and saves immediately. **Connection → Language** controls commands separately.

### macOS streaming speech and other input methods

Choose **Connection → Voice input → macOS streaming speech** and save. Allow microphone and Speech Recognition access when you start voice. Apple Speech receives live PCM audio and returns revised partial captions in the same caption panel as provider voice. Local speech detection pauses ongoing tasks when you speak; final sentences submit automatically. Listening continues while AnyDive operates other windows. This uses Apple's Speech API rather than the keyboard Dictation shortcut and does not require a separate speech backend or voice API key.

Recognition stays on the Mac by default. Support depends on the Mac, language and installed system assets. If unavailable, the app reports the problem; it does not silently upload audio. You can explicitly enable **Allow Apple online recognition when on-device recognition is unavailable**. Recognized commands and task screenshots still use your selected model connection. **Automatic** uses the Mac's locale; select Chinese explicitly for Chinese dictation.

For WeChat, Sogou, iFlytek, Baidu or another input method, choose **System or input method**, switch to that input method yourself, and configure its actual voice shortcut. The mic button focuses an empty command field and triggers that shortcut. The listener mirrors composition and input revisions into the same caption panel. Once committed text remains unchanged for 1.2 seconds, it submits automatically. Editing, pasting, selecting an IME candidate, cancellation and focus changes cannot immediately submit provisional text.

Input-method streaming depends on what the installed input method exposes. Some insert only a final sentence. The generic listener cannot see speech text held inside a vendor's private floating window. It stops when focus leaves the command field, including when a submitted task starts operating another app; use the AnyDive voice shortcut again for the next instruction. Continuous background listening and acoustic interruption are supported by macOS streaming speech, not this focus-dependent adapter. Input-method audio remains under the input method's control and may use its own online service.

### Realtime voice on macOS and Windows

The official connection defaults to `gpt-realtime-2.1` for speech. Using the microphone sends speech to OpenAI and requires network access and a valid key. Select **Settings → Connection → Speech input model** independently of the vision model. The Mac DMG built by `npm run dmg:mac` omits local transcription models.

- Transcription options include `gpt-live-transcribe`, `gpt-4o-transcribe`, `gpt-4o-mini-transcribe` and `gpt-realtime-whisper`. Interim captions depend on the model.
- GPT Realtime options include `gpt-realtime`, `gpt-realtime-mini`, `gpt-realtime-2.1` and `gpt-realtime-2.1-mini`. Tool calls are disabled for transcription. Only completed segments in recording order reach the task model. Recognition can change your words. Access and charges depend on the API project.
- Choose a Windows target or set Vision on macOS before starting the microphone. Enabling realtime voice disables automatic listening at startup. Turn it off to use local Whisper.
- Speaking pauses actions locally. Captions are informational. Try “Pause”, “Status”, “Continue”, “Cancel task” or a correction. The mic stays active while paused. **Stop** ends listening.
- Silero detects speech locally. Uploaded speech can include about 300 ms of preceding audio. Nearby voices can trigger actions. Incomplete segments are buffered in memory during brief network interruptions. Retransmission may incur additional charges. Typed requests, manual pause and Stop discard unfinished transcripts.
- The client waits about 288–480 ms for a pause and combines quick additions. Continuous speech can split at roughly three-second intervals, sometimes within words. A group is limited to 128 segments and about two minutes of pending audio. Exceeding the limits stops processing. Input already sent remains in effect.
- Pilot can use a local image near speech onset and a current image for a visual request. It stops capture when the session ends. Live providers may have different streaming behavior.
- The session retains up to 30 recent exchanges and older excerpts within a roughly 16,000-token text budget estimated from characters. Task state and receipts are separate. Settings shows timing for the last visual voice task.
- Optional system narration is off by default. Speech, Esc or Stop interrupts it. Headphones reduce echo.

### Visual control on macOS

- Packaged builds use ScreenCaptureKit at up to 15 FPS, keeping two buffers, excluding app windows and compositing the pointer. Electron provides a fresh screenshot when needed. Capture ends with cancellation, takeover or task completion. Requests include the latest image and optional high-resolution crop.
- Responses over WebSocket accepts up to 16 desktop lines per batch. Leading movements, scrolls, sleeps and annotations can run after line validation. Clicks, typing and dragging wait for complete validation. Interruptions clear queued actions and release held input. Ordinary submissions run immediately. Deletion markers and recognized destructive shortcuts require confirmation. Unmarked buttons can still cause unintended changes.
- Open the bar to interrupt and add instructions. Press Esc once to pause or twice within a second to end the session. With listening off, paused tasks and receipts remain in memory for 90 seconds.
- Preferences controls speed, reasoning effort, service tier and budgets. Defaults are standard service, low effort, 15 minutes and 200,000 tokens counted from responses. Priority can cost more. Compare settings on the same task and starting screen.
- See the [visual protocol and checks](docs/vision.md). The native component requires Swift. Use `npm run pack:mac` to package and verify signing.

## DeepSeek text and visual tasks

Select DeepSeek V4.1 Flash and save a named API key or set `DEEPSEEK_API_KEY` before launch. Manually entered keys are encrypted with the system key store and survive restarting or switching providers. The provider determines which version backs `deepseek-flash`.

**Visual tasks** send a screenshot of the primary display or selected window on Windows. macOS and Linux require enabling Vision. Batches contain up to eight keyboard and pointer steps. This mode skips app and control lookup and frame comparisons. Preview prevents execution. Control requests confirmation for marked deletions and known deletion shortcuts. This connection has no voice mode.

**Text only on macOS and Linux** sends text without images, audio, control trees or app lists. Use “open” and an exact display name. Restart to refresh the catalog. Missing or ambiguous targets are skipped.

A complex text plan has one to eight steps. The client checks declared launch targets against the steps and installed apps. A malformed plan or target mismatch allows one correction. Completed actions are never retried automatically. Plans can open applications, create text files, click uniquely matched visible accessibility controls, type, press keys, scroll and wait. Check the focus and recipient yourself. The model receives no visual feedback in this mode. Control permits immediate launch and requires confirmation to create a file. Interruptions leave completed actions in place.

Files have random names under the app data Documents folder. On macOS and Linux, a batch can open its newest file in multiple apps. Windows Start shortcuts do not accept file arguments. A launch receipt cannot confirm window readiness.

Text-only timing covers HTTP headers, response body, local processing and confirmation. Body time may include generation. Local time includes launch requests and per-step checks. The target's final rendering time is excluded.

## Offline demo

These Node.js examples need no installed dependencies, credentials, screenshots or input control.

```sh
npm run demo
npm run demo -- 向下滚动
npm run demo -- "scroll up by 4 notches"
```

After a successful local scroll in Control, use `again` or `再滚一次` within 15 seconds to repeat the distance. See [local commands](docs/commands.md).

## Development and verification

| Command | Purpose |
| --- | --- |
| `npm run check` | Formatting and Node tests. Gateway tests require a loopback port. |
| `npm run smoke` | Temporary Electron windows with simulated models, audio, capture and clipboard. |
| `npm run pack` | Build the unpacked application under dist. |
| `npm run dist` | Build local distribution packages with publishing disabled. |

The [main process](app/main.js) routes official OpenAI vision on macOS and Windows and custom Windows vision gateways to the [Pilot executor](app/pilot/execute.js). Custom gateways prefer structured tools, validate complete replies and replan after each screen check. Other connections use [action preflight](app/freefall/plan.js). Nonvisual paths retain [target verification](app/controls/guard.js). Gemini Live and its OpenRouter route filter background images while keeping fresh tool results.

The desktop client excludes the separate Freefall Swift app, Python and MCP services, background automation, upstream installers, updater and promotional materials. See [Windows setup](docs/windows.md) for window selection, input checks, builds and tests.

[MIT License](LICENSE)
