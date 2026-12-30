# AnyDive

**English** · [简体中文](README_zh.md)

Control the desktop with text or voice. The Electron client uses one action protocol. Windows runs submitted tasks immediately. macOS and Linux start in Preview. It builds on Opensky and adapts Freefall's dry runs, input checks, screen change detection and repeat protection. No separate Python service is needed. See [third-party notices](NOTICE.md).

## Quick start

For the Windows x64 installer, see [Windows setup](docs/windows.md). To build from source, use Node.js 24 and npm. The minimum Node.js version is 22.13. Run these commands in the `anydive` directory.

```sh
npm ci
npm start
```

1. On Windows, configure a vision connection and select the target before submitting a task. On macOS and Linux, skip model setup to try `label Hello` or preview `scroll down`. English is the default interface language. Select **Settings → Preferences → Interface language → 简体中文** and save to switch. Command language has a separate setting.
2. On macOS and Linux, select the **Preview** badge, then disable **Preview actions** to enter Control. The preference is saved immediately and ends the current session. Submit a new command in a blank document to test it.
3. Press **Ctrl + Space** to summon the bar. Check Settings for the active shortcut if another app uses it. Use **Stop** or **Esc** to interrupt work. Press Esc again to dismiss the bar.
4. Select ChatGPT via Codex CLI, Gemini, OpenAI, OpenRouter, Vercel, a compatible gateway or a local service under **Connection**. Voice availability depends on the connection. See [local models and Whisper](docs/local.md) and [Linux setup](docs/linux.md).

**On macOS and Linux, Preview still allows model requests, screenshots and audio.** It can show positions, steps and annotations without sending desktop input. A Windows trace can include proposed text. In Control, local shortcuts and visual tasks can click, type and send messages immediately. Read [Privacy and limits](SECURITY.md).

### Migrating settings

- For a packaged Mac installation with a `.legacy-storage` marker, set `ANYDIVE_LEGACY_KEYCHAIN_NAME` to the old case-sensitive app name without the ` Safe Storage` suffix if saved keys use the old keychain service. Use the name only.
- Migrate grammar and signing settings to `ANYDIVE_DSL_GRAMMAR` and `ANYDIVE_SIGN_IDENTITY` or `dist/.anydive-identity` respectively.

## Execution mode

Choose **Settings → Preferences → Execution mode**. Autonomous is the default. Previously saved selections are retained. Autonomous ignores brief bumps and bar focus alone. Large or sustained pointer movements, clicks and typing pause execution. Press **Esc** or **Stop** before using the same desktop. The 20-round cutoff is disabled, so longer tasks can incur more API charges. Display changes discard stale actions and prompt a fresh screenshot.

In **Smart takeover**, a brief bump delays input until the pointer settles for 225 ms. Movement of 120 logical pixels or sustained movement for 300 ms pauses the task. Dragging and holding modifiers keep a 5-pixel limit. A detected click, typing or focusing the input bar pauses execution. Press Esc to pause at any time.

## macOS desktop permissions

Choose **Desktop permissions** in the menu bar or **Settings → Permissions**. Request accessibility and screen recording together or separately. This step does not start voice, capture a frame or contact a model.

Enable AnyDive in **System Settings → Privacy & Security** under Accessibility and Screen & System Audio Recording. Reopen the same application if prompted and select **Recheck**. Both rows must be ready. Microphone access is separate. Development Electron and packaged AnyDive may need separate grants.

After rebuilding an ad hoc signed app, use **+** to add the running AnyDive.app if absent. If the setting is enabled but access fails, remove the old entry, add the current build and reopen it.

Run `node scripts/check-mac-access.js` with an optional `.app` path. The script uses Launch Services so the result reflects the packaged application. A terminal launch can inherit the terminal's permissions. With permission, `--frame` captures and decodes one primary-display image, reports dimensions and discards it locally.

## Official OpenAI API

Choose **OpenAI-compatible API**. Supply the official v1 base address, your key and an accessible vision model ID. Saving the official address selects Responses. Other compatible gateways use Chat Completions. Changing the address clears its associated key. Text commands work without Whisper.

Windows uses standard user privileges and visual input even to open apps. It sends images of the desktop or selected window automatically for visual tasks. Submitted tasks can immediately operate the desktop. See [Windows setup](docs/windows.md). On macOS and Linux, Vision is saved per provider. Changing the provider, key or OpenAI model disables Vision.

### Interface language

English is the default. Choose **Preferences → Interface language** and save to switch languages. **Connection → Language** controls commands separately.

### Realtime voice on macOS and Windows

The official connection defaults to `gpt-realtime-2.1` for speech. Using the microphone sends speech to OpenAI and requires network access and a valid key. Select **Settings → Connection → Speech input model** independently of the vision model. The Mac DMG built by `npm run dmg:mac` omits local transcription models.

