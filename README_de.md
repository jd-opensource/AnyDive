<p align="center">
  <a href="README.md">English</a>&nbsp;·
  <a href="README_zh.md">简体中文</a>&nbsp;·
  <a href="README_ja.md">日本語</a>&nbsp;·
  <a href="README_ko.md">한국어</a>&nbsp;·
  <strong>Deutsch</strong>&nbsp;·
  <a href="README_es.md">Español</a>&nbsp;·
  <a href="README_fr.md">Français</a>&nbsp;·
  <a href="README_ru.md">Русский</a>
</p>

<h1 align="center">
  <img src="docs/media/anydive-light.svg#gh-light-mode-only" alt="AnyDive" width="320">
  <img src="docs/media/anydive-dark.svg#gh-dark-mode-only" alt="AnyDive" width="320">
</h1>

<p align="center">
  <sub>Ein Projekt der <strong>Joy Future Academy</strong></sub>
</p>

<p align="center">
  <a href="https://github.com/jd-opensource/AnyDive/releases" title="Gesamtzahl der Downloads aller GitHub-Release-Dateien einschließlich Installationspaketen und Prüfsummendateien"><img src="https://img.shields.io/github/downloads/jd-opensource/AnyDive/total?label=Downloads%20der%20Releases&amp;logo=github&amp;logoColor=white&amp;labelColor=151C2C&amp;color=3454F5" alt="Downloads der Releases"></a>
</p>

<p align="center">
  <strong>Any OS. Any device. CUA and RUA. One unified framework.</strong><br>
  Steuere Computer und Roboter in Echtzeit per Sprache. Du kannst jederzeit unterbrechen, Anweisungen ändern und die Aufgabe fortsetzen.
</p>

<p align="center">
  <a href="https://github.com/jd-opensource/AnyDive/releases/download/macos-v0.1.0-preview.5/AnyDive-mac-arm64.dmg"><img src="https://img.shields.io/badge/F%C3%BCr%20macOS%20laden-151C2C?style=for-the-badge&amp;logo=apple&amp;logoColor=white" alt="AnyDive für macOS herunterladen"></a>
  <a href="https://github.com/jd-opensource/AnyDive/releases/download/windows-v0.1.0-preview.4/AnyDive-0.1.0-preview.4-win-x64-Setup.exe"><img src="https://img.shields.io/badge/Windows%20x64%20Vorschau-2458B5?style=for-the-badge&amp;logoColor=white" alt="Vorschau für Windows x64 herunterladen"></a>
  <a href="https://github.com/jd-opensource/AnyDive/releases/download/android-v0.1.16-preview.1/AnyDive-0.1.16-android.apk"><img src="https://img.shields.io/badge/Android%20APK%20Vorschau-14764A?style=for-the-badge&amp;logo=android&amp;logoColor=white" alt="APK der Android-Vorschau herunterladen"></a>
  <a href="#rua-setup"><img src="https://img.shields.io/badge/Roboter--Demos-3454F5?style=for-the-badge" alt="Roboter-Demos ausprobieren"></a>
  <a href="#community"><img src="https://img.shields.io/badge/WeChat--Gruppe-1F7853?style=for-the-badge&amp;logo=wechat&amp;logoColor=white" alt="Der AnyDive-Gruppe auf WeChat beitreten"></a>
</p>

https://github.com/user-attachments/assets/124c2957-7669-4ac8-a769-6c9ccf7e65ea

