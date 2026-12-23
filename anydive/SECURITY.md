# Privacy and limits

**English** · [简体中文](SECURITY_zh.md)

On Windows, submitting a task enables immediate desktop input, even with a legacy preview preference. On macOS and Linux, AnyDive starts in Preview on a fresh profile. It can draw transient labels and shapes. Proposed desktop input, opening applications, copying screenshots and recording files require switching to Control. Preview can still call a provider, capture the primary screen and use the microphone. Switching modes stops the session and persists the new preference.

On macOS and Linux in Control, exact local commands can run immediately, including clicks, literal typing, screenshots and recordings. Review the active window and focus first. Some send/delete chords, Enter and multiline text use the existing review panel even on the local route. The review panel displays the proposed text. A subset of dangerous shell patterns is blocked before a batch starts. This heuristic cannot identify all dangerous operations or input spread over multiple requests. Avoid sensitive windows and terminals. Stop ends pending work and does not undo completed actions.

Visual tasks with DeepSeek, the official OpenAI Responses API and Windows custom gateways use screenshots for desktop observation. The model receives a fresh image per turn. Visual commands cannot invoke the local application launcher, file creator, clipboard capture or recording tools. The operating system must permit synthetic input. Windows checks for certain repeated clicks on similar screens. A window can move before input arrives, and repeated actions are possible.

Windows runs with standard user privileges. Opening an application also sends screenshots and uses the visible interface. AnyDive does not install a background service or request elevation. It blocks common management shortcuts and commands. These checks cannot identify every graphical button or verify recipients. Avoid sensitive content and protected windows.

On Windows, visual tasks automatically send desktop or selected-window screenshots to the configured provider. Switching providers or models keeps this behavior. If a selected window becomes unavailable, the task stops. Restarting the app resets the target to the desktop. Check the target before submitting a task.

On macOS and Linux, the Vision toggle for DeepSeek and the official OpenAI Responses API is saved per provider. Changing provider, key or OpenAI model disables it.

In Control, normal clicks, typing and sending run immediately, including Enter. On Windows, deletion can proceed without an additional prompt. On macOS and Linux, deletion markers and known destructive key combinations trigger local confirmation. An unmarked visual action can still delete data. On macOS and Linux, Preview disables execution. Use Stop to cancel pending work before switching to private content.

## Active window controls

On Windows, supported DeepSeek and Kimi models can receive the center coordinates of rectangles detected in the screenshot. Screenshots may include sensitive text. Check the selected window or display before starting a task.

On other supported platforms, control matching is local. Optional sharing sends filtered active-window labels and positions alongside images. Hidden names and screenshot pixels can contain private information. Error redaction covers common tokens and configured keys on the model error path. It does not sanitize screenshots, audio, model replies or arbitrary logs.

## Windows Pilot history

Windows Pilot keeps up to 50 tasks by default, including instructions, transcripts, actions and replies. History uses local system encryption with an in-memory fallback. Settings → History lets you pause logging or clear history and cache. Optional narration uses installed voices in memory.

## Custom gateways

On macOS and Windows, optional OpenAI realtime voice sends speech and up to 300 ms of preceding audio to OpenAI while the mic is active. Pausing the task leaves the mic on. Stop ends listening. Nearby speech can trigger commands. Only completed transcripts enter the command handler. On the official OpenAI visual path, validated leading movement, scrolling, sleep and annotation lines may execute before the full batch arrives. An interruption cannot undo input that already reached the OS.

On Windows, a custom vision gateway can use the separate OpenAI Realtime connection for voice. With a Realtime key saved or configured in the environment, cloud voice defaults on for manual microphone use. Audio goes to OpenAI with its own key. The gateway receives the completed transcript and screenshots with its own credentials. Use text when realtime transcription is off. Cloud failures stop the session.

In Windows tool mode, only an explicit `desktop` function call can request input. Plain replies stay visible as text. If the gateway explicitly rejects tool options, AnyDive can retry in text mode, where a valid text batch can send input directly. A screen check ends the current batch. Later commands in that reply are discarded and excluded from execution history. The in-memory trace can display skipped output, typed text and personal information. Review the trace before sharing it.

Use a trusted endpoint. Providers may receive prompts, images, audio or transcripts depending on the connection. Gemini Live and MiniCPM Live can receive screen frames and microphone audio even during silence. MiniCPM uses a separate local process. Local Whisper transcription does not make a hosted vision provider local. Turn off automatic listening when undesired and stop before switching to private work.

The custom macOS Pilot connection sends task text, completed transcripts and, with Vision on, screenshots, history and feedback to the selected vision provider. This includes previews. Apple Speech requires on-device recognition. Other voice providers receive microphone audio, which can include playback picked up by the microphone. Pilot prompts can include configured keyboard shortcuts and clarification answers. Local narration temporarily renders a WAV in a private temporary directory and removes it after synthesis. Both OhMyGPT roles use the route selected in Settings. Ollama uses loopback with no authorization header and checks for remote models before sending input. On macOS, Pilot encrypts manual keys by default using Electron safeStorage and binds them to the provider, full base URL and role. Turning off Remember key and saving removes that encrypted key and keeps the active key in memory until exit or a connection change. Provider names, endpoint URLs and model choices remain in local preferences. Keep credentials out of URLs. On macOS, a finalized opening clause can launch a supported app locally before the full instruction arrives. Disable early actions under Connection. Pilot history is on by default. Instructions, transcripts, actions and replies can contain personal information even after redaction. The log excludes audio and screenshots. It uses local system encryption and falls back to memory if unavailable. Pause logging or clear it under Settings → History. Linux retains the original DeepSeek text and vision options. Other provider secrets use Electron safeStorage where supported or configured environment variables. Existing provider variables can select a service even without saved preferences. For a strictly offline exercise run the Node demo. The app does not install updates from the original projects.