- Transcription options include `gpt-live-transcribe`, `gpt-4o-transcribe`, `gpt-4o-mini-transcribe` and `gpt-realtime-whisper`. Interim captions depend on the model.
- GPT Realtime options include `gpt-realtime`, `gpt-realtime-mini`, `gpt-realtime-2.1` and `gpt-realtime-2.1-mini`. Tool calls are disabled for transcription. Only completed segments in recording order reach the task model. Recognition can change your words. Access and charges depend on the API project.
- Choose a Windows target or set Vision on macOS before starting the microphone. Enabling realtime voice disables automatic listening at startup. With realtime transcription off, use text on Windows or local Whisper on macOS.
- Speaking pauses actions locally. Captions are informational. Try “Pause”, “Status”, “Continue”, “Cancel task” or a correction. The mic stays active while paused. **Stop** ends listening.
- Silero detects speech locally. Uploaded speech can include about 300 ms of preceding audio. Nearby voices can trigger actions. Incomplete segments are buffered in memory during brief network interruptions. Retransmission may incur additional charges. Typed requests, manual pause and Stop discard unfinished transcripts.
- The official connection waits about 288–480 ms for a pause and combines quick additions. Continuous speech can split at roughly three-second intervals, sometimes within words. A group is limited to 128 segments and about two minutes of pending audio. Exceeding the limits stops processing. Input already sent remains in effect.
- Pilot can use a local image near speech onset and a current image for a visual request. It stops capture when the session ends. Live providers may have different streaming behavior.
- The session retains up to 30 recent exchanges and older excerpts. Pilot estimates a 256K context window for Mac visual control, reserving space for images, task state and output. Actual capacity depends on the model. The cumulative task budget is separate. Task state and receipts are separate. Settings shows timing for the last visual voice task.
- Optional system narration is off by default. Speech, Esc or Stop interrupts it. Headphones reduce echo.

### Visual control on macOS

- Packaged builds use ScreenCaptureKit at up to 15 FPS, keeping two buffers, excluding app windows and compositing the pointer. Electron provides a fresh screenshot when needed. Capture ends with cancellation, takeover or task completion. Requests include the latest image and optional high-resolution crop.
- Responses over WebSocket accepts up to 16 desktop lines per batch. Leading movements, scrolls, sleeps and annotations can run after line validation. Clicks, typing and dragging wait for complete validation. Interruptions clear queued actions and release held input. Ordinary submissions run immediately. Windows can delete without another prompt. On macOS, deletion markers and recognized destructive shortcuts require confirmation. Unmarked buttons can still cause unintended changes.
- Open the bar to interrupt and add instructions. Press Esc once to pause or twice within a second to end the session. Paused tasks and receipts remain in memory until you continue, cancel, clear history or quit AnyDive.
- Preferences controls speed, reasoning effort, service tier and budgets. Defaults are standard service, low effort, 15 minutes and 200,000 tokens counted from responses. Priority can cost more. Compare settings on the same task and starting screen.
- See the [visual protocol and checks](docs/vision.md). The native component requires Swift. Use `npm run pack:mac` to package and verify signing.

## Vision and voice in the custom macOS build

Select **Pilot · Vision & voice** in Settings → Connection. Choose a task provider independently of voice. Use **Load models** or enter a model ID. Vision needs both image input and tool calls. Presets cover DeepSeek, OhMyGPT, OpenAI, Google Gemini and Qwen. **Custom URL** accepts an OpenAI-compatible Chat Completions base URL. Ollama lists installed local models only. Text-only models work with Vision off.

For voice, choose Apple Speech, OpenAI, OhMyGPT, a compatible Realtime WebSocket base URL, or Off. **Test voice** opens a session without using your microphone. Both OhMyGPT roles use the selected route. Enter vision and voice keys separately. Save the connection, then enable Vision.

**Save on this Mac** is on by default on macOS. Pilot encrypts each manual key locally and binds it to the provider, full API base URL and role. Leave the key blank to reuse it. To keep a key for this session only, uncheck the option and save. This also removes the saved copy for that connection. Use **Remove saved key** to forget a key immediately. Saved endpoints and model choices remain available. **Settings → Connection → Clear all keys** removes saved and session API keys, clears the current conversation and disables auto-listening. It leaves environment variables, subscription sign-ins and control logs alone.

For `thinkingmachines/Inkling-2-Small`, choose a compatible vision endpoint. Thinking defaults to Minimal. History shows reported input and output tokens, including the reasoning portion when available. A recoverable stream failure can trigger one non-streaming retry on a fresh screenshot when completed actions are known.

**Apple Speech on Mac.** Choose Apple Speech under Voice input, select a language and check support. Grant microphone and speech recognition access when prompted. Recognition stays on device without online fallback. The selected vision provider still receives transcripts and screen images when Vision is enabled.

**Questions and interruptions.** With Vision enabled, Pilot can pause to clarify an ambiguous target. Speak, type or select an answer to resume with a fresh screenshot. Enable spoken replies and choose a reading speed to hear questions and answers. Try interrupting with “Just the title.” If echo cancellation is unavailable, use the speaker button to stop narration before speaking.

