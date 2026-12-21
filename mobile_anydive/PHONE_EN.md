# AnyDive Phone for Android

[中文指南](PHONE.md) · [AndroidWorld](README.md)

Use an Android 13+ test phone on the same trusted LAN as your Mac. The phone shares its screen and performs gestures. The Mac runs the controller and Apple Vision text recognition. It sends screenshots, instructions and optional microphone audio to OpenAI. Model usage may incur charges. Keep private information off screen.

**Start in read-only mode.** Once you enable device control, the agent can act across apps. Fast mode uses the latest screenshot for ordinary navigation and may miss a target while the screen changes. Explicit requests to send messages or monitor and reply can send without further confirmation and overwrite existing drafts. Use a test account. Stopping a task cannot undo actions already taken.

**Testing this branch.** If you have checked out this branch, skip the preview clone command below. Install or update the Python dependencies in the repository root, run `make phone-vision`, then build the APK with `make phone-apk` from the same checkout. Local builds and preview builds have different signatures and cannot replace each other in place. The voice, recipient, draft and screen recovery changes below require the matching client and backend.

## Set up the Mac

Use Python 3.11+, Swift from Xcode Command Line Tools and OpenSSL with support for `req -addext`. For a new installation, get the backend source that matches the preview APK.

```sh
GIT_LFS_SKIP_SMUDGE=1 git clone --depth 1 --branch android-v0.1.15-preview.1 https://github.com/jd-opensource/AnyDive.git AnyDive-Phone
cd AnyDive-Phone
```

Run the following commands from the repository root.

```sh
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r mobile_anydive/requirements.txt
make phone-vision
```

Set `OPENAI_API_KEY` on the Mac or point `ANYDIVE_KEY_FILE` to a private key file outside the repository. Select models your account can access. The first ID in each of `ANYDIVE_VISION_MODELS`, `ANYDIVE_REALTIME_MODELS` and `ANYDIVE_TRANSCRIPTION_MODELS` is used. See [defaults](models.py). Text tasks only need a vision model supporting streaming Responses.

## Install the Android app

Download `AnyDive-0.1.15-android.apk` and `SHA256SUMS.txt` from [Android 0.1.15 Preview 1](https://github.com/jd-opensource/AnyDive/releases/tag/android-v0.1.15-preview.1). On the Mac, run `shasum -a 256 -c SHA256SUMS.txt` in the folder containing both files. After it reports `OK`, transfer the APK to your test phone and install it.

The package is `app.anydive.phone`, separate from the AndroidWorld client. If a local test build with this package name is already installed, its signature differs. Back up any data you need, uninstall the test build, install the preview and pair again.

<details>
<summary>Optional build from source</summary>

Set `JAVA_HOME` to JDK 17 and `ANDROID_HOME` to an Android SDK with platform 35 and Build Tools 35.0.0. Run `make phone-apk` for a locally signed test build at `mobile_anydive/android_native/.build/AnyDive-Phone.apk`. Use `make apk` for the separate AndroidWorld client.

For maintainers, set `ANYDIVE_ANDROID_KEYSTORE` to the release keystore outside the repository (alias `anydive-phone`). Run `make phone-release` and enter the password when prompted. Upload only the new APK and `SHA256SUMS.txt` from `mobile_anydive/android_native/.build/release/`. Keep the keystore, password and test builds private.

</details>

## Start the backend and pair

Replace the example IPv4 address with your Mac’s LAN address. This command builds the local Vision helper and starts the service.

```sh
make phone ARGS="--host 192.168.1.20 --port 8877"
```

1. Open the private file whose path appears in the terminal. Transfer the complete line securely to your own phone and paste it into the pairing field. It contains an access token and certificate fingerprint. Never share it or paste an API key into the app. Restarting the service invalidates the previous pairing.
2. Enter a read-only request such as “Describe this screen.” Tap **开始共享屏幕** to start sharing and allow notifications and screen capture. Voice and the floating input bar are optional. The UI and model summaries are primarily in Chinese.
3. To control the device, stop sharing, enable **AnyDive 手机操作** in Accessibility settings and turn on **允许自动操作手机**. Try “Go home.” Fast mode is the only control mode. Gestures and text editing use Android accessibility and the active input connection. The app does not request the accessibility node tree.
4. Continuous sessions keep sharing after a task finishes. Stop sharing from the notification or **停止共享和收音** in the app. Stop the Mac service with Ctrl+C. Only one client can connect at a time.

## How voice and screen input work together

When you say “tap the second one,” Realtime uses recent screenshots to identify the option you mean. In duplex mode, the controller can plan the next step early.

In continuous sessions, the controller uses transcripts to check instructions split by short pauses and to verify recipient names. If a silent segment interrupts a request, the Mac may make an additional model call to check whether the previous segment was a complete instruction. Recovered direct messages require recipient review and confirmation before sending.

When the shared screen briefly goes black, the phone pauses screen and audio uploads and invalidates pending actions from earlier frames. If the screen returns within two seconds, the controller uses the fresh frame. Otherwise, sharing ends and you must restart it manually.

What happens when you speak again depends on your session settings.

- With duplex off and no active monitors, speech interrupts the current task immediately.
- With duplex on or a monitor running, the controller waits for Realtime to interpret the request. This helps avoid interruptions from background speech.
- With both continuous sessions (**持续会话**) and duplex (**近似双工**) enabled, new tasks normally join a queue. Say “change that to go home” to replace the current task.

Say “stop” to cancel tasks and monitors. To stop sharing the screen and microphone immediately, tap **停止共享和收音**.

The [Realtime session](realtime.py) sends speech and screen updates over one WebSocket. It keeps the three most recent screenshots to help interpret voice commands. The [phone session](native/live.py) routes commands to a separate [visual planner](native/model.py). For everyday navigation, the planner uses only the latest screenshot. Monitoring and messaging tasks can also use earlier frames.

## Messages and monitoring

- For a draft, say “只写草稿，不要发”. To review before sending, say “发送前让我确认”. Stay in the same conversation and confirm with “确认发送” within 90 seconds.
- For a spoken WeChat direct chat request or an ambiguous name, say or type “收件人是” followed by the full name within 60 seconds. Suggestions come only from the shared screen. Choosing a suggestion still requires draft review.
- For voice messages addressed to a specific person or group, writing pauses if the phone cannot verify an empty field. To replace a draft intentionally, start the instruction with “替换原草稿，”.
- In a continuous session, say “持续监控当前画面，有变化只提醒我” for notifications only. Explicit auto-reply instructions can send messages directly.

## Diagnostics

The server logs diagnostic events by default. Leave `ANYDIVE_TEXT_LOG` and `ANYDIVE_FRAME_DIR` unset to avoid saving request contents and images. Never expose the port to the public internet. Run `make test-mobile` for offline tests, including local loopback connections.
