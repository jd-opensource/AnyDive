<p align="center">
  <a href="README.md">English</a>&nbsp;·
  <a href="README_zh.md">简体中文</a>&nbsp;·
  <a href="README_ja.md">日本語</a>&nbsp;·
  <strong>한국어</strong>&nbsp;·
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
  <sub><strong>Joy Future Academy</strong> 프로젝트</sub>
</p>

<p align="center">
  <a href="https://github.com/jd-opensource/AnyDive/releases" title="설치 파일과 체크섬 파일을 포함한 모든 GitHub 릴리스 파일의 누적 다운로드 수"><img src="https://img.shields.io/github/downloads/jd-opensource/AnyDive/total?label=%EB%A6%B4%EB%A6%AC%EC%8A%A4%20%EB%8B%A4%EC%9A%B4%EB%A1%9C%EB%93%9C%20%EC%88%98&amp;logo=github&amp;logoColor=white&amp;labelColor=151C2C&amp;color=3454F5" alt="릴리스 다운로드 수"></a>
</p>

<p align="center">
  <strong>Any OS. Any device. CUA and RUA. One unified framework.</strong><br>
  음성으로 컴퓨터와 로봇을 실시간으로 제어하세요. 언제든 작업을 멈추고 지시를 바꾸거나 다시 이어갈 수 있습니다.
</p>

<p align="center">
  <a href="https://github.com/jd-opensource/AnyDive/releases/download/macos-v0.1.0-preview.5/AnyDive-mac-arm64.dmg"><img src="https://img.shields.io/badge/macOS%EC%9A%A9%20%EB%8B%A4%EC%9A%B4%EB%A1%9C%EB%93%9C-151C2C?style=for-the-badge&amp;logo=apple&amp;logoColor=white" alt="macOS용 AnyDive 다운로드"></a>
  <a href="https://github.com/jd-opensource/AnyDive/releases/download/windows-v0.1.0-preview.4/AnyDive-0.1.0-preview.4-win-x64-Setup.exe"><img src="https://img.shields.io/badge/Windows%20x64%20%EB%AF%B8%EB%A6%AC%20%EB%B3%B4%EA%B8%B0-2458B5?style=for-the-badge&amp;logoColor=white" alt="Windows x64 미리 보기 버전 다운로드"></a>
  <a href="https://github.com/jd-opensource/AnyDive/releases/download/android-v0.1.16-preview.1/AnyDive-0.1.16-android.apk"><img src="https://img.shields.io/badge/Android%20APK%20%EB%AF%B8%EB%A6%AC%20%EB%B3%B4%EA%B8%B0-14764A?style=for-the-badge&amp;logo=android&amp;logoColor=white" alt="Android 미리 보기 버전 APK 다운로드"></a>
  <a href="#rua-setup"><img src="https://img.shields.io/badge/%EB%A1%9C%EB%B4%87%20%EB%8D%B0%EB%AA%A8-3454F5?style=for-the-badge" alt="로봇 데모 체험하기"></a>
  <a href="#community"><img src="https://img.shields.io/badge/WeChat%20%EA%B7%B8%EB%A3%B9-1F7853?style=for-the-badge&amp;logo=wechat&amp;logoColor=white" alt="AnyDive WeChat 그룹 참여하기"></a>
</p>

https://github.com/user-attachments/assets/124c2957-7669-4ac8-a769-6c9ccf7e65ea

