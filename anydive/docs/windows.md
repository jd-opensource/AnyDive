# Windows client

**English** · [简体中文](windows_zh.md)

AnyDive sends mouse and keyboard input to the foreground application through Win32. Windows and macOS share the Electron interface, Pilot task loop and command validator. This guide covers Windows 11 x64.

## Installation and setup

In **Releases**, open the Windows x64 preview. Download the installer ending in `-win-x64-Setup.exe` and `SHA256SUMS.txt`. In PowerShell, run the following command in the download folder and compare the hash with the corresponding entry in the checksum file.

```powershell
Get-FileHash -Algorithm SHA256 -Path .\AnyDive-*-win-x64-Setup.exe
```

The preview is unsigned. Windows may display a publisher warning. Once you have verified the source and checksum, run the installer to install AnyDive for your account. For a locally built ZIP, extract the entire folder and start `AnyDive.exe`.

- Press **Ctrl + Space** or select the tray icon to show the bar. If that shortcut is taken, AnyDive tries **Alt + Space**. Settings shows the active shortcut.
- The interface defaults to English. Select **Settings → Preferences → Interface language → 简体中文** and save to switch to Simplified Chinese. Command language is independent.
- Choose a provider under **Settings → Connection**. Visual tasks send images of the current display or selected window to that provider, including in Preview. Check the target and visible content before submitting.

## Preview and Control

New profiles start in **Preview**. AnyDive shows the proposed steps and leaves desktop input to you. Select **Preview** and turn off **Preview actions** to enter **Control**. Switching modes ends the current task. Resubmit the command to run it.

To verify input and screen scope, use a blank document.

1. In **Entire desktop**, choose Notepad under **Apps**. Press **Enter** or select **Run**. Preview shows the launch plan.
2. Switch to **Control** and submit again. Open a blank tab in Notepad.
3. Select the Notepad window under **Entire desktop**. With a vision provider configured, request “Type Sample in the blank document, check the result and stop without saving.”
4. Check the document. For Pilot tasks, expand **Trace** to compare the commands with the execution receipts.

### Foreground and capture scope

**Entire desktop**. An explicit command to open an app by its display name can run locally. AnyDive builds the application catalog at startup. It skips local launch when the name is missing or ambiguous.

In Control, a new Pilot task can start by opening an app. For Start menu shortcuts that point directly to an executable without arguments, AnyDive first tries to restore an existing window. Once the foreground process matches the target, AnyDive captures its display. Switching apps alone requires no pointer movement.

AnyDive checks the launched window throughout the first input batch, including commands that arrive in separate parts of a stream. Losing focus, moving or resizing the window, or covering a click target stops input. The guard stays active until the batch completes and AnyDive verifies the window with a fresh screenshot. Annotations and observations alone keep the guard active.

**Selected window**. Visual tasks send only the selected window image. Closing, minimizing, moving, resizing, losing focus or covering the click target stops the action. Select separate dialogs explicitly. Restarting restores desktop scope.

Window selection limits capture and input. The application itself can still access files and the network. Use a regular application on an unlocked interactive desktop. Protected content or elevated windows may be unavailable.

### Pause and stop

Press **Esc** or move the pointer to pause Pilot. Submit “Continue” or add instructions to resume. Without a voice connection, idle sessions expire after about 90 seconds. **Stop** ends the session. Input already sent cannot be undone.

Windows verifies pointer placement in physical pixels before clicking to avoid rounding errors from display scaling. Taking control pauses execution and preserves completed steps.

### Automatic corrections

For malformed commands or an unverified click before any step has run, Pilot can send a new screenshot and error details to the model. It allows up to three consecutive corrections across both cases. A successful batch resets the count. Time and token limits still apply.

Partially completed batches are never automatically replayed. User takeover, failed window checks, blocked actions and deletion prompts do not trigger corrections. Check the actual result before resuming, especially after a submission.

## Trace

The bar shows live progress. After a pause, error or completion, expand **Trace** for model output, elapsed time and action counts.

| State | Meaning |
| --- | --- |
| Preview | The plan was displayed without sending desktop input. |
| Rejected | Validation failed. The affected line is highlighted when available. |
| Replanning | Pointer placement could not be verified. The click was withheld and the model receives a new image. |
| Executed | The listed steps completed, including waits and observations. Check the next image to verify the result. |
| Interrupted | Execution stopped. Review completed steps and partial text before resuming. |
| Answer | The model provided a text response. |

With a custom gateway, only an explicit `desktop` function call can request input in tool mode. Plain replies such as `press enter` appear as answers. If the gateway explicitly rejects tool options, AnyDive retries in text mode for that model. In text mode, a valid command batch can send input in Control.

Batches have at most 16 lines. An `observe`, `inspect` or `display` ends a batch. When a reply predicts several batches, the client validates the groups, runs only the first and marks the remaining output as skipped. The next decision uses a fresh screenshot and execution receipt.

AnyDive checks the task budget after each gateway response and before sending input or requesting another turn. It counts the reported token total even when the breakdown is missing. If the total is unavailable, it adds the input and output counts. For missing counts, it reserves one token per UTF-8 byte of text and 4,096 per image. This estimate can differ from the provider's bill.

The in-memory trace shows the last 32 turns. Dismissing the answer or starting a new task clears the display. Recognized keys and addresses are masked. Commands, typed content and model replies can contain private information. Review them before sharing. See [Privacy and limits](../SECURITY.md).

## Voice and connections

| Connection | Setup |
| --- | --- |
| OpenAI API · Realtime | Enter a key and model. The session can receive audio and screen images. |
| OpenAI-compatible API with the official service | Enter the base address, key and vision model. Enable **OpenAI realtime voice** and choose a **Speech input model**. Both use the same key. |
| OpenAI-compatible API with a custom gateway | Configure the vision address, key and model separately. For cloud speech, first save a voice key under **OpenAI API · Realtime**, then return to the gateway. OpenAI receives audio. The gateway receives completed transcripts and screenshots. |

Text commands work without speech services. Cloud transcription works without a local Whisper server. Turn off **OpenAI realtime voice** to use [local Whisper](local.md). Allow desktop apps to access the microphone in Windows privacy settings if needed.

Windows secure storage encrypts saved keys. The application stores addresses, model names and encrypted keys in your user profile. Gateway keys remain bound to their saved address; choose or add a matching key when changing addresses. Keep personal settings, logs and screenshots of connection details out of submissions.

## Build and verification

Use Node.js 24. Run these commands in PowerShell from the repository's `anydive` directory.

```powershell
npm.cmd ci
npm.cmd run check
npm.cmd run smoke
npm.cmd run smoke:windows
npm.cmd run smoke:win32 -- --capture-only
npm.cmd run dist
```

- `npm.cmd start` runs the source. `dist` produces an unpacked folder, ZIP and installer under `dist`. Close any previous build using that output directory first. Without a signing certificate, artifacts are unsigned.
- `check` verifies formatting and runs automated tests. `smoke` and `smoke:windows` simulate services or input to test settings, task control, capture, trace and file readback. They cannot establish cloud authorization or microphone quality.
- `smoke:win32 -- --capture-only` verifies the process and capture of an isolated WinForms window. Omitting `--capture-only` moves the real pointer, clicks the test box, types English and Chinese and verifies that closing the target blocks further input. Use an idle interactive desktop.
- `dist\win-unpacked\AnyDive.exe --check-local-settings` checks local settings and credential readability. Provider access requires an actual request.
