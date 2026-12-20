# Privacy and limits

**English** · [简体中文](SECURITY_zh.md)

AnyDive starts in Preview on a fresh profile. It can draw transient labels and shapes. Proposed desktop input, opening applications, copying screenshots and recording files require switching to Control. Preview can still call a provider, capture the primary screen and use the microphone. Switching modes stops the session and persists the new preference.

In Control, exact local commands can run immediately, including clicks, literal typing, screenshots and recordings. Review the active window and focus first. Some send/delete chords, Enter and multiline text use the existing review panel even on the local route. The review panel displays the proposed text. A subset of dangerous shell patterns is blocked before a batch starts. This heuristic cannot identify all dangerous operations or input spread over multiple requests. Avoid sensitive windows and terminals. Stop ends pending work and does not undo completed actions.

Visual tasks with DeepSeek, the official OpenAI Responses API and Windows custom gateways use screenshots for desktop observation. The model receives a fresh image per turn. Visual commands cannot invoke the local application launcher, file creator, clipboard capture or recording tools. The operating system must permit synthetic input. AnyDive does not compare successive frames. A window can move before input arrives, and repeated actions are possible.

In Windows desktop mode, an explicit request to open an installed application can run locally. A new Pilot task that starts with a supported launch request can bring the application to the foreground before the first model request. AnyDive checks the shortcut target against the foreground executable and guards the first input batch. This check cannot verify an account, document or recipient. Use the window picker to restrict capture and input throughout a task.

On Windows, visual tasks automatically send desktop or selected-window screenshots to the configured provider, including in Preview. Switching providers or models keeps this behavior. If a selected window becomes unavailable, the task stops. Restarting the app resets the target to the desktop. Check the target before submitting a task.

On macOS and Linux, the Vision toggle for DeepSeek and the official OpenAI Responses API is saved per provider. Changing provider, key or OpenAI model disables it.

In Control, normal clicks, typing and sending run immediately, including Enter. Deletion markers and known destructive key combinations trigger local confirmation. An unmarked visual action can still delete data. Preview disables execution. Use Stop to cancel pending work before switching to private content.

## Active window controls

Control matching is local. Optional sharing sends filtered active-window labels and positions alongside images. Hidden names and screenshot pixels can contain private information. Error redaction covers common tokens and configured keys on the model error path. It does not sanitize screenshots, audio, model replies or arbitrary logs.

## Custom gateways

On macOS and Windows, optional OpenAI realtime voice sends speech and up to 300 ms of preceding audio to OpenAI while the mic is active. Pausing the task leaves the mic on. Stop ends listening. Nearby speech can trigger commands. Only completed transcripts enter the command handler. On the official OpenAI visual path, validated leading movement, scrolling, sleep and annotation lines may execute before the full batch arrives. An interruption cannot undo input that already reached the OS.

On Windows, a custom vision gateway can use the separate OpenAI Realtime connection for voice. With a Realtime key saved or configured in the environment, cloud voice defaults on for manual microphone use. Audio goes to OpenAI with its own key. The gateway receives the completed transcript and screenshots with its own credentials. Disabling OpenAI realtime voice selects local Whisper. Cloud failures stop the session.

In Windows tool mode, only an explicit `desktop` function call can request input. Plain replies stay visible as text. If the gateway explicitly rejects tool options, AnyDive can retry in text mode, where a valid text batch can send input in Control. A screen check ends the current batch. Later commands in that reply are discarded and excluded from execution history. The in-memory trace can display skipped output, typed text and personal information. Review the trace before sharing it.

Use a trusted endpoint. Providers may receive prompts, images, audio or transcripts depending on the connection. Gemini Live and MiniCPM Live can receive screen frames and microphone audio even during silence. MiniCPM uses a separate local process. Local Whisper transcription does not make a hosted vision provider local. Turn off automatic listening when undesired and stop before switching to private work.

DeepSeek starts in text-only mode on macOS and Linux until you enable Vision. With Vision active, DeepSeek receives the request, instructions, screenshot, earlier conversation and action feedback. Control names are not sent separately. No audio is sent. Saved provider keys, including DeepSeek, use Electron safeStorage; plaintext fallback storage is refused. Multiple named keys may be retained per provider, and environment variables take precedence. Custom gateway keys are bound to their saved address. Deleting the active key does not activate another key. Existing provider variables can select a service even without saved preferences. For a strictly offline exercise run the Node demo. The app does not install updates from the original projects.