[AnyDive 소개 영상](docs/media/AnyDive-Full.mp4) · [키보드를 조작하는 로봇](https://drive.google.com/file/d/1ss8_llo8nzX8eKXD6pDH1stv-4O5nuXp/view) · [macOS 미리 보기 5 릴리스](https://github.com/jd-opensource/AnyDive/releases/tag/macos-v0.1.0-preview.5) · [Mac 설치 파일 검증](artifacts/anydive-macos-arm64/README.md#en)

## 기능 비교

| 기능 | OpenSky | Freefall | **AnyDive** |
| :--- | :---: | :---: | :---: |
| 실시간 음성 제어 | ✅ | ✅ | **✅** |
| 동작 명령을 받는 대로 순차 실행 | ✅ | ✅ | **✅** |
| 기기에서 발화를 감지하는 즉시 다음 입력 보류 | ❌ | ❌ | **✅** |
| 타이핑이 중단되면 이미 입력한 문자 기록 | ❌ | ❌ | **✅** |
| 작업 중 읽기 전용 질문을 한 뒤 원래 작업 재개 | ❌ | ❌ | **✅** |
| AndroidWorld를 통한 Android 기기 원격 제어 | ❌ | ❌ | **✅** |
| 로봇 팔 한 개 또는 두 개로 시뮬레이션 진행 · LIBERO 및 RoboDojo | ❌ | ❌ | **✅** |
| 로봇이 움직이는 도중에 동작 재계획 | ❌ | ❌ | **✅** |
| 가상 로봇을 통한 컴퓨터 조작 · ROSWorld | ❌ | ❌ | **✅** |
| 로봇 동작 궤적 평가 및 채점 | ❌ | ❌ | **✅** |

<sub>✅ 지원　·　❌ 비교한 버전에서 동등한 기능을 확인하지 못함</sub>

## 시작하기

AnyDive는 **컴퓨터 조작 에이전트**(Computer-Use Agent, CUA)와 **로봇 제어 에이전트**(Robot-Use Agent, RUA)를 하나의 프레임워크로 통합합니다. 에이전트가 여러 앱을 직접 조작하거나 로봇을 통해 키보드를 사용할 때, 음성이나 텍스트로 진행 중인 작업의 방향을 바꿀 수 있습니다.

| 원하는 작업 | 시작 가이드 | 필요한 환경 |
| --- | --- | --- |
| **실시간 음성으로 컴퓨터 제어**. 간단한 명령부터 여러 앱을 넘나드는 작업까지 지원합니다. | [macOS 설정](#anydive-macos) · [Windows 미리 보기](https://github.com/jd-opensource/AnyDive/releases/tag/windows-v0.1.0-preview.4) | Apple Silicon 탑재 Mac 또는 Windows 11 x64 |
| **음성이나 텍스트로 Android 스마트폰 제어** | [Android 미리 보기](https://github.com/jd-opensource/AnyDive/releases/tag/android-v0.1.16-preview.1) · [Mac 설정 및 페어링](mobile_anydive/PHONE_EN.md) | Android 13 이상 스마트폰과 Mac |
| **음성으로 가상 로봇 제어**. 한 팔이나 두 팔로 물체에 접근해 집고 옮깁니다. | [RUA ① · LIBERO 및 RoboDojo](#rua-manipulation) | Linux 시뮬레이션 호스트와 브라우저 |
| **로봇으로 컴퓨터 조작**. 가상 마우스와 키보드를 사용하는 중에도 지시를 바꿀 수 있습니다. | [RUA ② · ROSWorld](#rua-computer) | NVIDIA GPU 서버와 브라우저 |

데스크톱 앱은 Apple Silicon 탑재 Mac용으로 제공되며 Windows 11 x64에서는 미리 보기 버전을 사용할 수 있습니다. RUA 데모는 시뮬레이션 호스트에서 실행하고 브라우저에서 제어합니다.

<a id="anydive-android"></a>

## Android용 AnyDive

1. [Android 미리 보기](https://github.com/jd-opensource/AnyDive/releases/tag/android-v0.1.16-preview.1)에서 APK와 `SHA256SUMS.txt` 파일을 다운로드합니다. 체크섬을 확인한 뒤 Android 13 이상의 테스트용 스마트폰에 APK를 설치합니다.
2. [스마트폰 설정 가이드](mobile_anydive/PHONE_EN.md)에 따라 Mac에서 해당 버전의 백엔드를 실행합니다. 두 기기를 신뢰할 수 있는 동일한 LAN에 연결하고 Mac에서 생성한 문자열로 페어링합니다.
3. 먼저 읽기 전용 모드에서 “이 화면을 설명해 줘”라고 요청합니다. 제어를 켜면 여러 앱에서 제스처를 수행하고 메시지를 보낼 수 있습니다. Mac은 스크린샷과 지시 내용을 OpenAI로 전달하며, 마이크를 사용할 때는 음성도 전송합니다.

<a id="anydive-windows"></a>

## Windows용 AnyDive

1. **Releases**에서 Windows x64 미리 보기 버전을 열고 파일 이름이 `-win-x64-Setup.exe`로 끝나는 설치 파일을 다운로드합니다. 미리 보기 버전은 서명되지 않아 Windows에서 게시자 경고를 표시할 수 있습니다. 실행하기 전에 파일의 SHA-256 해시를 릴리스에 게시된 값과 대조한 후 현재 계정에 설치합니다.
2. **Ctrl + Space**로 플로팅 바를 열고 **Settings → Connection**에서 비전 모델을 설정합니다. 작업을 제출하면 선택한 화면이 제공업체로 전송되며 클릭, 입력, 전송, 삭제가 즉시 실행될 수 있습니다.
3. 빈 문서를 열고 **Entire desktop**에서 해당 창을 선택합니다. “Sample을 입력하고 결과를 확인해 줘”라고 요청합니다. 작업 방향을 바꾸려면 수정 사항을 입력하고 **Enter**를 누릅니다. **Esc**로 일시 정지하고 “continue”를 입력하면 재개됩니다.

마이크 설정, 화면 캡처 범위, 빌드 방법은 [Windows 가이드](anydive/docs/windows.md)를 참조하세요.

<a id="anydive-macos"></a>

## Mac용 AnyDive

1. [Apple Silicon용 macOS 미리 보기 5](https://github.com/jd-opensource/AnyDive/releases/download/macos-v0.1.0-preview.5/AnyDive-mac-arm64.dmg)와 [해당 SHA-256 파일](https://github.com/jd-opensource/AnyDive/releases/download/macos-v0.1.0-preview.5/AnyDive-mac-arm64.dmg.sha256)을 다운로드합니다. [설치 파일을 검증](artifacts/anydive-macos-arm64/README.md#en)하고 디스크 이미지를 연 뒤 **AnyDive**를 **응용 프로그램** 폴더로 드래그합니다. 이 개발 빌드에는 애드혹 서명이 적용되어 있으며 Apple 공증을 받지 않았습니다. 업데이트 후 macOS가 권한을 다시 요청할 수 있습니다.
2. **Settings → Connection**을 열고 **Pilot · Vision & voice**를 선택해 비전 및 음성 서비스 제공업체를 따로 설정합니다. 비전 모델은 이미지 입력과 도구 호출을 지원해야 합니다. 음성을 끄고 명령을 직접 입력해도 됩니다. OpenAI API를 사용하려면 **OpenAI-compatible API**를 선택하고 기본 URL에 `https://api.openai.com/v1`을 입력한 뒤 API 키와 사용 가능한 비전 모델 ID를 입력합니다. **Save changes**를 누릅니다. 화면 언어를 중국어 간체로 바꾸려면 **Preferences → Interface language**로 이동합니다.
3. **Permissions**에서 화면을 읽을 수 있도록 **Screen capture**를, 키보드와 마우스를 사용할 수 있도록 **Accessibility**를 허용합니다. **Recheck**를 누릅니다. 마이크 권한은 음성 명령을 사용할 때만 필요합니다.
4. 플로팅 바에서 **Vision**을 켭니다. **Preview**에서 계획을 확인하고 **Control**로 전환해 실행합니다. “계산기를 열고 37에 16을 곱해 줘”라고 지시합니다. 결과는 **592**입니다.
5. 음성으로 지시하려면 **Voice input**에서 **Apple Speech** 또는 Realtime을 지원하는 제공업체를 선택합니다. Apple Speech의 경우 언어를 선택하고 사용 가능 여부를 확인한 뒤 요청이 뜨면 음성 인식을 허용합니다. 마이크를 눌러 말하세요.
6. Pilot이 어떤 항목을 뜻하는지 물으면 말하거나 입력하거나 답변을 선택합니다. Pilot은 화면을 다시 캡처한 후 작업을 이어갑니다. 스피커 버튼을 눌러 음성 안내를 켜고 도중에 “제목만 읽어 줘”라고 말해 보세요. 반향 제거를 사용할 수 없다면 말하기 전에 스피커를 눌러 재생을 멈춥니다. `Esc`를 한 번 누르면 작업이 일시 정지되고 1초 안에 다시 누르면 세션이 끝납니다. 이미 실행한 동작은 그대로 유지됩니다.
7. **맥박 모양 버튼**은 기본적으로 켜져 있습니다. 플로팅 바가 숨겨지면 Mac 메뉴 막대에 현재 작업 단계와 경과 시간이 표시됩니다. **Listening**은 마이크가 지시를 기다리는 상태입니다. 이 표시는 맥박 모양 버튼이나 AnyDive 메뉴에서 켜고 끌 수 있습니다.

기본적으로 Pilot은 최대 50개 작업의 지시, 동작, 응답을 로컬에 저장합니다. **Settings → History**에서 기록을 일시 중지하거나 세션 문맥을 초기화하거나 저장된 기록을 삭제할 수 있습니다. 첫마디에서 실행할 앱이 명확하면 말이 끝나기 전에 지원되는 앱이 열릴 수 있습니다. 이 기능은 Connection 설정에서 끌 수 있습니다.

Apple Speech는 Mac에서 음성을 텍스트로 변환합니다. 클라우드 음성 서비스를 선택하면 마이크 오디오가 해당 제공업체로 전송됩니다. 작업 모델에는 음성 인식 결과를 포함한 지시와 필요한 스크린샷이 전송됩니다. 세션이 시작되면 Pilot이 감지한 Spotlight, Raycast, 입력 소스 전환용 단축키와 AnyDive가 예약한 키도 공유합니다. 먼저 민감한 정보가 없는 화면에서 사용해 보세요. [데스크톱 설정 및 소스 빌드](anydive/README.md)도 참고하세요.

<a id="rua-setup"></a>

## AnyDive RUA 데모 설정

시뮬레이션 호스트에 이 브랜치를 복제합니다. 다음 명령은 Git LFS에 저장된 Mac 설치 파일과 데모 동영상을 건너뜁니다. 각 터미널에서 저장소 루트로 이동한 후 시작합니다.

```bash
GIT_LFS_SKIP_SMUDGE=1 git clone --single-branch --branch main https://github.com/jd-opensource/AnyDive.git AnyDive
cd AnyDive
```

- **모델 액세스** — 서버 터미널에 `OPENAI_API_KEY`를 설정하거나 호스트에 있는 키 파일의 경로를 `ANYDIVE_KEY_FILE`에 지정합니다. 데모마다 별도의 모델 설정을 읽으므로 각 데모에서 인증 정보에 접근할 수 있어야 합니다. 계정에서 설정한 모델 ID를 사용할 수 있는지도 확인하세요.
- **브라우저** — Chrome 또는 Edge를 사용합니다. 세 페이지를 동시에 열 수 있도록 예제에서는 `8772`, `8773`, `8774` 포트를 사용합니다. 원격 호스트라면 VS Code에서 필요한 포트를 전달하거나 로컬 컴퓨터에서 아래 명령을 실행합니다. `user@host`를 SSH 접속 대상으로 바꾸고 터널은 열린 상태로 유지합니다.

```bash
ssh -N -L 8772:127.0.0.1:8772 -L 8773:127.0.0.1:8773 -L 8774:127.0.0.1:8774 user@host
```

<a id="rua-manipulation"></a>

## AnyDive RUA ① · 물체를 집어 옮기기

LIBERO와 RoboDojo는 `benchmarks live` 콘솔을 함께 사용합니다. 콘솔을 실행할 Linux 호스트에 Python 3.11 환경을 만든 뒤 시뮬레이터를 선택합니다. 로봇 팔 하나로 먼저 실습하려면 LIBERO 절차만 따르면 됩니다.

```bash
python3.11 -m venv .venv
.venv/bin/python -m pip install -r requirements-test.txt
.venv/bin/python -m benchmarks list
```

예제는 [이 비전 모델 설정](benchmarks/registry/gpt-6.1-terra.yaml)을 사용합니다. [다른 설정](benchmarks/registry/)을 선택하거나 `--model-config`와 해당 경로 대신 `--base-url`과 `--model`을 지정할 수 있습니다. 음성 모델과 전사 모델은 각각 `--voice-model`과 `--transcription-model`로 선택합니다. 제공업체에서 비전 기능만 지원한다면 `--no-realtime-voice`를 추가해 브라우저의 음성 인식을 사용합니다.

### LIBERO · 로봇 팔 한 개 · 8772

LIBERO는 Mesa를 사용하면 CPU에서도 실행할 수 있습니다. Linux에서 Bash 4.4 이상으로 [설치 프로그램](benchmarks/deploy/libero/install_libero.sh)을 실행합니다. `.rua_work/` 아래에 격리된 시뮬레이터 환경을 만들고 정상적으로 시작되는지 확인합니다.

```bash
bash benchmarks/deploy/libero/install_libero.sh
```

```bash
.venv/bin/python -m benchmarks live \
  --benchmark libero --split smoke --episode-index 0 \
  --model-config benchmarks/registry/gpt-6.1-terra.yaml \
  --reasoning-effort low --port 8772
```

[LIBERO 콘솔](http://localhost:8772)을 엽니다. 테이블과 손목 카메라 영상이 보이면 **Use scene goal**을 누른 뒤 **Send**를 누릅니다. 팔이 움직이는 동안 “물체 바로 위에서 멈춰. 아직 집지 마”라고 말하거나 입력합니다. 손목 카메라로 팔이 멈춘 위치를 확인하세요.

### RoboDojo · 로봇 팔 두 개 · 8773

RoboDojo에는 NVIDIA GPU와 Isaac Sim 5.1이 필요합니다. 이미 신뢰할 수 있는 HTTP 브리지가 있다면 터미널 B 단계로 이동해 콘솔에서 연결할 수 있는 브리지 주소를 사용하세요.

<details>
<summary>로봇 팔 두 개를 사용하는 시뮬레이터의 초기 설정</summary>

인터넷에 연결된 Linux 호스트에서 [에셋 설치 프로그램](benchmarks/deploy/robodojo/install_robodojo_host.sh)을 실행합니다. 장면 에셋을 저장할 디스크 공간을 충분히 확보하세요.

```bash
bash benchmarks/deploy/robodojo/install_robodojo_host.sh --with-assets
```

GPU에 접근할 수 있는 Isaac Sim 5.1 컨테이너에 저장소와 `.rua_work/`를 마운트합니다. 컨테이너 안의 저장소 루트에서 [설정 스크립트](benchmarks/deploy/robodojo/setup_robodojo_sim_pod.sh)를 실행합니다. 다른 위치에 에셋을 마운트했다면 설정할 때와 실행할 때 모두 `WORK_DIR`을 해당 위치로 지정합니다.

```bash
bash benchmarks/deploy/robodojo/setup_robodojo_sim_pod.sh
```

</details>

**터미널 A** — 시뮬레이터 환경에서 [HTTP 브리지](benchmarks/deploy/robodojo/robodojo_http_bridge.py)를 시작합니다. 이 예제에서는 브리지와 콘솔이 루프백 인터페이스를 공유합니다. 서로 다른 컨테이너에서 실행한다면 신뢰할 수 있는 사설 네트워크를 사용하고 브리지 포트를 외부에 공개하지 마세요.

```bash
python3 benchmarks/deploy/robodojo/robodojo_http_bridge.py --host 127.0.0.1 --port 18766 --gpu 0
```

**터미널 B** — 콘솔 환경에서 브리지 상태를 확인합니다. `OK`가 반환되면 데모를 시작합니다.

```bash
curl -fsS http://127.0.0.1:18766/health
.venv/bin/python -m benchmarks live \
  --benchmark robodojo --backend http --robodojo-bridge-url http://127.0.0.1:18766 \
  --split smoke --episode-index 1 \
  --model-config benchmarks/registry/gpt-6.1-terra.yaml \
  --reasoning-effort low --port 8773
```

[RoboDojo 콘솔](http://localhost:8773)을 엽니다. 예제는 두 번째 장면인 `align_blocks`에서 시작합니다. “두 팔을 사용해서 테이블 위 블록을 한 줄로 정렬해 줘”라고 지시합니다. 왼쪽과 오른쪽 손목 카메라를 번갈아 보며 그리퍼를 확인합니다. 물체 집기를 연습하려면 장면 메뉴에서 `general_pickup`을 선택합니다.

**두 테이블 작업 데모의 조작법은 같습니다.** **Start voice**를 눌러 지시를 추가하면 음성이 텍스트로 변환된 뒤 새 목표가 적용됩니다. **Stop motion**은 움직임과 음성 입력을 멈추고, **Clear context**는 대화 내용을 지우고, **Reset scene**은 시뮬레이션을 초기화합니다. [콘솔 조작, 녹화 및 일괄 평가](benchmarks/README.md)를 참조하세요.

<a id="rua-computer"></a>

## AnyDive RUA ② · 로봇으로 키보드와 마우스 조작하기

[ROSWorld 데모 보기](https://drive.google.com/file/d/1ss8_llo8nzX8eKXD6pDH1stv-4O5nuXp/view) · [설치](benchmarks/sim/rosworld/README.md#installation) · [로봇 및 카메라 설정](benchmarks/sim/rosworld/rosworld.yaml)

ROSWorld는 시뮬레이션된 모니터에 Ubuntu 가상 머신 화면을 표시합니다. 사용자와 모델은 네 대의 카메라가 보내는 동일한 영상을 봅니다. 모델은 영상을 보고 로봇 팔을 움직입니다. 팔이 가상 마우스를 움직이거나 키를 누르면 가상 머신에 입력이 전달됩니다. 브라우저 콘솔에서 데모를 조작할 수 있습니다.

### ROSWorld 시작 · 8774

[설치 가이드](benchmarks/sim/rosworld/README.md#installation)에 따라 x86-64 Ubuntu 호스트, RTX와 Vulkan을 지원하는 NVIDIA GPU, Isaac Sim 5.1, QEMU, Ubuntu 가상 머신 이미지를 준비합니다. ROSWorld 에셋은 별도로 구하고 가이드에 따라 `ROSWORLD_REPO_URL`을 설정합니다. 이 데모는 전용 `.runtime/venv`와 설정 파일을 사용합니다.

[rosworld.yaml](benchmarks/sim/rosworld/rosworld.yaml)에서 `provider`, `openai.decision_model`, `voice_model`, `transcription_model`을 확인합니다. 로컬 모델을 사용한다면 [설정 가이드](benchmarks/sim/rosworld/README.md#models-and-existing-installations)에 따라 `provider: local`을 설정합니다. NVIDIA 라이선스에 동의하는 경우 사전 점검을 실행하고 데모를 시작합니다.

```bash
cd benchmarks/sim/rosworld
export OMNI_KIT_ACCEPT_EULA=YES
./run.sh --check --config rosworld.yaml
./run.sh --demo --config rosworld.yaml --port 8774
```

[ROSWorld 콘솔](http://localhost:8774)을 열고 네 대의 카메라 영상이 나타날 때까지 기다립니다. 처음 실행할 때는 Isaac Sim이 확장 기능을 다운로드하고 셰이더를 컴파일하므로 시간이 걸릴 수 있습니다.

### 로봇이 입력하는 도중에 지시 바꾸기

1. “텍스트 편집기를 열어 줘”라고 입력하고 **Send**를 누르거나 **Start voice**를 누르고 같은 내용을 말합니다. 팔이 마우스를 움직일 때 Ubuntu 바탕 화면에서 포인터를 따라가 보세요.
2. 편집기에 포커스가 맞춰지면 “대문자로 LOL을 입력해 줘”라고 지시합니다.
3. `LO`가 보이자마자 “LOVE로 바꿔 줘. 처음 두 글자는 그대로 두고 VE만 추가해”라고 말합니다. 로봇이 다음에 어떤 키를 누르는지 보고 최종 결과를 확인하세요.
4. **Stop motion**을 누르면 작업이 중단됩니다. 키보드나 마우스가 원래 위치에서 벗어났다면 **Reset devices**를 누릅니다. 팔과 입력 장치는 시작 위치로, 포인터는 화면 중앙으로 돌아갑니다. 열려 있는 창은 그대로 유지됩니다.

기본 로봇은 프로브가 달린 Franka 팔 하나(`franka_probe`)입니다. ROSWorld 영상의 ARX-X5 팔 두 개를 사용하려면 [X5 에셋을 설치](benchmarks/sim/rosworld/README.md#x5-setup)한 뒤 점검과 실행 명령 모두에서 [dual.yaml](benchmarks/sim/rosworld/dual.yaml)을 사용합니다. [다관절 로봇 손이 달린 Franka 팔 두 개를 선택](benchmarks/sim/rosworld/README.md#choose-a-robot)할 수도 있습니다.

## API 및 문제 해결

두 콘솔은 HTTP 및 WebSocket 엔드포인트를 제공합니다. 콘솔 호스트에서 다음 명령을 실행하고 데모에 따라 포트를 변경합니다. 쓰기 요청의 `Origin` 헤더는 서버 주소와 일치해야 합니다.

```bash
base=http://127.0.0.1:8774
curl -fsS "$base/state"
curl -fsS -H "Origin: $base" -H 'Content-Type: application/json' \
  -d '{"text":"Open a text editor"}' "$base/instruction"
```

| 작업 | LIBERO / RoboDojo | ROSWorld |
| --- | --- | --- |
| 상태와 현재 이미지 읽기 | `GET /state`, `GET /eye` | 왼쪽과 동일 |
| 프레임 및 음성 스트리밍 | WebSocket `/frames`, `/voice` | 왼쪽과 동일 |
| 동작 중지 | `POST /stop` | `POST /instruction`에 `{"text":""}` 전송 |
| 문맥 지우기 | `POST /clear` | 왼쪽과 동일 |
| 초기화 | `POST /reset`으로 장면 초기화. 선택적으로 `{"episode_index":0}` 지정 | `POST /reset`으로 로봇과 입력 장치를 시작 위치로 복귀 |

- **콘솔은 열리지만 영상이 보이지 않습니다.** `/state`에서 `status`와 `frame_seq`를 확인합니다. 프레임 번호가 커지면 새 이미지가 들어오고 있는 것입니다. RoboDojo에서는 브리지의 `/health` 엔드포인트를, ROSWorld에서는 `./run.sh --check`의 출력을 확인합니다.
- **첫 프레임이 나온 후 스트림이 멈춥니다.** 직접 만든 클라이언트로 `/frames`에 연결할 경우 바이너리 JPEG를 받을 때마다 `next`라는 텍스트를 보내 다음 프레임을 요청합니다. WebSocket에서도 `Origin`이 일치해야 합니다.
- **텍스트는 되지만 음성 입력이 작동하지 않습니다.** 브라우저의 마이크 권한과 모델 설정을 확인합니다. `/voice`를 사용하려면 서버가 실시간 오디오를 지원해야 합니다. 브라우저 음성 인식을 사용하면 브라우저가 전사를 처리합니다. 클라우드 데모에서는 설정된 제공업체로 명령과 시뮬레이션 이미지가 전송되며, 클라우드 음성을 켜면 오디오도 전송됩니다.

## 시뮬레이터 없이 검사 실행하기

저장소 루트에서 앞서 만든 `.venv`를 사용합니다. 첫 번째 명령은 모의 백엔드로 테이블 작업 콘솔과 프로토콜을 테스트합니다. 두 번째 명령은 로컬 모의 모델로 ROSWorld의 프레임 스트리밍, 동작 전달 및 중단 기능을 확인합니다. 두 검사 모두 API 키가 필요하지 않습니다. 전체 데모를 실행하려면 해당 시뮬레이션 에셋이 필요합니다.

```bash
.venv/bin/python -B -m unittest discover -s benchmarks/tests -q
.venv/bin/python -B benchmarks/sim/rosworld/check_stream.py
```

## 로드맵

<div align="center">
<table>
  <tr>
    <td align="center" width="25%">
      <img src="https://cdn.simpleicons.org/apple/808890" width="36" height="36" alt=""><br>
      <strong>macOS</strong><br>
      <sub>✓ 사용 가능</sub><br>
      <a href="https://github.com/jd-opensource/AnyDive/releases/download/macos-v0.1.0-preview.5/AnyDive-mac-arm64.dmg">Apple Silicon용 설치 파일</a>
    </td>
    <td align="center" width="25%">
      <img src="https://cdn.jsdelivr.net/gh/devicons/devicon@v2.17.0/icons/android/android-original.svg" width="36" height="36" alt=""><br>
      <strong>모바일</strong><br>
      <sub>Android 13 이상 · Mac 백엔드</sub><br>
      <a href="mobile_anydive/PHONE_EN.md">Android 스마트폰 설정</a>
    </td>
    <td align="center" width="25%">
      <img src="https://cdn.jsdelivr.net/gh/devicons/devicon@v2.17.0/icons/windows11/windows11-original.svg" width="36" height="36" alt=""><br>
      <strong>Windows</strong><br>
      <sub>미리 보기 버전 제공</sub><br>
      <a href="https://github.com/jd-opensource/AnyDive/releases/tag/windows-v0.1.0-preview.4">Windows 11 x64 미리 보기</a>
    </td>
    <td align="center" width="25%">
      <img src="https://cdn.jsdelivr.net/gh/devicons/devicon@v2.17.0/icons/linux/linux-original.svg" width="36" height="36" alt=""><br>
      <strong>Linux</strong><br>
      <sub>◷ 출시 예정</sub><br>
      <a href="anydive/docs/linux.md">소스에서 빌드</a>
    </td>
  </tr>
  <tr>
    <td colspan="4" align="center">
      <strong>🎙️ 전이중 음성 모델</strong><br>
      말을 하면서 동시에 들을 수 있는 모델을 개발하고 있습니다. 데모처럼 모델이 말하는 중간에 끼어들어 지시를 바꿀 수 있습니다.
    </td>
  </tr>
</table>
</div>

<h2 id="community">커뮤니티</h2>

<p>WeChat으로 QR 코드를 스캔해 AnyDive 토론 그룹에 참여하세요. 1번과 2번 그룹은 2026년 12월 24일 전에, 3번 그룹은 2026년 12월 27일 전에 스캔하세요.</p>

<p align="center">
  <a href="docs/media/anydive-wechat-group.jpg"><img src="docs/media/anydive-wechat-group.jpg" width="258" alt="AnyDive 토론 그룹 1의 WeChat QR 코드"></a>
  <a href="docs/media/anydive-wechat-group-2.jpg"><img src="docs/media/anydive-wechat-group-2.jpg" width="258" alt="AnyDive 토론 그룹 2의 WeChat QR 코드"></a>
  <a href="docs/media/anydive-wechat-group-3.jpg"><img src="docs/media/anydive-wechat-group-3.jpg" width="265" alt="AnyDive 토론 그룹 3의 WeChat QR 코드"></a>
</p>

## GitHub 스타 추이

<p align="center">
  <a href="https://www.star-history.com/?repos=jd-opensource%2FAnyDive&amp;type=date">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=jd-opensource/AnyDive&amp;type=date&amp;theme=dark">
      <img src="https://api.star-history.com/chart?repos=jd-opensource/AnyDive&amp;type=date" alt="시간에 따른 AnyDive의 누적 GitHub 스타 수" width="800">
    </picture>
  </a>
</p>

## 감사의 글

작업 결과를 공개해 주신 [OpenSky](https://github.com/saadkamal/opensky) 및 [Freefall](https://github.com/walidboulanouar/freefall)의 개발자와 기여자 여러분께 감사드립니다.

## 개발 및 라이선스

[AnyDive 데스크톱 소스](anydive/) · [Android 원격 제어](mobile_anydive/README.md) · [Android 스마트폰](mobile_anydive/PHONE_EN.md) · [시뮬레이션 벤치마크 및 채점](benchmarks/README.md) · [데스크톱 라이선스](anydive/LICENSE) · [타사 고지](anydive/NOTICE.md) · [시뮬레이션 에셋 고지](benchmarks/NOTICE)

## 기여자

**JoyAI 팀**

*기여자는 성을 기준으로 알파벳순으로 나열했습니다.*

Wenzheng Chang<sup>1,5</sup>, Shuai Dong<sup>1,2,3</sup>, Caoyuan Ma<sup>1,7</sup>, Wenqi Shao<sup>1</sup> (총괄), Haiyuan Wan<sup>1,4</sup>, Jiaqi Wang<sup>1</sup>, Xuehui Wang<sup>1</sup>, Taiqiang Wu<sup>1,8</sup>, Ji Zhao<sup>1,2,6</sup>, Yongfu Zhu<sup>1</sup>

<sup>1</sup> JD.com · <sup>2</sup> Shanghai Innovation Institute · <sup>3</sup> Fudan University<br>
<sup>4</sup> Tsinghua University · <sup>5</sup> Shanghai Jiao Tong University<br>
<sup>6</sup> University of Science and Technology of China · <sup>7</sup> The University of Tokyo<br>
<sup>8</sup> The University of Hong Kong

문의 weqish@gmail.com (Wenqi Shao)

AnyDive의 코드, 테스트, 문서에 기여해 주신 모든 분께 감사드립니다. [전체 기여자 보기](https://github.com/jd-opensource/AnyDive/graphs/contributors)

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
