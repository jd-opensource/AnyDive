<p align="center">
  <a href="README.md">English</a>&nbsp;·
  <a href="README_zh.md">简体中文</a>&nbsp;·
  <strong>日本語</strong>&nbsp;·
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
  <sub><strong>Joy Future Academy</strong> のプロジェクト</sub>
</p>

<p align="center">
  <a href="https://github.com/jd-opensource/AnyDive/releases" title="インストーラーやチェックサムファイルを含む、GitHub リリースの全ファイルの累計ダウンロード数"><img src="https://img.shields.io/github/downloads/jd-opensource/AnyDive/total?label=%E3%83%AA%E3%83%AA%E3%83%BC%E3%82%B9%E3%81%AE%E3%83%80%E3%82%A6%E3%83%B3%E3%83%AD%E3%83%BC%E3%83%89%E6%95%B0&amp;logo=github&amp;logoColor=white&amp;labelColor=151C2C&amp;color=3454F5" alt="リリースのダウンロード数"></a>
</p>

<p align="center">
  <strong>Any OS. Any device. CUA and RUA. One unified framework.</strong><br>
  パソコンやロボットを声でリアルタイムに操作できます。途中で止めたり、指示を変えたり、再開したりできます。
</p>

<p align="center">
  <a href="https://github.com/jd-opensource/AnyDive/releases/download/macos-v0.1.0-preview.5/AnyDive-mac-arm64.dmg"><img src="https://img.shields.io/badge/macOS%20%E7%89%88%E3%82%92%E3%83%80%E3%82%A6%E3%83%B3%E3%83%AD%E3%83%BC%E3%83%89-151C2C?style=for-the-badge&amp;logo=apple&amp;logoColor=white" alt="AnyDive の macOS 版をダウンロード"></a>
  <a href="https://github.com/jd-opensource/AnyDive/releases/download/windows-v0.1.0-preview.7/AnyDive-0.1.0-preview.7-win-x64-Setup.exe"><img src="https://img.shields.io/badge/Windows%20x64%20%E3%83%97%E3%83%AC%E3%83%93%E3%83%A5%E3%83%BC%E7%89%88-2458B5?style=for-the-badge&amp;logoColor=white" alt="Windows x64 プレビュー版をダウンロード"></a>
  <a href="https://github.com/jd-opensource/AnyDive/releases/download/android-v0.1.16-preview.1/AnyDive-0.1.16-android.apk"><img src="https://img.shields.io/badge/Android%20APK%20%E3%83%97%E3%83%AC%E3%83%93%E3%83%A5%E3%83%BC%E7%89%88-14764A?style=for-the-badge&amp;logo=android&amp;logoColor=white" alt="Android プレビュー版の APK をダウンロード"></a>
  <a href="#rua-setup"><img src="https://img.shields.io/badge/%E3%83%AD%E3%83%9C%E3%83%83%E3%83%88%E3%81%AE%E3%83%87%E3%83%A2-3454F5?style=for-the-badge" alt="ロボットのデモを試す"></a>
  <a href="#community"><img src="https://img.shields.io/badge/WeChat%20%E3%82%B0%E3%83%AB%E3%83%BC%E3%83%97-1F7853?style=for-the-badge&amp;logo=wechat&amp;logoColor=white" alt="AnyDive の WeChat グループに参加"></a>
</p>

https://github.com/user-attachments/assets/124c2957-7669-4ac8-a769-6c9ccf7e65ea