[AnyDive im Einsatz](docs/media/AnyDive-Full.mp4) · [Roboter an der Tastatur](https://drive.google.com/file/d/1ss8_llo8nzX8eKXD6pDH1stv-4O5nuXp/view) · [macOS Preview 5](https://github.com/jd-opensource/AnyDive/releases/tag/macos-v0.1.0-preview.5) · [Mac-Installationspaket prüfen](artifacts/anydive-macos-arm64/README.md#en)

## Funktionsvergleich

| Funktion | OpenSky | Freefall | **AnyDive** |
| :--- | :---: | :---: | :---: |
| Sprachsteuerung in Echtzeit | ✅ | ✅ | **✅** |
| Aktionen bereits während der Übertragung ausführen | ✅ | ✅ | **✅** |
| Nächste Eingabe anhalten, sobald das Gerät Sprache erkennt | ❌ | ❌ | **✅** |
| Bei einer Unterbrechung die bereits eingegebenen Zeichen erfassen | ❌ | ❌ | **✅** |
| Eine Frage ohne weitere Aktionen beantworten und die ursprüngliche Aufgabe fortsetzen | ❌ | ❌ | **✅** |
| Android über AndroidWorld fernsteuern | ❌ | ❌ | **✅** |
| Einen oder zwei Roboterarme simulieren · LIBERO und RoboDojo | ❌ | ❌ | **✅** |
| Aktionen während einer Roboterbewegung neu planen | ❌ | ❌ | **✅** |
| Einen Computer mit einem simulierten Roboter bedienen · ROSWorld | ❌ | ❌ | **✅** |
| Bewegungsbahnen von Robotern auswerten und bewerten | ❌ | ❌ | **✅** |

<sub>✅ Unterstützt　·　❌ In den verglichenen Versionen ließ sich keine gleichwertige Funktion bestätigen</sub>

## Erste Schritte

AnyDive vereint **Computer-Use Agents (CUA)** und **Robot-Use Agents (RUA)** in einem Framework. Du kannst eine laufende Aufgabe per Sprache oder Text steuern. Das funktioniert sowohl bei der direkten Bedienung mehrerer Apps als auch bei der Steuerung eines Roboters an der Tastatur.

| Was du tun möchtest | Einstieg | Voraussetzungen |
| --- | --- | --- |
| **Den Computer in Echtzeit per Sprache steuern**, vom kurzen Befehl bis zur Aufgabe in mehreren Apps | [macOS einrichten](#anydive-macos) · [Windows-Vorschau](https://github.com/jd-opensource/AnyDive/releases/tag/windows-v0.1.0-preview.4) | Mac mit Apple-Chip oder Windows 11 x64 |
| **Ein Android-Smartphone per Sprache oder Text steuern** | [Android-Vorschau](https://github.com/jd-opensource/AnyDive/releases/tag/android-v0.1.16-preview.1) · [Mac einrichten und Geräte koppeln](mobile_anydive/PHONE_EN.md) | Smartphone mit Android 13 oder neuer und ein Mac |
| **Simulierte Roboter per Sprache anleiten**, mit einem oder zwei Armen nach Gegenständen zu greifen und sie zu bewegen | [RUA ① · LIBERO und RoboDojo](#rua-manipulation) | Linux-Rechner für die Simulation und ein Browser |
| **Einen Computer von einem Roboter bedienen lassen** und die Anweisungen ändern, während der Roboter die simulierte Maus und Tastatur benutzt | [RUA ② · ROSWorld](#rua-computer) | Server mit NVIDIA-GPU und ein Browser |

Die Desktop-App gibt es für Macs mit Apple-Chip und als Vorschau für Windows 11 x64. Die RUA-Demos laufen auf einem Simulationsrechner und werden über den Browser gesteuert.

<a id="anydive-android"></a>

## AnyDive für Android

1. Lade die APK und `SHA256SUMS.txt` aus der [Android-Vorschau](https://github.com/jd-opensource/AnyDive/releases/tag/android-v0.1.16-preview.1) herunter. Vergleiche die Prüfsummen und installiere die APK auf einem Testgerät mit Android 13 oder neuer.
2. Starte das passende Backend auf einem Mac wie in der [Anleitung für Smartphones](mobile_anydive/PHONE_EN.md) beschrieben. Verbinde beide Geräte mit demselben vertrauenswürdigen LAN und kopple sie mit der auf dem Mac erzeugten Zeichenfolge.
3. Beginne im schreibgeschützten Modus mit „Beschreibe diesen Bildschirm“. Wenn du die Steuerung aktivierst, kann AnyDive in verschiedenen Apps Gesten ausführen und Nachrichten senden. Der Mac leitet Bildschirmaufnahmen, Anweisungen und bei Bedarf Mikrofonton an OpenAI weiter.

<a id="anydive-windows"></a>

## AnyDive für Windows

1. Öffne unter **Releases** die Vorschau für Windows x64. Lade die Datei mit der Endung `-win-x64-Setup.exe` herunter. Die Vorschau ist nicht signiert. Windows kann eine Warnung zum Herausgeber anzeigen. Vergleiche den SHA-256-Hash mit der Prüfsumme im Release, bevor du das Installationsprogramm für dein Benutzerkonto ausführst.
2. Öffne die Leiste mit **Ctrl + Space** und richte unter **Settings → Connection** ein Modell für die Bildverarbeitung ein. Beim Absenden einer Aufgabe wird die ausgewählte Ansicht an den Anbieter übertragen. AnyDive kann sofort klicken, Text eingeben, Inhalte versenden oder löschen.
3. Öffne ein leeres Dokument und wähle sein Fenster unter **Entire desktop** aus. Probiere „Gib Sample ein und prüfe das Ergebnis“. Um die Aufgabe umzulenken, gib eine Korrektur ein und drücke **Enter**. Mit **Esc** pausierst du die Aufgabe, mit der Eingabe „continue“ setzt du sie fort.

Hinweise zu Mikrofon, Aufnahmebereich und Kompilierung findest du in der [Windows-Anleitung](anydive/docs/windows.md).

<a id="anydive-macos"></a>

## AnyDive für Mac

1. Lade [macOS Preview 5 für Macs mit Apple-Chip](https://github.com/jd-opensource/AnyDive/releases/download/macos-v0.1.0-preview.5/AnyDive-mac-arm64.dmg) und die [zugehörige SHA-256-Datei](https://github.com/jd-opensource/AnyDive/releases/download/macos-v0.1.0-preview.5/AnyDive-mac-arm64.dmg.sha256) herunter. [Prüfe das Installationspaket](artifacts/anydive-macos-arm64/README.md#en), öffne das Image und ziehe **AnyDive** in den Ordner **Programme**. Diese Entwicklungsversion ist ad hoc signiert und wurde von Apple nicht notarisiert. Nach einem Update fragt macOS eventuell erneut nach Berechtigungen.
2. Öffne **Settings → Connection**. Unter **Pilot · Vision & voice** kannst du die Anbieter für Bild- und Sprachverarbeitung getrennt festlegen. Das Bildmodell muss Bilder als Eingabe akzeptieren und Werkzeuge aufrufen können. Du kannst die Spracheingabe deaktiviert lassen und Befehle eintippen. Für die OpenAI-API wählst du **OpenAI-compatible API**, setzt die Basis-URL auf `https://api.openai.com/v1` und gibst deinen API-Schlüssel und die ID eines verfügbaren Bildmodells ein. Klicke auf **Save changes**. Unter **Preferences → Interface language** kannst du die Oberfläche auf vereinfachtes Chinesisch umstellen.
3. Erlaube unter **Permissions** den Bildschirmzugriff mit **Screen capture** und die Steuerung von Maus und Tastatur mit **Accessibility**. Klicke auf **Recheck**. Nur für Sprachbefehle ist Zugriff auf das Mikrofon nötig.
4. Aktiviere **Vision** in der schwebenden Leiste. **Preview** zeigt den Plan an. Wechsle zur Ausführung zu **Control**. Probiere „Öffne den Rechner und multipliziere 37 mit 16“. Das Ergebnis sollte **592** sein.
5. Wähle für Sprachbefehle unter **Voice input** entweder **Apple Speech** oder einen Realtime-Anbieter. Wähle bei Apple Speech eine Sprache, prüfe die Verfügbarkeit und erlaube auf Anfrage die Spracherkennung. Klicke zum Sprechen auf das Mikrofon.
6. Fragt Pilot, welches Element du meinst, antworte mündlich, tippe die Antwort ein oder wähle eine Option. Pilot nimmt vor dem Fortfahren ein neues Bildschirmfoto auf. Aktiviere die Sprachausgabe über das Lautsprechersymbol und unterbrich sie mit „Nur den Titel“. Ist keine Echounterdrückung verfügbar, beende die Wiedergabe vor dem Sprechen per Klick auf den Lautsprecher. Drücke `Esc` einmal zum Pausieren und innerhalb einer Sekunde erneut zum Beenden der Sitzung. Bereits ausgeführte Aktionen bleiben bestehen.
7. Die **Schaltfläche mit dem Pulssymbol** ist standardmäßig aktiviert. Wenn die schwebende Leiste ausgeblendet ist, zeigt die Mac-Menüleiste die aktuelle Phase und die verstrichene Zeit an. **Listening** bedeutet, dass das Mikrofon auf Anweisungen wartet. Du kannst die Anzeige über das Pulssymbol oder das AnyDive-Menü umschalten.

Pilot speichert standardmäßig Anweisungen, Aktionen und Antworten für bis zu 50 Aufgaben lokal. Unter **Settings → History** kannst du die Aufzeichnung pausieren, den Sitzungskontext zurücksetzen oder gespeicherte Einträge löschen. Ist gleich zu Beginn eines Sprachbefehls klar, welche App du meinst, kann Pilot eine unterstützte App öffnen, bevor du ausgesprochen hast. Das lässt sich unter Connection abschalten.

Apple Speech transkribiert die Sprache auf deinem Mac. Bei einem Cloud-Sprachdienst erhält der Anbieter die Mikrofonaufnahmen. Das Aufgabenmodell erhält deine Anweisungen einschließlich der Transkripte und die erforderlichen Bildschirmaufnahmen. Zu Sitzungsbeginn übermittelt Pilot auch die erkannten Tastenkürzel für Spotlight, Raycast und den Wechsel der Eingabequelle sowie die von AnyDive reservierten Tasten. Probiere die Funktionen zunächst auf einem Desktop ohne vertrauliche Informationen aus. Weitere Hinweise findest du in der [Anleitung zur Einrichtung und zum Kompilieren der Desktop-App](anydive/README.md).

<a id="rua-setup"></a>

## AnyDive-RUA-Demos einrichten

Klone diesen Branch auf dem Simulationsrechner. Der Befehl überspringt das Mac-Installationspaket und das Demovideo in Git LFS. Beginne in jedem Terminal im Stammverzeichnis des Repositorys.

```bash
GIT_LFS_SKIP_SMUDGE=1 git clone --single-branch --branch main https://github.com/jd-opensource/AnyDive.git AnyDive
cd AnyDive
```

- **Modellzugriff** — Setze im Serverterminal `OPENAI_API_KEY` oder gib mit `ANYDIVE_KEY_FILE` den Pfad zu einer vorhandenen Schlüsseldatei auf dem Host an. Jede Demo liest ihre eigene Modellkonfiguration und benötigt Zugriff auf die Zugangsdaten. Prüfe, ob dein Konto die konfigurierten Modell-IDs verwenden kann.
- **Browser** — Verwende Chrome oder Edge. Die Beispiele nutzen die Ports `8772`, `8773` und `8774`, damit du alle drei Seiten gleichzeitig öffnen kannst. Bei einem entfernten Rechner leitest du die benötigten Ports in VS Code weiter oder führst den folgenden Befehl auf deinem Computer aus. Ersetze `user@host` durch dein SSH-Ziel und halte den Tunnel offen.

```bash
ssh -N -L 8772:127.0.0.1:8772 -L 8773:127.0.0.1:8773 -L 8774:127.0.0.1:8774 user@host
```

<a id="rua-manipulation"></a>

## AnyDive RUA ① · Gegenstände greifen und ablegen

LIBERO und RoboDojo verwenden dieselbe Konsole `benchmarks live`. Erstelle auf dem Linux-Rechner, auf dem die Konsole läuft, eine Python-3.11-Umgebung und wähle einen Simulator. Für einen ersten Versuch mit einem Arm reicht der Abschnitt zu LIBERO.

```bash
python3.11 -m venv .venv
.venv/bin/python -m pip install -r requirements-test.txt
.venv/bin/python -m benchmarks list
```

Die Beispiele verwenden [diese Konfiguration für das Bildmodell](benchmarks/registry/gpt-6.1-terra.yaml). Wähle [eine andere Konfiguration](benchmarks/registry/) oder ersetze `--model-config` und den Pfad durch `--base-url` und `--model`. Mit `--voice-model` und `--transcription-model` wählst du die Modelle für Sprache und Transkription separat aus. Unterstützt dein Anbieter nur Bilder, füge `--no-realtime-voice` hinzu, um die Spracherkennung des Browsers zu nutzen.

### LIBERO · Ein Arm · 8772

Mit Mesa läuft LIBERO auch auf einer CPU. Führe das [Installationsskript](benchmarks/deploy/libero/install_libero.sh) unter Linux mit Bash 4.4 oder neuer aus. Es richtet eine isolierte Simulationsumgebung unter `.rua_work/` ein und prüft, ob sie startet.

```bash
bash benchmarks/deploy/libero/install_libero.sh
```

```bash
.venv/bin/python -m benchmarks live \
  --benchmark libero --split smoke --episode-index 0 \
  --model-config benchmarks/registry/gpt-6.1-terra.yaml \
  --reasoning-effort low --port 8772
```

Öffne die [LIBERO-Konsole](http://localhost:8772). Sobald du die Aufnahmen der Tisch- und Handgelenkkamera siehst, klicke auf **Use scene goal** und anschließend auf **Send**. Während sich der Arm bewegt, sage oder tippe „Halte direkt über dem Gegenstand an. Greif ihn noch nicht“. Prüfe in der Handgelenkansicht, wo der Arm anhält.

### RoboDojo · Zwei Arme · 8773

RoboDojo benötigt eine NVIDIA-GPU und Isaac Sim 5.1. Wenn du bereits eine vertrauenswürdige HTTP-Bridge hast, fahre mit Terminal B fort und verwende die von der Konsole aus erreichbare Adresse der Bridge.

<details>
<summary>Simulator für zwei Arme erstmals einrichten</summary>

Führe das [Installationsskript für die Simulationsdaten](benchmarks/deploy/robodojo/install_robodojo_host.sh) auf einem Linux-Host mit Internetzugang aus. Plane ausreichend Speicherplatz für die Szenendaten ein.

```bash
bash benchmarks/deploy/robodojo/install_robodojo_host.sh --with-assets
```

Binde das Repository und `.rua_work/` in einen Isaac-Sim-5.1-Container mit GPU-Zugriff ein. Führe im Container das [Einrichtungsskript](benchmarks/deploy/robodojo/setup_robodojo_sim_pod.sh) im Stammverzeichnis des Repositorys aus. Liegen die Daten an einem anderen Ort, setze `WORK_DIR` bei der Einrichtung und beim Start auf diesen Pfad.

```bash
bash benchmarks/deploy/robodojo/setup_robodojo_sim_pod.sh
```

</details>

**Terminal A** — Starte die [HTTP-Bridge](benchmarks/deploy/robodojo/robodojo_http_bridge.py) in der Simulationsumgebung. Das Beispiel setzt voraus, dass Bridge und Konsole dieselbe Loopback-Schnittstelle nutzen. Bei getrennten Containern verwende ein vertrauenswürdiges privates Netzwerk und gib den Port der Bridge nicht öffentlich frei.

```bash
python3 benchmarks/deploy/robodojo/robodojo_http_bridge.py --host 127.0.0.1 --port 18766 --gpu 0
```

**Terminal B** — Prüfe die Bridge aus der Konsolenumgebung. Starte die Demo, sobald die Antwort `OK` lautet.

```bash
curl -fsS http://127.0.0.1:18766/health
.venv/bin/python -m benchmarks live \
  --benchmark robodojo --backend http --robodojo-bridge-url http://127.0.0.1:18766 \
  --split smoke --episode-index 1 \
  --model-config benchmarks/registry/gpt-6.1-terra.yaml \
  --reasoning-effort low --port 8773
```

Öffne die [RoboDojo-Konsole](http://localhost:8773). Das Beispiel beginnt mit der zweiten Szene, `align_blocks`. Probiere „Lege die Blöcke auf dem Tisch mit beiden Armen in eine Reihe“. Wechsle zwischen den Kameras am linken und rechten Handgelenk, um die Greifer zu prüfen. Zum Üben des Greifens wähle im Szenenmenü `general_pickup`.

**Beide Tisch-Demos haben dieselben Bedienelemente.** Mit **Start voice** kannst du weitere Anweisungen geben. Das neue Ziel gilt nach der Transkription. **Stop motion** hält die Bewegung an und schaltet die Spracheingabe aus. **Clear context** löscht das Gespräch. **Reset scene** setzt die Simulation zurück. Siehe [Konsolensteuerung, Aufzeichnung und Stapelauswertung](benchmarks/README.md).

<a id="rua-computer"></a>

## AnyDive RUA ② · Einen Roboter an Tastatur und Maus anleiten

[ROSWorld-Demo ansehen](https://drive.google.com/file/d/1ss8_llo8nzX8eKXD6pDH1stv-4O5nuXp/view) · [Installation](benchmarks/sim/rosworld/README.md#installation) · [Roboter und Kameras konfigurieren](benchmarks/sim/rosworld/rosworld.yaml)

ROSWorld zeigt den Desktop einer virtuellen Ubuntu-Maschine auf einem simulierten Monitor. Du und das Modell sehen dieselben vier Kamerabilder. Anhand der Bilder steuert das Modell den Arm. Bewegt der Arm die simulierte Maus oder drückt er eine Taste, erhält die virtuelle Maschine die entsprechende Eingabe. Du steuerst die Demo über die Browserkonsole.

### ROSWorld starten · 8774

Bereite nach der [Installationsanleitung](benchmarks/sim/rosworld/README.md#installation) einen x86-64-Rechner mit Ubuntu, eine NVIDIA-GPU mit RTX- und Vulkan-Unterstützung, Isaac Sim 5.1, QEMU und ein Ubuntu-VM-Image vor. Besorge die ROSWorld-Simulationsdaten separat und setze `ROSWORLD_REPO_URL` wie in der Anleitung beschrieben. Diese Demo verwendet eine eigene Umgebung unter `.runtime/venv` und eigene Konfigurationsdateien.

Prüfe in [rosworld.yaml](benchmarks/sim/rosworld/rosworld.yaml) die Einträge `provider`, `openai.decision_model`, `voice_model` und `transcription_model`. Für ein lokales Modell setze gemäß der [Konfigurationsanleitung](benchmarks/sim/rosworld/README.md#models-and-existing-installations) den Wert `provider: local`. Wenn du der NVIDIA-Lizenz zustimmst, führe die Vorabprüfung aus und starte die Demo.

```bash
cd benchmarks/sim/rosworld
export OMNI_KIT_ACCEPT_EULA=YES
./run.sh --check --config rosworld.yaml
./run.sh --demo --config rosworld.yaml --port 8774
```

Öffne die [ROSWorld-Konsole](http://localhost:8774) und warte, bis alle vier Kamerabilder erscheinen. Der erste Start kann etwas dauern, weil Isaac Sim Erweiterungen herunterlädt und Shader kompiliert.

### Anweisungen ändern, während der Roboter tippt

1. Tippe „Öffne einen Texteditor“ ein und klicke auf **Send** oder klicke auf **Start voice** und sprich die Anweisung aus. Beobachte, wie der Arm die Maus bewegt, und verfolge den Zeiger auf dem Ubuntu-Desktop.
2. Sobald der Editor den Fokus hat, sage „Schreibe LOL in Großbuchstaben“.
3. Wenn `LO` erscheint, sage sofort „Schreibe doch LOVE. Lass die ersten beiden Buchstaben stehen und füge nur VE hinzu“. Beobachte, welche Tasten der Roboter als Nächstes drückt, und prüfe den fertigen Text.
4. Mit **Stop motion** unterbrichst du die Aufgabe. Falls Tastatur oder Maus verrutschen, bringt **Reset devices** den Arm und die Geräte zurück in ihre Ausgangsposition und zentriert den Zeiger. Geöffnete Fenster bleiben erhalten.

Standardmäßig kommt ein einzelner Franka-Arm mit Taststift (`franka_probe`) zum Einsatz. Um die beiden ARX-X5-Arme aus dem ROSWorld-Video auszuprobieren, [installiere die X5-Daten](benchmarks/sim/rosworld/README.md#x5-setup) und verwende bei der Prüfung und beim Start [dual.yaml](benchmarks/sim/rosworld/dual.yaml). Du kannst auch [zwei Franka-Arme mit beweglichen Mehrfingerhänden auswählen](benchmarks/sim/rosworld/README.md#choose-a-robot).

## API und Fehlerbehebung

Beide Konsolen bieten HTTP- und WebSocket-Endpunkte an. Führe die Befehle auf dem Rechner der Konsole aus. Ändere den Port, um eine andere Demo anzusprechen. Bei Schreibzugriffen muss der `Origin`-Header mit der Serveradresse übereinstimmen.

```bash
base=http://127.0.0.1:8774
curl -fsS "$base/state"
curl -fsS -H "Origin: $base" -H 'Content-Type: application/json' \
  -d '{"text":"Open a text editor"}' "$base/instruction"
```

| Aktion | LIBERO / RoboDojo | ROSWorld |
| --- | --- | --- |
| Zustand und aktuelles Bild abrufen | `GET /state`, `GET /eye` | Wie links |
| Bilder und Sprache streamen | WebSocket `/frames`, `/voice` | Wie links |
| Bewegung anhalten | `POST /stop` | `POST /instruction` mit `{"text":""}` |
| Kontext löschen | `POST /clear` | Wie links |
| Zurücksetzen | `POST /reset` setzt die Szene zurück, optional mit `{"episode_index":0}` | `POST /reset` bringt Roboter und Eingabegeräte in die Ausgangsposition |

- **Die Konsole öffnet sich ohne Bild.** Prüfe `status` und `frame_seq` in `/state`. Eine steigende Bildnummer zeigt an, dass neue Bilder eintreffen. Prüfe bei RoboDojo den Endpunkt `/health` der Bridge und bei ROSWorld die Ausgabe von `./run.sh --check`.
- **Die Übertragung stoppt nach einem Bild.** Wenn du einen eigenen Client mit `/frames` verbindest, sende nach jedem binären JPEG den Text `next`, um das nächste Bild anzufordern. Auch WebSockets benötigen einen passenden `Origin`-Header.
- **Texteingabe funktioniert, Spracheingabe bleibt ohne Reaktion.** Prüfe den Mikrofonzugriff im Browser und die Modelleinstellungen. Für `/voice` muss der Server Echtzeit-Audio unterstützen. Bei der Spracherkennung im Browser übernimmt der Browser die Transkription. Cloud-Demos senden Befehle und Simulationsbilder an den konfigurierten Anbieter. Bei aktivierter Cloud-Sprachverarbeitung wird auch der Ton übertragen.

## Tests ohne Simulator ausführen

Verwende vom Stammverzeichnis des Repositorys aus die oben erstellte Umgebung `.venv`. Der erste Befehl prüft die Konsole der Tisch-Demos und das Protokoll mit simulierten Backends. Der zweite prüft mit einem lokalen Testmodell, ob ROSWorld Bilder überträgt, Befehle zustellt und laufende Aktionen unterbricht. Beide Tests kommen ohne API-Schlüssel aus. Für die vollständigen Demos sind die jeweiligen Simulationsdaten nötig.

```bash
.venv/bin/python -B -m unittest discover -s benchmarks/tests -q
.venv/bin/python -B benchmarks/sim/rosworld/check_stream.py
```

## Entwicklungsplan

<div align="center">
<table>
  <tr>
    <td align="center" width="25%">
      <img src="https://cdn.simpleicons.org/apple/808890" width="36" height="36" alt=""><br>
      <strong>macOS</strong><br>
      <sub>✓ Verfügbar</sub><br>
      <a href="https://github.com/jd-opensource/AnyDive/releases/download/macos-v0.1.0-preview.5/AnyDive-mac-arm64.dmg">Installationspaket für Macs mit Apple-Chip</a>
    </td>
    <td align="center" width="25%">
      <img src="https://cdn.jsdelivr.net/gh/devicons/devicon@v2.17.0/icons/android/android-original.svg" width="36" height="36" alt=""><br>
      <strong>Mobilgeräte</strong><br>
      <sub>Android 13+ · Backend auf dem Mac</sub><br>
      <a href="mobile_anydive/PHONE_EN.md">Android-Smartphone einrichten</a>
    </td>
    <td align="center" width="25%">
      <img src="https://cdn.jsdelivr.net/gh/devicons/devicon@v2.17.0/icons/windows11/windows11-original.svg" width="36" height="36" alt=""><br>
      <strong>Windows</strong><br>
      <sub>Vorschau verfügbar</sub><br>
      <a href="https://github.com/jd-opensource/AnyDive/releases/tag/windows-v0.1.0-preview.4">Vorschau für Windows 11 x64</a>
    </td>
    <td align="center" width="25%">
      <img src="https://cdn.jsdelivr.net/gh/devicons/devicon@v2.17.0/icons/linux/linux-original.svg" width="36" height="36" alt=""><br>
      <strong>Linux</strong><br>
      <sub>◷ Demnächst</sub><br>
      <a href="anydive/docs/linux.md">Aus dem Quellcode kompilieren</a>
    </td>
  </tr>
  <tr>
    <td colspan="4" align="center">
      <strong>🎙️ Vollduplex-Sprachmodell</strong><br>
      Wir entwickeln ein Modell, das beim Sprechen zuhört. So kannst du es wie in der Demo unterbrechen und ihm eine neue Anweisung geben.
    </td>
  </tr>
</table>
</div>

<h2 id="community">Community</h2>

<p>Scanne einen QR-Code mit WeChat, um einer AnyDive-Diskussionsgruppe beizutreten. Scanne die Codes für die Gruppen 1 und 2 vor dem 24. Dezember 2026 und den Code für Gruppe 3 vor dem 27. Dezember 2026.</p>

<p align="center">
  <a href="docs/media/anydive-wechat-group.jpg"><img src="docs/media/anydive-wechat-group.jpg" width="258" alt="WeChat-QR-Code für die AnyDive-Diskussionsgruppe 1"></a>
  <a href="docs/media/anydive-wechat-group-2.jpg"><img src="docs/media/anydive-wechat-group-2.jpg" width="258" alt="WeChat-QR-Code für die AnyDive-Diskussionsgruppe 2"></a>
  <a href="docs/media/anydive-wechat-group-3.jpg"><img src="docs/media/anydive-wechat-group-3.jpg" width="265" alt="WeChat-QR-Code für die AnyDive-Diskussionsgruppe 3"></a>
</p>

## GitHub-Sterne im Zeitverlauf

<p align="center">
  <a href="https://www.star-history.com/?repos=jd-opensource%2FAnyDive&amp;type=date">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=jd-opensource/AnyDive&amp;type=date&amp;theme=dark">
      <img src="https://api.star-history.com/chart?repos=jd-opensource/AnyDive&amp;type=date" alt="Entwicklung der Gesamtzahl der GitHub-Sterne für AnyDive" width="800">
    </picture>
  </a>
</p>

## Danksagung

Vielen Dank an alle, die [OpenSky](https://github.com/saadkamal/opensky) und [Freefall](https://github.com/walidboulanouar/freefall) entwickelt und ihre Arbeit öffentlich zugänglich gemacht haben.

## Entwicklung und Lizenzen

[Quellcode der Desktop-App](anydive/) · [Android-Fernsteuerung](mobile_anydive/README.md) · [Android-Smartphone](mobile_anydive/PHONE_EN.md) · [Simulationsbenchmarks und Bewertung](benchmarks/README.md) · [Lizenz der Desktop-App](anydive/LICENSE) · [Hinweise zu Drittanbietern](anydive/NOTICE.md) · [Hinweise zu Simulationsdaten](benchmarks/NOTICE)

## Mitwirkende

**JoyAI-Team**

*Die Namen sind alphabetisch nach Nachnamen geordnet.*

Wenzheng Chang<sup>1,5</sup>, Shuai Dong<sup>1,2,3</sup>, Caoyuan Ma<sup>1,7</sup>, Wenqi Shao<sup>1</sup> (Leitung), Haiyuan Wan<sup>1,4</sup>, Jiaqi Wang<sup>1</sup>, Xuehui Wang<sup>1</sup>, Taiqiang Wu<sup>1,8</sup>, Ji Zhao<sup>1,2,6</sup>, Yongfu Zhu<sup>1</sup>

<sup>1</sup> JD.com · <sup>2</sup> Shanghai Innovation Institute · <sup>3</sup> Fudan University<br>
<sup>4</sup> Tsinghua University · <sup>5</sup> Shanghai Jiao Tong University<br>
<sup>6</sup> University of Science and Technology of China · <sup>7</sup> The University of Tokyo<br>
<sup>8</sup> The University of Hong Kong

Kontakt weqish@gmail.com (Wenqi Shao)

Vielen Dank an alle, die Code, Tests und Dokumentation zu AnyDive beitragen. [Alle Mitwirkenden anzeigen](https://github.com/jd-opensource/AnyDive/graphs/contributors)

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
