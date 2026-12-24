<p align="center">
  <a href="README.md">English</a>&nbsp;·
  <strong>简体中文</strong>&nbsp;·
  <a href="README_ja.md">日本語</a>&nbsp;·
  <a href="README_ko.md">한국어</a>&nbsp;·
  <a href="README_de.md">Deutsch</a>&nbsp;·
  <a href="README_es.md">Español</a>&nbsp;·
  <a href="README_fr.md">Français</a>&nbsp;·
  <a href="README_ru.md">Русский</a>
</p>

<h1 align="center">
  <img src="docs/media/anydive-light.svg#gh-light-mode-only" alt="AnyDive" width="320">
  <img src="docs/media/anydive-dark.svg#gh-dark-mode-only" alt="AnyDive" width="320">
</h1>

<p align="center">
  <sub><strong>京东探索研究院</strong>出品</sub>
</p>

<p align="center">
  <a href="https://github.com/jd-opensource/AnyDive/releases" title="GitHub 所有版本的发布文件下载总次数，含安装包和校验文件"><img src="https://img.shields.io/github/downloads/jd-opensource/AnyDive/total?label=%E5%8F%91%E5%B8%83%E6%96%87%E4%BB%B6%E4%B8%8B%E8%BD%BD%E9%87%8F&amp;logo=github&amp;logoColor=white&amp;labelColor=151C2C&amp;color=3454F5" alt="发布文件下载量"></a>
</p>

<p align="center">
  <strong>Any OS. Any device. CUA and RUA. One unified framework.</strong><br>
  用语音实时操作电脑、指挥机器人。执行过程中，随时可以打断、改口或继续。
</p>

<p align="center">
  <a href="https://github.com/jd-opensource/AnyDive/releases/download/macos-v0.1.0-preview.5/AnyDive-mac-arm64.dmg"><img src="https://img.shields.io/badge/%E4%B8%8B%E8%BD%BD%20macOS%20%E7%89%88-151C2C?style=for-the-badge&amp;logo=apple&amp;logoColor=white" alt="下载 AnyDive macOS 版"></a>
  <a href="https://github.com/jd-opensource/AnyDive/releases/download/windows-v0.1.0-preview.7/AnyDive-0.1.0-preview.7-win-x64-Setup.exe"><img src="https://img.shields.io/badge/%E4%B8%8B%E8%BD%BD%20Windows%20x64%20%E9%A2%84%E8%A7%88%E7%89%88-2458B5?style=for-the-badge&amp;logoColor=white" alt="下载 Windows x64 预览版"></a>
  <a href="https://github.com/jd-opensource/AnyDive/releases/download/android-v0.1.16-preview.1/AnyDive-0.1.16-android.apk"><img src="https://img.shields.io/badge/%E4%B8%8B%E8%BD%BD%20Android%20%E9%A2%84%E8%A7%88%E7%89%88-14764A?style=for-the-badge&amp;logo=android&amp;logoColor=white" alt="下载 AnyDive Android 预览版 APK"></a>
  <a href="#rua-setup"><img src="https://img.shields.io/badge/%E6%9C%BA%E5%99%A8%E4%BA%BA%E6%BC%94%E7%A4%BA-3454F5?style=for-the-badge" alt="体验机器人演示"></a>
  <a href="#community"><img src="https://img.shields.io/badge/%E5%BE%AE%E4%BF%A1%E4%BA%A4%E6%B5%81%E7%BE%A4-1F7853?style=for-the-badge&amp;logo=wechat&amp;logoColor=white" alt="加入 AnyDive 微信交流群"></a>
</p>

https://github.com/user-attachments/assets/124c2957-7669-4ac8-a769-6c9ccf7e65ea