[AnyDive のデモ動画](docs/media/AnyDive-Full.mp4) · [キーボードを操作するロボット](https://drive.google.com/file/d/1ss8_llo8nzX8eKXD6pDH1stv-4O5nuXp/view) · [macOS プレビュー 5 のリリース情報](https://github.com/jd-opensource/AnyDive/releases/tag/macos-v0.1.0-preview.5) · [Mac 用インストーラーの検証](artifacts/anydive-macos-arm64/README.md#en)

## 機能比較

| 機能 | OpenSky | Freefall | **AnyDive** |
| :--- | :---: | :---: | :---: |
| リアルタイムの音声操作 | ✅ | ✅ | **✅** |
| アクションを受信しながら順次実行 | ✅ | ✅ | **✅** |
| 端末で発話を検出した時点で次の入力を保留 | ❌ | ❌ | **✅** |
| 文字入力が中断されたときに入力済みの文字を記録 | ❌ | ❌ | **✅** |
| 操作を伴わない質問を挟み、元のタスクを再開 | ❌ | ❌ | **✅** |
| AndroidWorld 経由で Android 端末を遠隔操作 | ❌ | ❌ | **✅** |
| 単腕・双腕ロボットのシミュレーション（LIBERO、RoboDojo） | ❌ | ❌ | **✅** |
| ロボットの動作中に計画を修正 | ❌ | ❌ | **✅** |
| 仮想ロボットでパソコンを操作（ROSWorld） | ❌ | ❌ | **✅** |
| ロボットの動作軌跡を評価・採点 | ❌ | ❌ | **✅** |

<sub>✅ 対応　·　❌ 比較対象のバージョンでは同等の機能を確認できず</sub>

## はじめに

AnyDive は、コンピューターを操作する **Computer-Use Agent（CUA）** とロボットを操作する **Robot-Use Agent（RUA）** を統合したフレームワークです。エージェントが複数のアプリを直接操作しているときも、ロボットにキーボードを操作させているときも、声やテキストで指示を変更できます。

| やりたいこと | 最初に読むもの | 必要な環境 |
| --- | --- | --- |
| **パソコンを声でリアルタイムに操作する**。短い指示から複数のアプリにまたがる作業まで対応 | [macOS の設定](#anydive-macos) · [Windows プレビュー版](https://github.com/jd-opensource/AnyDive/releases/tag/windows-v0.1.0-preview.7) | Apple シリコン搭載 Mac または Windows 11 x64 |
| **Android スマートフォンを声やテキストで操作する** | [Android プレビュー版](https://github.com/jd-opensource/AnyDive/releases/tag/android-v0.1.16-preview.1) · [Mac の設定とペアリング](mobile_anydive/PHONE_EN.md) | Android 13 以上のスマートフォンと Mac |
| **仮想ロボットを声で操作する**。片腕または両腕で物をつかんで移動させる | [RUA ① · LIBERO と RoboDojo](#rua-manipulation) | Linux シミュレーションホストとブラウザー |
| **ロボットにパソコンを操作させる**。仮想のマウスとキーボードを使っている途中でも指示を変更可能 | [RUA ② · ROSWorld](#rua-computer) | NVIDIA GPU 搭載サーバーとブラウザー |

デスクトップ版は Apple シリコン搭載 Mac に対応し、Windows 11 x64 向けにはプレビュー版を提供しています。RUA デモはシミュレーション用のホストで実行し、ブラウザーから操作します。

<a id="anydive-android"></a>

## Android 版 AnyDive

1. [Android プレビュー版](https://github.com/jd-opensource/AnyDive/releases/tag/android-v0.1.16-preview.1)から APK と `SHA256SUMS.txt` をダウンロードします。チェックサムを照合し、Android 13 以上のテスト用端末に APK をインストールします。
2. [スマートフォンの設定ガイド](mobile_anydive/PHONE_EN.md)に従い、Mac で対応するバックエンドを起動します。両方のデバイスを同じ信頼できる LAN に接続し、Mac に表示された文字列を使ってペアリングします。
3. まずは読み取り専用モードで「この画面を説明して」と指示してみてください。操作を有効にすると、アプリをまたいだジェスチャー操作やメッセージ送信が可能になります。Mac はスクリーンショットと指示を OpenAI に転送します。マイクを使用する場合は音声も転送します。

<a id="anydive-windows"></a>

## Windows 版 AnyDive

1. **Releases** で Windows x64 プレビュー版を開き、末尾が `-win-x64-Setup.exe` のファイルをダウンロードします。プレビュー版は未署名のため、Windows が発行元に関する警告を表示する場合があります。実行前に SHA-256 ハッシュをリリースページの値と照合し、現在のユーザー用にインストールします。
2. **Ctrl + Space** でバーを開き、**Settings → Connection** で視覚モデルを設定します。タスクを送信すると、選択した画面がプロバイダーに送られ、クリック、文字入力、送信、削除がすぐに実行されることがあります。
3. 空の文書を開き、**Entire desktop** でそのウィンドウを選択します。「Sample と入力して結果を確認して」と指示します。途中で指示を変えるには、修正内容を入力して **Enter** を押します。**Esc** で一時停止し、「continue」と入力すると再開します。

マイクの設定、画面のキャプチャ範囲、ソースからのビルドについては、[Windows ガイド](anydive/docs/windows.md)をご覧ください。

<a id="anydive-macos"></a>

## Mac 版 AnyDive

1. [Apple シリコン向け macOS プレビュー 5](https://github.com/jd-opensource/AnyDive/releases/download/macos-v0.1.0-preview.5/AnyDive-mac-arm64.dmg)と[対応する SHA-256 ファイル](https://github.com/jd-opensource/AnyDive/releases/download/macos-v0.1.0-preview.5/AnyDive-mac-arm64.dmg.sha256)をダウンロードします。[インストーラーを検証](artifacts/anydive-macos-arm64/README.md#en)してからディスクイメージを開き、**AnyDive** を「アプリケーション」にドラッグします。この開発版にはアドホック署名が付いていますが、Apple の公証は受けていません。更新後に macOS が権限の再付与を求めることがあります。
2. **Settings → Connection** を開き、**Pilot · Vision & voice** で画像と音声のプロバイダーを個別に設定します。視覚モデルには画像入力とツール呼び出しのサポートが必要です。音声をオフにしたままテキストで指示することもできます。OpenAI API を使う場合は **OpenAI-compatible API** を選択し、ベース URL に `https://api.openai.com/v1`、続いて API キーと利用可能な視覚モデルの ID を入力し、**Save changes** をクリックします。画面表示を簡体字中国語に切り替えるには **Preferences → Interface language** を開きます。
3. **Permissions** で、画面の読み取りに必要な **Screen capture** と、キーボードやマウスの操作に必要な **Accessibility** を許可し、**Recheck** をクリックします。マイクの権限が必要なのは音声で指示する場合だけです。
4. フローティングバーで **Vision** をオンにします。**Preview** では実行計画を確認でき、**Control** に切り替えると実行できます。「電卓を開いて 37 に 16 を掛けて」と指示し、**592** と表示されることを確認します。
5. 音声で指示するには **Voice input** で **Apple Speech** または Realtime 対応のプロバイダーを選びます。Apple Speech の場合は言語を選んで利用可能か確認し、求められたら音声認識を許可します。マイクをクリックして話しかけてください。
6. Pilot に対象を尋ねられたら、音声、文字入力、選択肢のいずれかで答えます。Pilot は再開前に画面を撮り直します。スピーカーボタンで読み上げをオンにし、途中で「タイトルだけにして」と話しかけてみてください。エコーキャンセルが使えない場合は、話す前にスピーカーをクリックして再生を止めます。`Esc` を 1 回押すと一時停止し、1 秒以内にもう一度押すとセッションが終了します。実行済みの操作は取り消されません。
7. **パルスボタン**は初期状態でオンです。フローティングバーが隠れると、Mac のメニューバーにタスクの進行段階と経過時間が表示されます。**Listening** はマイクが指示を待っている状態です。表示はパルスボタンまたは AnyDive メニューで切り替えられます。

初期設定では、Pilot は最大 50 件のタスクについて指示、操作、応答をローカルに保存します。**Settings → History** で記録を一時停止したり、セッションの文脈をリセットしたり、保存済みの履歴を削除したりできます。発話の冒頭で対象のアプリが明確な場合、話し終える前に対応アプリが起動することがあります。この機能は Connection 設定でオフにできます。

Apple Speech は Mac 上で音声を文字に変換します。クラウド音声サービスを選ぶと、マイクの音声はそのサービスに送られます。タスクを実行するモデルには文字起こしを含む指示と必要なスクリーンショットが送られます。セッション開始時には、Pilot が認識できた Spotlight、Raycast、入力ソース切り替えのショートカットと AnyDive の予約キーも共有されます。まずは機密情報を表示していないデスクトップで試してください。[デスクトップの設定とソースからのビルド](anydive/README.md)も参照してください。

<a id="rua-setup"></a>

## AnyDive RUA デモの準備

シミュレーションホストでこのブランチをクローンします。次のコマンドでは Git LFS 上の Mac 用インストーラーとデモ動画のダウンロードを省略します。各ターミナルではリポジトリのルートから作業を始めてください。

```bash
GIT_LFS_SKIP_SMUDGE=1 git clone --single-branch --branch main https://github.com/jd-opensource/AnyDive.git AnyDive
cd AnyDive
```

- **モデルへのアクセス** — サーバーのターミナルで `OPENAI_API_KEY` を設定するか、ホスト上の既存のキーファイルへのパスを `ANYDIVE_KEY_FILE` に指定します。各デモはそれぞれのモデル設定を読み込むため、すべてのデモから認証情報にアクセスできるようにしてください。設定したモデル ID がアカウントで利用可能なことも確認します。
- **ブラウザー** — Chrome または Edge を使います。例では 3 つのページを同時に開けるよう、ポート `8772`、`8773`、`8774` を使います。リモートホストの場合は、VS Code で必要なポートを転送するか、手元のパソコンで次のコマンドを実行します。`user@host` は SSH の接続先に置き換え、トンネルは開いたままにします。

```bash
ssh -N -L 8772:127.0.0.1:8772 -L 8773:127.0.0.1:8773 -L 8774:127.0.0.1:8774 user@host
```

<a id="rua-manipulation"></a>

## AnyDive RUA ① · 物をつかんで置く

LIBERO と RoboDojo は共通の `benchmarks live` コンソールを使います。コンソールを実行する Linux ホストで Python 3.11 環境を作成し、シミュレーターを選びます。まず片腕で試す場合は LIBERO の手順だけで十分です。

```bash
python3.11 -m venv .venv
.venv/bin/python -m pip install -r requirements-test.txt
.venv/bin/python -m benchmarks list
```

例では[こちらの視覚モデル設定](benchmarks/registry/gpt-6.1-terra.yaml)を使います。[別の設定](benchmarks/registry/)を選ぶか、`--model-config` とそのパスを `--base-url` と `--model` に置き換えます。音声と文字起こしのモデルは `--voice-model` と `--transcription-model` で個別に指定できます。プロバイダーが画像入力にのみ対応している場合は、`--no-realtime-voice` を追加してブラウザーの音声認識を使います。

### LIBERO · 単腕 · 8772

LIBERO は Mesa を使えば CPU でも動作します。Linux 上で Bash 4.4 以降を使って[インストーラー](benchmarks/deploy/libero/install_libero.sh)を実行してください。`.rua_work/` に独立したシミュレーター環境を作成し、起動を確認します。

```bash
bash benchmarks/deploy/libero/install_libero.sh
```

```bash
.venv/bin/python -m benchmarks live \
  --benchmark libero --split smoke --episode-index 0 \
  --model-config benchmarks/registry/gpt-6.1-terra.yaml \
  --reasoning-effort low --port 8772
```

[LIBERO コンソール](http://localhost:8772)を開きます。テーブル全体と手首のカメラ映像が表示されたら、**Use scene goal**、**Send** の順にクリックします。アームが動いている間に「物の真上で止まって。まだつかまないで」と声かテキストで指示します。手首の映像で停止位置を確認します。

### RoboDojo · 双腕 · 8773

RoboDojo には NVIDIA GPU と Isaac Sim 5.1 が必要です。信頼できる HTTP ブリッジがすでにある場合は、ターミナル B の手順に進み、コンソールから接続可能なブリッジのアドレスを使います。

<details>
<summary>双腕シミュレーターの初期設定</summary>

インターネットに接続した Linux ホストで[アセットのインストーラー](benchmarks/deploy/robodojo/install_robodojo_host.sh)を実行します。シーンのアセットを保存するためのディスク容量を十分に確保してください。

```bash
bash benchmarks/deploy/robodojo/install_robodojo_host.sh --with-assets
```

GPU を利用できる Isaac Sim 5.1 コンテナにリポジトリと `.rua_work/` をマウントします。コンテナ内のリポジトリのルートで[セットアップスクリプト](benchmarks/deploy/robodojo/setup_robodojo_sim_pod.sh)を実行します。アセットを別の場所にマウントした場合は、セットアップ時と起動時の両方で `WORK_DIR` にその場所を指定します。

```bash
bash benchmarks/deploy/robodojo/setup_robodojo_sim_pod.sh
```

</details>

**ターミナル A** — シミュレーター環境で [HTTP ブリッジ](benchmarks/deploy/robodojo/robodojo_http_bridge.py)を起動します。この例ではブリッジとコンソールが同じループバックインターフェースを使います。別々のコンテナで実行する場合は、信頼できるプライベートネットワークを使い、ブリッジのポートを外部に公開しないでください。

```bash
python3 benchmarks/deploy/robodojo/robodojo_http_bridge.py --host 127.0.0.1 --port 18766 --gpu 0
```

**ターミナル B** — コンソール環境からブリッジに接続し、`OK` が返ってきたらデモを起動します。

```bash
curl -fsS http://127.0.0.1:18766/health
.venv/bin/python -m benchmarks live \
  --benchmark robodojo --backend http --robodojo-bridge-url http://127.0.0.1:18766 \
  --split smoke --episode-index 1 \
  --model-config benchmarks/registry/gpt-6.1-terra.yaml \
  --reasoning-effort low --port 8773
```

[RoboDojo コンソール](http://localhost:8773)を開きます。この例では 2 番目のシーン `align_blocks` から始まります。「両腕を使ってテーブルの上のブロックを一列に並べて」と指示し、左右の手首カメラを切り替えてグリッパーを確認します。つかむ動作を練習するには、シーンメニューで `general_pickup` を選びます。

**卓上デモの操作方法は共通です。** **Start voice** をクリックすると、声で指示を追加できます。文字起こしが完了すると新しい目標が反映されます。**Stop motion** で動作と音声入力を停止し、**Clear context** で会話を消去し、**Reset scene** でシミュレーションを初期状態に戻せます。[コンソールの操作、録画、一括評価](benchmarks/README.md)も参照してください。

<a id="rua-computer"></a>

## AnyDive RUA ② · ロボットにキーボードとマウスを操作させる

[ROSWorld デモを見る](https://drive.google.com/file/d/1ss8_llo8nzX8eKXD6pDH1stv-4O5nuXp/view) · [インストール](benchmarks/sim/rosworld/README.md#installation) · [ロボットとカメラの設定](benchmarks/sim/rosworld/rosworld.yaml)

ROSWorld は仮想モニターに Ubuntu 仮想マシンの画面を表示します。ユーザーとモデルは同じ 4 台のカメラ映像を見ます。モデルは映像をもとにアームを動かし、アームが仮想マウスを動かしたりキーを押したりすると、仮想マシンに入力が届きます。操作はブラウザーのコンソールから行います。

### ROSWorld の起動 · 8774

[インストールガイド](benchmarks/sim/rosworld/README.md#installation)に従い、x86-64 の Ubuntu ホスト、RTX と Vulkan に対応した NVIDIA GPU、Isaac Sim 5.1、QEMU、Ubuntu の仮想マシンイメージを用意します。ROSWorld のアセットは別途入手し、ガイドの手順で `ROSWORLD_REPO_URL` を設定します。このデモは専用の `.runtime/venv` と設定ファイルを使います。

[rosworld.yaml](benchmarks/sim/rosworld/rosworld.yaml) で `provider`、`openai.decision_model`、`voice_model`、`transcription_model` を確認します。ローカルモデルの場合は[設定ガイド](benchmarks/sim/rosworld/README.md#models-and-existing-installations)に従い、`provider: local` を設定します。NVIDIA のライセンスに同意する場合は、事前チェックを実行してデモを起動します。

```bash
cd benchmarks/sim/rosworld
export OMNI_KIT_ACCEPT_EULA=YES
./run.sh --check --config rosworld.yaml
./run.sh --demo --config rosworld.yaml --port 8774
```

[ROSWorld コンソール](http://localhost:8774)を開き、4 台のカメラ映像が表示されるまで待ちます。初回起動時は Isaac Sim が拡張機能をダウンロードし、シェーダーをコンパイルするため時間がかかることがあります。

### ロボットが入力している途中で指示を変更する

1. 「テキストエディターを開いて」と入力して **Send** をクリックするか、**Start voice** をクリックして同じ指示を話します。アームがマウスを動かす様子と Ubuntu デスクトップのポインターを確認します。
2. エディターにフォーカスが移ったら「大文字で LOL と入力して」と指示します。
3. `LO` が表示されたら、すぐに「やっぱり LOVE にして。最初の 2 文字は残して VE だけ追加して」と指示します。次に押すキーと最終的な文字列を確認します。
4. **Stop motion** をクリックするとタスクが中断されます。キーボードやマウスがずれたら、**Reset devices** でアームと機器を初期位置に戻し、ポインターを中央に移します。開いているウィンドウはそのままです。

標準のロボットはプローブ付きの Franka アーム 1 台（`franka_probe`）です。動画に登場する 2 台の ARX-X5 アームを試すには、[X5 アセットをインストール](benchmarks/sim/rosworld/README.md#x5-setup)し、チェックと起動の両方で [dual.yaml](benchmarks/sim/rosworld/dual.yaml) を指定します。[多指ハンドを備えた Franka アーム 2 台を選ぶ](benchmarks/sim/rosworld/README.md#choose-a-robot)こともできます。

## API とトラブルシューティング

どちらのコンソールも HTTP と WebSocket のエンドポイントを提供しています。コンソールのホストで次のコマンドを実行します。ポートを変更するとデモを切り替えられます。書き込み時には `Origin` ヘッダーがサーバーのアドレスと一致する必要があります。

```bash
base=http://127.0.0.1:8774
curl -fsS "$base/state"
curl -fsS -H "Origin: $base" -H 'Content-Type: application/json' \
  -d '{"text":"Open a text editor"}' "$base/instruction"
```

| 操作 | LIBERO / RoboDojo | ROSWorld |
| --- | --- | --- |
| 状態と現在の画像を取得 | `GET /state`、`GET /eye` | 同左 |
| フレームと音声をストリーミング | WebSocket `/frames`、`/voice` | 同左 |
| 動作を停止 | `POST /stop` | `POST /instruction` に `{"text":""}` を送信 |
| 会話の文脈を消去 | `POST /clear` | 同左 |
| リセット | `POST /reset` でシーンをリセット。必要に応じて `{"episode_index":0}` を指定 | `POST /reset` でロボットと入力機器を初期位置に戻す |

- **コンソールに映像が表示されない。** `/state` の `status` と `frame_seq` を確認します。フレーム番号が増えていれば、新しい画像が届いています。RoboDojo ではブリッジの `/health` を、ROSWorld では `./run.sh --check` の出力を確認します。
- **映像が最初の 1 フレームで止まる。** 独自のクライアントで `/frames` に接続する場合は、バイナリ形式の JPEG を受信するたびにテキスト `next` を送信して次のフレームを要求します。WebSocket でも `Origin` が一致する必要があります。
- **テキストは使えるが音声が使えない。** ブラウザーのマイク権限とモデルの設定を確認します。`/voice` を使うにはサーバーがリアルタイム音声に対応している必要があります。ブラウザーの音声認識を使う場合、文字起こしはブラウザーが担当します。クラウドを使うデモでは指示とシミュレーション画像が設定先のプロバイダーに送られます。クラウド音声がオンの場合は音声も送られます。

## シミュレーターを使わずにテストする

リポジトリのルートで、先ほど作成した `.venv` を使います。最初のコマンドは模擬バックエンドで卓上デモのコンソールとプロトコルをテストします。2 番目はローカルの模擬モデルで ROSWorld のフレーム配信、操作の伝達、中断を確認します。どちらも API キーは不要です。デモ本体には各シミュレーターのアセットが必要です。

```bash
.venv/bin/python -B -m unittest discover -s benchmarks/tests -q
.venv/bin/python -B benchmarks/sim/rosworld/check_stream.py
```

## ロードマップ

<div align="center">
<table>
  <tr>
    <td align="center" width="25%">
      <img src="https://cdn.simpleicons.org/apple/808890" width="36" height="36" alt=""><br>
      <strong>macOS</strong><br>
      <sub>✓ 提供中</sub><br>
      <a href="https://github.com/jd-opensource/AnyDive/releases/download/macos-v0.1.0-preview.5/AnyDive-mac-arm64.dmg">Apple シリコン用インストーラー</a>
    </td>
    <td align="center" width="25%">
      <img src="https://cdn.jsdelivr.net/gh/devicons/devicon@v2.17.0/icons/android/android-original.svg" width="36" height="36" alt=""><br>
      <strong>モバイル</strong><br>
      <sub>Android 13 以上 · Mac バックエンド</sub><br>
      <a href="mobile_anydive/PHONE_EN.md">Android 端末の設定</a>
    </td>
    <td align="center" width="25%">
      <img src="https://cdn.jsdelivr.net/gh/devicons/devicon@v2.17.0/icons/windows11/windows11-original.svg" width="36" height="36" alt=""><br>
      <strong>Windows</strong><br>
      <sub>プレビュー版を提供中</sub><br>
      <a href="https://github.com/jd-opensource/AnyDive/releases/tag/windows-v0.1.0-preview.7">Windows 11 x64 プレビュー版</a>
    </td>
    <td align="center" width="25%">
      <img src="https://cdn.jsdelivr.net/gh/devicons/devicon@v2.17.0/icons/linux/linux-original.svg" width="36" height="36" alt=""><br>
      <strong>Linux</strong><br>
      <sub>◷ 近日公開</sub><br>
      <a href="anydive/docs/linux.md">ソースからビルド</a>
    </td>
  </tr>
  <tr>
    <td colspan="4" align="center">
      <strong>🎙️ 全二重音声モデル</strong><br>
      話しながら聞き取れるモデルを開発しています。デモのように、応答の途中で話しかけて指示を変更できます。
    </td>
  </tr>
</table>
</div>

<h2 id="community">コミュニティ</h2>

<p>WeChat で QR コードを読み取ると、AnyDive のグループに参加できます。グループ 1 と 2 は 2026 年 12 月 24 日より前に、グループ 3 は 2026 年 12 月 27 日より前に読み取ってください。</p>

<p align="center">
  <a href="docs/media/anydive-wechat-group.jpg"><img src="docs/media/anydive-wechat-group.jpg" width="258" alt="AnyDive ディスカッショングループ 1 の WeChat QR コード"></a>
  <a href="docs/media/anydive-wechat-group-2.jpg"><img src="docs/media/anydive-wechat-group-2.jpg" width="258" alt="AnyDive ディスカッショングループ 2 の WeChat QR コード"></a>
  <a href="docs/media/anydive-wechat-group-3.jpg"><img src="docs/media/anydive-wechat-group-3.jpg" width="265" alt="AnyDive ディスカッショングループ 3 の WeChat QR コード"></a>
</p>

## GitHub スター数の推移

<p align="center">
  <a href="https://www.star-history.com/?repos=jd-opensource%2FAnyDive&amp;type=date">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=jd-opensource/AnyDive&amp;type=date&amp;theme=dark">
      <img src="https://api.star-history.com/chart?repos=jd-opensource/AnyDive&amp;type=date" alt="AnyDive の GitHub スター累計数の推移" width="800">
    </picture>
  </a>
</p>

## 謝辞

成果を公開してくださった [OpenSky](https://github.com/saadkamal/opensky) と [Freefall](https://github.com/walidboulanouar/freefall) の開発者およびコントリビューターの皆様に感謝します。

## 開発とライセンス

[デスクトップ版のソース](anydive/) · [Android の遠隔操作](mobile_anydive/README.md) · [Android 端末](mobile_anydive/PHONE_EN.md) · [シミュレーションのベンチマークと採点](benchmarks/README.md) · [デスクトップ版のライセンス](anydive/LICENSE) · [サードパーティーに関する表記](anydive/NOTICE.md) · [シミュレーションアセットに関する表記](benchmarks/NOTICE)

## コントリビューター

**JoyAI チーム**

*姓のアルファベット順で掲載しています。*

Wenzheng Chang<sup>1,5</sup>, Shuai Dong<sup>1,2,3</sup>, Caoyuan Ma<sup>1,7</sup>, Wenqi Shao<sup>1</sup> (リーダー), Haiyuan Wan<sup>1,4</sup>, Jiaqi Wang<sup>1</sup>, Xuehui Wang<sup>1</sup>, Taiqiang Wu<sup>1,8</sup>, Ji Zhao<sup>1,2,6</sup>, Yongfu Zhu<sup>1</sup>

<sup>1</sup> JD.com · <sup>2</sup> Shanghai Innovation Institute · <sup>3</sup> Fudan University<br>
<sup>4</sup> Tsinghua University · <sup>5</sup> Shanghai Jiao Tong University<br>
<sup>6</sup> University of Science and Technology of China · <sup>7</sup> The University of Tokyo<br>
<sup>8</sup> The University of Hong Kong

連絡先 weqish@gmail.com (Wenqi Shao)

AnyDive のコード、テスト、ドキュメントに貢献してくださった皆様に感謝します。[コントリビューターの一覧を見る](https://github.com/jd-opensource/AnyDive/graphs/contributors)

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