**Mac shortcuts.** Pilot includes known Spotlight, Raycast, input source and reserved AnyDive keyboard bindings in the prompt when the session starts. It leaves your keyboard settings unchanged.

**Desktop coordinates.** With Vision on, DeepSeek and OpenAI Pilot share a line-oriented desktop DSL. Each axis uses integers from 0 to 1000 over the full selected view. For example, `click 500,500` targets the center. Crops use the same grid. Display dimensions stay local. An off-view cursor is null. Without Vision, DeepSeek text planning still uses JSON.

**Live task status on Mac.** The pulse button is on by default. When the command bar hides for capture, the AnyDive menu bar icon shows the task phase and elapsed time. The timer measures duration, not completed actions. Listening alone means the microphone is waiting for another instruction. Toggle the display from the pulse button or the AnyDive menu.

**Spoken replies and cache.** In realtime voice mode, click the speaker on the Mac bar to turn local narration on or off without stopping the microphone. Settings → History → Clear memory & cache resets local task context, progress and usage statistics. Model settings and keys stay intact. Saved records are deleted only when you select the additional checkbox. Provider usage is unaffected.

**Visual commands on macOS.** Pilot uses the completed voice transcript and a fresh screenshot to plan actions, including app launches. A receipt records input dispatch. Check the visible result before repeating an interrupted submission. Use “resume last task” to revisit an available checkpoint.

**Conversation memory on macOS.** Idle connections close after 90 seconds. Under Settings → History → Conversation memory, select 30 or 60 minutes of idle retention (default 60). Pilot sends the last 30 redacted exchanges to the main model in chronological order. Long entries may be shortened to fit the request budget. Working memory & summaries is on by default. Once a turn leaves that window, the same model summarizes it in the background. During visual control the selected model can receive up to ten distinct past screens before the current view. The newest three thumbnails use up to 1120 pixels on the long edge, the older seven up to 560. Session RAM retains the last 30 dispatched actions with their decision screens, extending to whole batches. Earlier task screens and versioned materials can be recalled on the same display until clearing or expiry. With working memory enabled, older actions are summarized at five pending actions or during idle time after a reply. Action and dialogue summaries share a target of 32,768 estimated tokens. Disabling working memory drops overflow actions. Neither the action window nor the workspace is restored on restart. A request rejected for its image payload can fall back to the current view. With working memory enabled, the same model can read screenshots in separate asynchronous requests during the task. It extracts temporary facts without desktop tools and processes redacted text for references and summaries after replies. Extra images and requests increase usage. Past images and task facts stay out of local logs and restart snapshots. While listening, Pilot waits 600 ms after a reply before starting a reference update. Speech or a new command cancels background work. Recent turns remain available immediately. Expand a history entry to see the counts sent, background status, elapsed time and available usage figures. These may incur charges and include personal information after redaction. Turn the option off to stop these requests. Restoring an encrypted conversation after restart is optional and requires logging. Restoring a conversation does not run commands.

**Speech and history.** Mac Pilot waits up to about 670 ms of silence and allows another 350 ms for additions. Empty, malformed or incomplete responses trigger one retry per fragment, potentially incurring additional charges. An unresolved gap is displayed as […] and blocks remaining actions. Settings → History shows the latest 50 tasks with up to 80 events per task. Text may be truncated. Opening settings ends listening. Pause or clear history there.

**Thinking** controls the Pilot task model for both Vision and text. Default omits the reasoning parameter. Non-think requests no reasoning. Think lets you choose a supported level. Existing Terra settings use Low and DeepSeek Flash keeps Non-think. Speech transcription is independent. Custom servers may ignore unsupported options.

Only final transcripts go to the task model. All Pilot models share one desktop command syntax. Pilot can request up to three format corrections before execution starts. It pauses if any streamed action has started. Other platforms retain the DeepSeek connection with a session key or `DEEPSEEK_API_KEY`.

**Vision** uses Pilot on macOS with up to 16 commands per batch. In Control, complete move, scroll and annotation lines may run early. Clicks and typing wait for validation. Esc pauses and “continue” replans from actual progress. Turning off Vision retains the text planner. Windows Pilot uses the same visual workflow. Linux uses up to eight steps. Preview on macOS and Linux never sends input.

**Text only on macOS and Linux** sends text without images, audio, control trees or app lists. Use “open” and an exact display name. Restart to refresh the catalog. Missing or ambiguous targets are skipped.

A complex text plan has one to eight steps. The client checks declared launch targets against the steps and installed apps. A malformed plan or target mismatch allows one correction. Completed actions are never retried automatically. Plans can open applications, create text files, click uniquely matched visible accessibility controls, type, press keys, scroll and wait. Check the focus and recipient yourself. The model receives no visual feedback in this mode. Control permits immediate launch and requires confirmation to create a file. Interruptions leave completed actions in place.

Files have random names under the app data Documents folder. On macOS and Linux, a batch can open its newest file in multiple apps. Windows tasks use the visible application UI to create or open documents. A launch receipt cannot confirm window readiness.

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