[AnyDive 整体演示视频](docs/media/AnyDive-Full.mp4) · [机械臂操作电脑](https://drive.google.com/file/d/1ss8_llo8nzX8eKXD6pDH1stv-4O5nuXp/view) · [macOS Preview 5 发布页](https://github.com/jd-opensource/AnyDive/releases/tag/macos-v0.1.0-preview.5) · [Mac 安装包校验](artifacts/anydive-macos-arm64/README.md#zh)

## 功能对比

| 功能 | OpenSky | Freefall | **AnyDive** |
| :--- | :---: | :---: | :---: |
| 实时语音控制 | ✅ | ✅ | **✅** |
| 流式动作执行 | ✅ | ✅ | **✅** |
| 本地检测到疑似语音时，提前暂缓下一次键鼠操作 | ❌ | ❌ | **✅** |
| 输入中断时记录已发出的字符数 | ❌ | ❌ | **✅** |
| 暂停后只读追问，再继续原任务 | ❌ | ❌ | **✅** |
| 远程控制 AndroidWorld 设备 | ❌ | ❌ | **✅** |
| 单臂与双臂仿真操作 · LIBERO 与 RoboDojo | ❌ | ❌ | **✅** |
| 机械臂运动中实时重规划 | ❌ | ❌ | **✅** |
| 机械臂通过仿真键鼠操作电脑 · ROSWorld | ❌ | ❌ | **✅** |
| 机器人任务轨迹评测与评分 | ❌ | ❌ | **✅** |

<sub>✅ 支持　·　❌ 对比版本中未确认有同等功能</sub>

## 快速开始

AnyDive 把 **CUA（Computer-Use Agent，电脑操作智能体）** 和 **RUA（Robot-Use Agent，机器人操作智能体）** 放在同一套框架里。无论是让电脑跨应用完成任务，还是指挥机械臂操作键鼠，都可以用语音或文字实时调整指令。

| 想做什么 | 从哪里开始 | 运行环境 |
| --- | --- | --- |
| **用语音实时控制电脑**，从一句话的简单操作到跨多个应用的复杂任务，随时都能改口 | [macOS 安装指南](#anydive-macos) · [Windows 预览版](https://github.com/jd-opensource/AnyDive/releases/tag/windows-v0.1.0-preview.7) | Apple 芯片 Mac 或 Windows 11 x64 |
| **通过语音或文字操作 Android 真机** | [Android 预览版](https://github.com/jd-opensource/AnyDive/releases/tag/android-v0.1.16-preview.1) · [Mac 后端与配对](mobile_anydive/PHONE.md) | Android 13 及以上手机和一台 Mac |
| **用语音指挥仿真机器人**，让单臂或双臂抓取、移动和摆放物体 | [RUA ① · LIBERO 与 RoboDojo](#rua-manipulation) | Linux 仿真服务 + 浏览器 |
| **让机器人操作电脑**，用仿真键鼠控制 Ubuntu，执行途中也能调整指令 | [RUA ② · ROSWorld](#rua-computer) | NVIDIA GPU 服务器 + 浏览器 |

桌面端提供 Apple 芯片版 macOS 安装包和 Windows 11 x64 预览版。RUA 演示在仿真主机上运行，可通过浏览器控制。

<a id="anydive-android"></a>

## AnyDive Android 真机预览版

1. 在 [Android 预览版发布页](https://github.com/jd-opensource/AnyDive/releases/tag/android-v0.1.16-preview.1)下载 APK 和 `SHA256SUMS.txt`，核对校验值后安装到 Android 13 及以上的测试手机。
2. 按[真机指南](mobile_anydive/PHONE.md)在 Mac 上运行同版本后端。手机和 Mac 连接同一可信局域网后，用 Mac 生成的配对串连接。
3. 先保持只读，试试「描述当前屏幕」。开启自动操作后，应用可以跨应用执行手势和发送消息。屏幕画面、指令和启用语音后的音频会经 Mac 发往 OpenAI。

<a id="anydive-windows"></a>

## AnyDive Windows

1. 在 **Releases** 中打开 Windows x64 预览版。下载以 `-win-x64-Setup.exe` 结尾的安装程序，运行后为当前用户安装。预览版未签名，Windows 可能提示无法验证发布者。运行前请与发布页上的 SHA-256 校验值核对。
2. 按 **Ctrl + Space** 打开悬浮栏，在 **Settings → Connection** 配置视觉模型。提交任务后，客户端会把所选画面发给服务商，并可立即执行点击、输入、发送和删除。
3. 打开空白文档，在 **Entire desktop** 中选择该窗口，提交「输入 Sample 并检查结果」。执行中可输入新要求，按 **Enter** 提交后重新规划。按 **Esc** 暂停，输入「继续」恢复。

麦克风配置、截图范围及源码构建步骤见 [Windows 客户端指南](anydive/docs/windows_zh.md)。

<a id="anydive-macos"></a>

## AnyDive macOS

1. 下载 [macOS Preview 5 安装包（Apple 芯片）](https://github.com/jd-opensource/AnyDive/releases/download/macos-v0.1.0-preview.5/AnyDive-mac-arm64.dmg)和[配套的 SHA-256 校验文件](https://github.com/jd-opensource/AnyDive/releases/download/macos-v0.1.0-preview.5/AnyDive-mac-arm64.dmg.sha256)。按[校验说明](artifacts/anydive-macos-arm64/README.md#zh)验证通过后，打开磁盘映像，把 **AnyDive** 拖进「应用程序」。这份开发包采用临时签名，尚未经过 Apple 公证，更新后系统可能要求重新授权。
2. 进入 **Settings → Connection**。选择 **Pilot · Vision & voice**，分别配置视觉模型和语音服务。看屏需要模型支持图片和工具调用。也可以关闭语音，只用文字输入。使用 OpenAI 官方 API 时，选择 **OpenAI-compatible API**，基础地址填 `https://api.openai.com/v1`，输入自己的 API 密钥和可用的视觉模型 ID，点击 **Save changes**。在 **Preferences → Interface language** 可切换简体中文。
3. 进入 **Permissions**，按需允许屏幕录制和辅助功能，再点 **Recheck**。前者用于看屏，后者用于键鼠操作。只有使用语音时才需要麦克风。
4. 在悬浮栏开启 **Vision**。**Preview** 只显示计划，切到 **Control** 才会执行。试着输入「打开计算器，计算 37 × 16」，检查结果是否为 **592**。
5. 要用语音指令，在「语音输入」中选择 **Apple 本机语音** 或 Realtime 服务商。使用 Apple 本机语音时，选好语言，点「检查可用性」，按提示授予语音识别权限。点击麦克风开始说话。
6. 如果 Pilot 追问你指的是哪一项，可以说出答案、打字或点选选项。Pilot 会重新截图再继续。点喇叭开启朗读后，可以插话说「说标题就行」。如果设备不支持回声消除，先点喇叭停止朗读再说话。按一次 `Esc` 暂停任务，一秒内再按一次结束会话。已执行的操作不会撤销。
7. 悬浮栏上的**波形按钮**默认开启。悬浮栏隐藏时，Mac 菜单栏会显示任务阶段和已用时间。单独显示「正在监听」时，麦克风正在等待指令。点击波形按钮或菜单栏的 AnyDive 图标可切换状态显示。

Pilot 默认在本机记录最近 50 个任务的指令、操作和回复。在 **Settings → History** 可以暂停记录、清空会话缓存或删除本机记录。语音开头的明确指令可能在整句结束前打开支持的应用，可在连接设置中关闭此功能。

Apple 本机语音在 Mac 上完成转写。选择云端语音服务时，麦克风音频会发给该服务商。任务模型会收到指令（包括转写文字）和任务所需的截图。会话开始时，Pilot 还会将能识别的聚焦搜索、Raycast、输入法切换快捷键及 AnyDive 占用的按键告知模型。首次体验建议使用不含敏感信息的桌面。详见[桌面端设置与源码构建](anydive/README_zh.md)。

<a id="rua-setup"></a>

## AnyDive RUA 演示准备

在仿真主机上检出这个分支。下面的命令会跳过 Git LFS 中的 Mac 安装包和演示视频。下文各终端均从仓库根目录开始。

```bash
GIT_LFS_SKIP_SMUDGE=1 git clone --single-branch --branch main https://github.com/jd-opensource/AnyDive.git AnyDive
cd AnyDive
```

- **模型**　使用云端示例时，在启动服务的终端设置 `OPENAI_API_KEY`，或把 `ANYDIVE_KEY_FILE` 指向服务器上已有的密钥文件。两套演示分别读取自己的模型配置，不会读取 Mac 客户端保存的密钥。请先核对配置里的模型 ID 是否对你的账号开放。
- **浏览器**　使用 Chrome 或 Edge。下文分别指定 `8772`、`8773`、`8774`，方便同时打开三个页面。远程运行时，在本机用 VS Code 转发所需端口，或把下方的 `user@host` 换成仿真主机的 SSH 登录地址。保持隧道开启。

```bash
ssh -N -L 8772:127.0.0.1:8772 -L 8773:127.0.0.1:8773 -L 8774:127.0.0.1:8774 user@host
```

<a id="rua-manipulation"></a>

## AnyDive RUA ① · 在工作台上抓取和摆放物体

LIBERO 与 RoboDojo 共用 `benchmarks live` 控制台。先在运行控制台的 Linux 主机准备 Python 3.11 环境，再选一个仿真后端。只想先试单臂时，完成 LIBERO 小节即可。

```bash
python3.11 -m venv .venv
.venv/bin/python -m pip install -r requirements-test.txt
.venv/bin/python -m benchmarks list
```

示例使用[视觉模型配置](benchmarks/registry/gpt-6.1-terra.yaml)。可替换为[其他模型配置](benchmarks/registry/)，或把 `--model-config` 及其路径换成 `--base-url` 和 `--model`。可通过 `--voice-model` 和 `--transcription-model` 分别指定语音和转写模型。若服务只支持视觉决策，可加 `--no-realtime-voice` 使用浏览器语音识别。

### LIBERO 单臂 · 8772

仿真可用 CPU 和 Mesa 运行，无需本地 GPU。首次部署在 Linux 上用 Bash 4.4 或更新版本执行[安装脚本](benchmarks/deploy/libero/install_libero.sh)，它会在 `.rua_work/` 准备独立的仿真环境并做启动检查。

```bash
bash benchmarks/deploy/libero/install_libero.sh
```

```bash
.venv/bin/python -m benchmarks live \
  --benchmark libero --split smoke --episode-index 0 \
  --model-config benchmarks/registry/gpt-6.1-terra.yaml \
  --reasoning-effort low --port 8772
```

打开 [LIBERO 控制台](http://localhost:8772)。看到工作台和腕部画面后，点击 **Use scene goal** 把当前场景目标填入输入框，再点 **Send**。机械臂开始移动后，试着改口「先停在目标物体正上方，别夹起来」，观察腕部画面。

### RoboDojo 双臂 · 8773

RoboDojo 需要 NVIDIA GPU 和 Isaac Sim 5.1。已有可信的 HTTP 桥接服务时，直接从终端 B 开始，把桥接地址改成控制台可访问的地址。

<details>
<summary>首次部署双臂仿真服务</summary>

在联网的 Linux 主机上运行[资源准备脚本](benchmarks/deploy/robodojo/install_robodojo_host.sh)。包含场景资源的下载量较大，请预留足够空间。

```bash
bash benchmarks/deploy/robodojo/install_robodojo_host.sh --with-assets
```

将仓库和 `.rua_work/` 挂载到可访问 GPU 的 Isaac Sim 5.1 容器，在容器内的仓库根目录运行[初始化脚本](benchmarks/deploy/robodojo/setup_robodojo_sim_pod.sh)。若资源挂载在别处，在准备与启动时将 `WORK_DIR` 指向对应路径。

```bash
bash benchmarks/deploy/robodojo/setup_robodojo_sim_pod.sh
```

</details>

**终端 A**　在已初始化的仿真环境启动[桥接服务](benchmarks/deploy/robodojo/robodojo_http_bridge.py)。示例让桥接服务和控制台共享同一个回环网络。跨容器运行时请使用可信的私有连接，不要公开桥接端口。

```bash
python3 benchmarks/deploy/robodojo/robodojo_http_bridge.py --host 127.0.0.1 --port 18766 --gpu 0
```

**终端 B**　在控制台环境检查桥接服务。看到 `OK` 后启动双臂演示。

```bash
curl -fsS http://127.0.0.1:18766/health
.venv/bin/python -m benchmarks live \
  --benchmark robodojo --backend http --robodojo-bridge-url http://127.0.0.1:18766 \
  --split smoke --episode-index 1 \
  --model-config benchmarks/registry/gpt-6.1-terra.yaml \
  --reasoning-effort low --port 8773
```

打开 [RoboDojo 控制台](http://localhost:8773)。示例从第二个场景 `align_blocks` 开始，试着输入「让两只机械臂把桌上的积木对齐」。切到左右腕部视角检查夹爪位置。也可以从场景菜单选择 `general_pickup` 练习抓取。

**两个工作台的操作相同。** 点击 **Start voice** 可用语音追加指令，转写完成后新目标生效。**Stop motion** 停止动作并关闭语音，**Clear context** 清空上下文，**Reset scene** 重置仿真场景。[更多控制台、录制和批量评测说明](benchmarks/README.md)

<a id="rua-computer"></a>

## AnyDive RUA ② · 让机械臂用键鼠操作电脑

[观看 ROSWorld 演示](https://drive.google.com/file/d/1ss8_llo8nzX8eKXD6pDH1stv-4O5nuXp/view) · [环境安装](benchmarks/sim/rosworld/README.md#安装环境) · [机械臂与相机配置](benchmarks/sim/rosworld/rosworld.yaml)

ROSWorld 把 Ubuntu 虚拟机的桌面显示在仿真显示器上。你和模型看到同一张四宫格画面，模型根据画面移动机械臂，机械臂碰到模拟鼠标或按下键帽后，虚拟机才收到输入。操作对象是虚拟机里的桌面，你可以通过浏览器控制台下发指令。

### 启动 ROSWorld · 8774

首次运行请先按[安装指南](benchmarks/sim/rosworld/README.md#安装环境)准备 Ubuntu x86-64 主机、支持 RTX 和 Vulkan 的 NVIDIA GPU、Isaac Sim 5.1、QEMU 和 Ubuntu 虚拟机镜像。ROSWorld 资源需单独获取，按指南设置 `ROSWORLD_REPO_URL`。该演示使用自己的 `.runtime/venv` 和配置文件。

在 [rosworld.yaml](benchmarks/sim/rosworld/rosworld.yaml) 中检查 `provider` 以及 `openai.decision_model`、`voice_model`、`transcription_model`。使用本地服务时可按[模型配置说明](benchmarks/sim/rosworld/README.md#模型与已有环境)切换到 `provider: local`。确认接受 NVIDIA 许可后，依次执行环境检查和启动命令。

```bash
cd benchmarks/sim/rosworld
export OMNI_KIT_ACCEPT_EULA=YES
./run.sh --check --config rosworld.yaml
./run.sh --demo --config rosworld.yaml --port 8774
```

打开 [ROSWorld 控制台](http://localhost:8774)，等四宫格画面出现。首次启动可能需要下载扩展并编译着色器。

### 试一次中途改口

1. 选择 **Send** 发送「打开文本编辑器」，或点 **Start voice** 说出指令。观察机械臂移动鼠标以及 Ubuntu 桌面上的光标。
2. 等编辑器获得焦点后，发送「输入三个大写字母 LOL」。
3. 看到 `LO` 时，追加「改成 LOVE，保留前两个字母，只补 VE」。观察机械臂是否调整后续按键，最后检查编辑器中的文字。
4. **Stop motion** 可以中止任务。若键盘或鼠标被推偏，点 **Reset devices** 让机械臂与键鼠归位，光标回到中央，已打开的桌面窗口会保留。

默认机械臂是 Franka 单臂探针 `franka_probe`。要复现视频中的 ARX-X5 双臂操作，先[安装 X5 资源](benchmarks/sim/rosworld/README.md#安装-x5-资源)，再将检查和启动命令中的配置文件换成 [dual.yaml](benchmarks/sim/rosworld/dual.yaml)。另可选择 [双 Franka 灵巧手](benchmarks/sim/rosworld/README.md#选择机械臂)。

## 接口与排查

两个控制台都提供 HTTP 和 WebSocket 接口。以下命令在控制台所在主机执行，修改端口即可切换演示。写入请求的 `Origin` 要与服务地址一致。

```bash
base=http://127.0.0.1:8774
curl -fsS "$base/state"
curl -fsS -H "Origin: $base" -H 'Content-Type: application/json' \
  -d '{"text":"打开文本编辑器"}' "$base/instruction"
```

| 用途 | LIBERO / RoboDojo | ROSWorld |
| --- | --- | --- |
| 检查状态、读取当前画面 | `GET /state`、`GET /eye` | 同左 |
| 连续画面、语音输入 | WebSocket `/frames`、`/voice` | 同左 |
| 中止动作 | `POST /stop` | `POST /instruction`，正文为 `{"text":""}` |
| 清空上下文 | `POST /clear` | 同左 |
| 重置 | `POST /reset` 重置场景，可传 `{"episode_index":0}` | `POST /reset` 让键鼠和机械臂归位 |

- **有页面但没有画面**　查看 `/state` 的 `status` 和 `frame_seq`。帧号持续增加表示有新画面。RoboDojo 先查桥接服务的 `/health`，ROSWorld 先查 `./run.sh --check` 的输出。
- **自己接入画面流**　连接 `/frames` 后，每收到一帧二进制 JPEG 就回发文本 `next`，服务才会发送下一帧。WebSocket 同样需要匹配的 `Origin`。
- **文字可用、语音不可用**　先检查浏览器麦克风权限和模型配置。`/voice` 需要服务端实时语音支持，使用浏览器语音识别时由浏览器完成转写。云端演示会将指令和仿真画面发送给配置的模型服务，开启云端语音还会发送音频。

## 不启动仿真器也能做的检查

在仓库根目录使用上面创建的 `.venv`。第一条命令用模拟环境验证工作台的控制台和协议，第二条通过本机模拟模型验证 ROSWorld 的画面、动作下发和中途停止。两者都不需要真实 API 密钥，完整演示仍需对应的仿真资源。

```bash
.venv/bin/python -B -m unittest discover -s benchmarks/tests -q
.venv/bin/python -B benchmarks/sim/rosworld/check_stream.py
```

## 开发计划

<div align="center">
<table>
  <tr>
    <td align="center" width="25%">
      <img src="https://cdn.simpleicons.org/apple/808890" width="36" height="36" alt=""><br>
      <strong>macOS</strong><br>
      <sub>✓ 已发布</sub><br>
      <a href="https://github.com/jd-opensource/AnyDive/releases/download/macos-v0.1.0-preview.5/AnyDive-mac-arm64.dmg">Apple 芯片版安装包</a>
    </td>
    <td align="center" width="25%">
      <img src="https://cdn.jsdelivr.net/gh/devicons/devicon@v2.17.0/icons/android/android-original.svg" width="36" height="36" alt=""><br>
      <strong>Mobile</strong><br>
      <sub>Android 13+ · Mac 本地后端</sub><br>
      <a href="mobile_anydive/PHONE.md">Android 真机指南</a>
    </td>
    <td align="center" width="25%">
      <img src="https://cdn.jsdelivr.net/gh/devicons/devicon@v2.17.0/icons/windows11/windows11-original.svg" width="36" height="36" alt=""><br>
      <strong>Windows</strong><br>
      <sub>预览版已发布</sub><br>
      <a href="https://github.com/jd-opensource/AnyDive/releases/tag/windows-v0.1.0-preview.7">Windows 11 x64 预览版</a>
    </td>
    <td align="center" width="25%">
      <img src="https://cdn.jsdelivr.net/gh/devicons/devicon@v2.17.0/icons/linux/linux-original.svg" width="36" height="36" alt=""><br>
      <strong>Linux</strong><br>
      <sub>◷ 即将推出</sub><br>
      <a href="anydive/docs/linux.md">从源码构建</a>
    </td>
  </tr>
  <tr>
    <td colspan="4" align="center">
      <strong>🎙️ 全双工语音模型</strong><br>
      我们正在开发一款能边说边听的模型，让你像演示中那样，随时打断机器人、调整指令。
    </td>
  </tr>
</table>
</div>

<h2 id="community">微信交流群</h2>

<p>微信扫码加入 AnyDive 交流群。1、2 群二维码在 2026 年 12 月 24 日前有效，3 群在 12 月 27 日前有效。</p>

<p align="center">
  <a href="docs/media/anydive-wechat-group.jpg"><img src="docs/media/anydive-wechat-group.jpg" width="258" alt="AnyDive 交流群 1 微信入群二维码"></a>
  <a href="docs/media/anydive-wechat-group-2.jpg"><img src="docs/media/anydive-wechat-group-2.jpg" width="258" alt="AnyDive 交流群 2 微信入群二维码"></a>
  <a href="docs/media/anydive-wechat-group-3.jpg"><img src="docs/media/anydive-wechat-group-3.jpg" width="265" alt="AnyDive 交流群 3 微信入群二维码"></a>
</p>

## Star 趋势

<p align="center">
  <a href="https://www.star-history.com/?repos=jd-opensource%2FAnyDive&amp;type=date">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=jd-opensource/AnyDive&amp;type=date&amp;theme=dark">
      <img src="https://api.star-history.com/chart?repos=jd-opensource/AnyDive&amp;type=date" alt="AnyDive 在 GitHub 上的累计 Star 数量变化" width="800">
    </picture>
  </a>
</p>

## 致谢

感谢 [OpenSky](https://github.com/saadkamal/opensky) 和 [Freefall](https://github.com/walidboulanouar/freefall) 的作者与贡献者开源并分享他们的工作。

## 开发与许可

[AnyDive 桌面源码](anydive/) · [Android 远程设备控制](mobile_anydive/README.md) · [Android 真机控制](mobile_anydive/PHONE.md) · [仿真评测与评分](benchmarks/README.md) · [桌面端许可](anydive/LICENSE) · [第三方组件](anydive/NOTICE_zh.md) · [仿真资源声明](benchmarks/NOTICE)

## 贡献者

**JoyAI Team**

*贡献者按姓氏的英文字母顺序排列。*

Wenzheng Chang<sup>1,5</sup>、Shuai Dong<sup>1,2,3</sup>、Caoyuan Ma<sup>1,7</sup>、Wenqi Shao<sup>1</sup>（Lead）、Haiyuan Wan<sup>1,4</sup>、Jiaqi Wang<sup>1</sup>、Xuehui Wang<sup>1</sup>、Taiqiang Wu<sup>1,8</sup>、Ji Zhao<sup>1,2,6</sup>、Yongfu Zhu<sup>1</sup>

<sup>1</sup> 京东 · <sup>2</sup> 上海创智学院 · <sup>3</sup> 复旦大学 · <sup>4</sup> 清华大学 · <sup>5</sup> 上海交通大学 · <sup>6</sup> 中国科学技术大学 · <sup>7</sup> 东京大学 · <sup>8</sup> 香港大学

通讯邮箱：weqish@gmail.com（Wenqi Shao）

感谢每一位为 AnyDive 编写代码、参与测试和完善文档的朋友。 [查看全部贡献者](https://github.com/jd-opensource/AnyDive/graphs/contributors)

<!-- contributors:start -->
<table>
  <tr>
    <td align="center"><a href="https://github.com/XD111ds"><img src="https://github.com/XD111ds.png?size=128" width="64" height="64" alt="XD111ds"><br><sub><b>XD111ds</b></sub></a></td>
    <td align="center"><a href="https://github.com/AmberHeart"><img src="https://github.com/AmberHeart.png?size=128" width="64" height="64" alt="AmberHeart"><br><sub><b>AmberHeart</b></sub></a></td>
    <td align="center"><a href="https://github.com/haiyuanwan"><img src="https://github.com/haiyuanwan.png?size=128" width="64" height="64" alt="haiyuanwan"><br><sub><b>haiyuanwan</b></sub></a></td>
    <td align="center"><a href="https://github.com/Miles629"><img src="https://github.com/Miles629.png?size=128" width="64" height="64" alt="Miles629"><br><sub><b>Miles629</b></sub></a></td>
    <td align="center"><a href="https://github.com/JjjjjZzz"><img src="https://github.com/JjjjjZzz.png?size=128" width="64" height="64" alt="JjjjjZzz"><br><sub><b>JjjjjZzz</b></sub></a></td>
    <td align="center"><a href="https://github.com/Nommie00"><img src="https://github.com/Nommie00.png?size=128" width="64" height="64" alt="Nommie00"><br><sub><b>Nommie00</b></sub></a></td>
    <td align="center"><a href="https://github.com/wqshao126"><img src="https://github.com/wqshao126.png?size=128" width="64" height="64" alt="wqshao126"><br><sub><b>wqshao126</b></sub></a></td>
    <td align="center"><a href="https://github.com/huiserwang"><img src="https://github.com/huiserwang.png?size=128" width="64" height="64" alt="huiserwang"><br><sub><b>huiserwang</b></sub></a></td>
  </tr>
  <tr>
    <td align="center"><a href="https://github.com/Egbertjing"><img src="https://github.com/Egbertjing.png?size=128" width="64" height="64" alt="Egbertjing"><br><sub><b>Egbertjing</b></sub></a></td>
    <td align="center"><a href="https://github.com/jiahe7ay"><img src="https://github.com/jiahe7ay.png?size=128" width="64" height="64" alt="jiahe7ay"><br><sub><b>jiahe7ay</b></sub></a></td>
    <td align="center"><a href="https://github.com/YujieChen8888"><img src="https://github.com/YujieChen8888.png?size=128" width="64" height="64" alt="YujieChen8888"><br><sub><b>YujieChen8888</b></sub></a></td>
    <td align="center"><a href="https://github.com/helloLeila"><img src="https://github.com/helloLeila.png?size=128" width="64" height="64" alt="helloLeila"><br><sub><b>helloLeila</b></sub></a></td>
    <td align="center"><a href="https://github.com/wangxf1987"><img src="https://github.com/wangxf1987.png?size=128" width="64" height="64" alt="wangxf1987"><br><sub><b>wangxf1987</b></sub></a></td>
    <td align="center"><a href="https://github.com/wutaiqiang"><img src="https://github.com/wutaiqiang.png?size=128" width="64" height="64" alt="wutaiqiang"><br><sub><b>wutaiqiang</b></sub></a></td>
  </tr>
</table>
<!-- contributors:end -->
