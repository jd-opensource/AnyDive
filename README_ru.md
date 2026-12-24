<p align="center">
  <a href="README.md">English</a>&nbsp;·
  <a href="README_zh.md">简体中文</a>&nbsp;·
  <a href="README_ja.md">日本語</a>&nbsp;·
  <a href="README_ko.md">한국어</a>&nbsp;·
  <a href="README_de.md">Deutsch</a>&nbsp;·
  <a href="README_es.md">Español</a>&nbsp;·
  <a href="README_fr.md">Français</a>&nbsp;·
  <strong>Русский</strong>
</p>

<h1 align="center">
  <img src="docs/media/anydive-light.svg#gh-light-mode-only" alt="AnyDive" width="320">
  <img src="docs/media/anydive-dark.svg#gh-dark-mode-only" alt="AnyDive" width="320">
</h1>

<p align="center">
  <sub>Проект <strong>Joy Future Academy</strong></sub>
</p>

<p align="center">
  <a href="https://github.com/jd-opensource/AnyDive/releases" title="Общее число загрузок всех файлов релизов на GitHub, включая установщики и файлы контрольных сумм"><img src="https://img.shields.io/github/downloads/jd-opensource/AnyDive/total?label=%D0%97%D0%B0%D0%B3%D1%80%D1%83%D0%B7%D0%BA%D0%B8%20%D1%80%D0%B5%D0%BB%D0%B8%D0%B7%D0%BE%D0%B2&amp;logo=github&amp;logoColor=white&amp;labelColor=151C2C&amp;color=3454F5" alt="Загрузки релизов"></a>
</p>

<p align="center">
  <strong>Any OS. Any device. CUA and RUA. One unified framework.</strong><br>
  Управляйте компьютерами и роботами голосом в реальном времени. В любой момент можно прервать задачу, изменить указания или продолжить работу.
</p>

<p align="center">
  <a href="https://github.com/jd-opensource/AnyDive/releases/download/macos-v0.1.0-preview.5/AnyDive-mac-arm64.dmg"><img src="https://img.shields.io/badge/%D0%A1%D0%BA%D0%B0%D1%87%D0%B0%D1%82%D1%8C%20%D0%B4%D0%BB%D1%8F%20macOS-151C2C?style=for-the-badge&amp;logo=apple&amp;logoColor=white" alt="Скачать AnyDive для macOS"></a>
  <a href="https://github.com/jd-opensource/AnyDive/releases/download/windows-v0.1.0-preview.7/AnyDive-0.1.0-preview.7-win-x64-Setup.exe"><img src="https://img.shields.io/badge/Windows%20x64%20%C2%B7%20%D0%9F%D1%80%D0%B5%D0%B2%D1%8C%D1%8E-2458B5?style=for-the-badge&amp;logoColor=white" alt="Скачать предварительную версию для Windows x64"></a>
  <a href="https://github.com/jd-opensource/AnyDive/releases/download/android-v0.1.16-preview.1/AnyDive-0.1.16-android.apk"><img src="https://img.shields.io/badge/Android%20APK%20%C2%B7%20%D0%9F%D1%80%D0%B5%D0%B2%D1%8C%D1%8E-14764A?style=for-the-badge&amp;logo=android&amp;logoColor=white" alt="Скачать APK предварительной версии для Android"></a>
  <a href="#rua-setup"><img src="https://img.shields.io/badge/%D0%94%D0%B5%D0%BC%D0%BE%D0%BD%D1%81%D1%82%D1%80%D0%B0%D1%86%D0%B8%D0%B8%20%D1%80%D0%BE%D0%B1%D0%BE%D1%82%D0%BE%D0%B2-3454F5?style=for-the-badge" alt="Попробовать управление роботами"></a>
  <a href="#community"><img src="https://img.shields.io/badge/%D0%93%D1%80%D1%83%D0%BF%D0%BF%D0%B0%20%D0%B2%20WeChat-1F7853?style=for-the-badge&amp;logo=wechat&amp;logoColor=white" alt="Вступить в группу AnyDive в WeChat"></a>
</p>

https://github.com/user-attachments/assets/124c2957-7669-4ac8-a769-6c9ccf7e65ea

[Обзор AnyDive](docs/media/AnyDive-Full.mp4) · [Робот за клавиатурой](https://drive.google.com/file/d/1ss8_llo8nzX8eKXD6pDH1stv-4O5nuXp/view) · [Выпуск macOS Preview 5](https://github.com/jd-opensource/AnyDive/releases/tag/macos-v0.1.0-preview.5) · [Проверка установщика для Mac](artifacts/anydive-macos-arm64/README.md#en)

## Сравнение возможностей

| Возможность | OpenSky | Freefall | **AnyDive** |
| :--- | :---: | :---: | :---: |
| Управление голосом в реальном времени | ✅ | ✅ | **✅** |
| Выполнение действий по мере поступления команд | ✅ | ✅ | **✅** |
| Приостановка следующего ввода, как только устройство обнаружит речь | ❌ | ❌ | **✅** |
| Учёт уже введённых символов при прерывании набора текста | ❌ | ❌ | **✅** |
| Ответ на вопрос без дополнительных действий с последующим возвратом к исходной задаче | ❌ | ❌ | **✅** |
| Удалённое управление Android через AndroidWorld | ❌ | ❌ | **✅** |
| Моделирование работы одного или двух манипуляторов в LIBERO и RoboDojo | ❌ | ❌ | **✅** |
| Пересмотр плана действий во время движения робота | ❌ | ❌ | **✅** |
| Управление компьютером с помощью виртуального робота в ROSWorld | ❌ | ❌ | **✅** |
| Анализ траекторий робота и выставление баллов | ❌ | ❌ | **✅** |

<sub>✅ Поддерживается　·　❌ В сравниваемых версиях аналогичная функция не подтверждена</sub>

## Начало работы

AnyDive объединяет агентов для работы на компьютере **(Computer-Use Agents, CUA)** и агентов для управления роботами **(Robot-Use Agents, RUA)**. Можно уточнять задачу голосом или текстом прямо во время её выполнения, когда агент работает в нескольких приложениях или направляет робота за клавиатурой.

| Задача | С чего начать | Что понадобится |
| --- | --- | --- |
| **Управлять компьютером голосом в реальном времени** — от коротких команд до задач в нескольких приложениях | [Настройка macOS](#anydive-macos) · [Предварительная версия для Windows](https://github.com/jd-opensource/AnyDive/releases/tag/windows-v0.1.0-preview.7) | Mac с чипом Apple или Windows 11 x64 |
| **Управлять телефоном Android голосом или текстом** | [Предварительная версия для Android](https://github.com/jd-opensource/AnyDive/releases/tag/android-v0.1.16-preview.1) · [Настройка Mac и сопряжение устройств](mobile_anydive/PHONE_EN.md) | Телефон с Android 13 или новее и Mac |
| **Управлять виртуальными роботами голосом**, чтобы они захватывали и перемещали предметы одним или двумя манипуляторами | [RUA ① · LIBERO и RoboDojo](#rua-manipulation) | Сервер симуляции под Linux и браузер |
| **Поручить роботу работу за компьютером** с виртуальной мышью и клавиатурой и менять указания в процессе | [RUA ② · ROSWorld](#rua-computer) | Сервер с графическим процессором NVIDIA и браузер |

Настольное приложение доступно для Mac с чипом Apple, а для Windows 11 x64 есть предварительная версия. Демонстрации RUA запускаются на серверах симуляции и управляются из браузера.

<a id="anydive-android"></a>

## AnyDive для Android

1. Скачайте APK и `SHA256SUMS.txt` со страницы [предварительной версии для Android](https://github.com/jd-opensource/AnyDive/releases/tag/android-v0.1.16-preview.1). Сверьте контрольную сумму и установите APK на тестовый телефон с Android 13 или новее.
2. Следуя [инструкции для телефона](mobile_anydive/PHONE_EN.md), запустите на Mac соответствующую версию серверной части. Подключите оба устройства к одной доверенной локальной сети и выполните сопряжение с помощью строки, сгенерированной на Mac.
3. Начните в режиме чтения с команды «Опиши этот экран». После включения управления AnyDive сможет выполнять жесты и отправлять сообщения в разных приложениях. Mac передаёт в OpenAI снимки экрана, инструкции и, если включён микрофон, звук с него.

<a id="anydive-windows"></a>

## AnyDive для Windows

1. В разделе **Releases** откройте предварительную версию для Windows x64. Скачайте файл с именем, оканчивающимся на `-win-x64-Setup.exe`. У этой сборки нет цифровой подписи, поэтому Windows может предупредить о том, что издатель неизвестен. Перед запуском сравните хеш SHA-256 файла с контрольной суммой на странице релиза, затем установите приложение для своей учётной записи.
2. Нажмите **Ctrl + Space**, чтобы открыть панель, и настройте модель для работы с изображениями в **Settings → Connection**. При отправке задачи выбранное изображение экрана передаётся поставщику модели. AnyDive может сразу начать выполнять щелчки мышью, вводить текст, отправлять и удалять данные.
3. Откройте пустой документ и выберите его окно в **Entire desktop**. Попробуйте команду «Введи Sample и проверь результат». Чтобы изменить задачу, введите уточнение и нажмите **Enter**. Для паузы нажмите **Esc**, для продолжения введите «continue».

Настройка микрофона, выбор области захвата и сборка из исходного кода описаны в [руководстве для Windows](anydive/docs/windows.md).

<a id="anydive-macos"></a>

## AnyDive для Mac

1. Скачайте [macOS Preview 5 для Mac с чипом Apple](https://github.com/jd-opensource/AnyDive/releases/download/macos-v0.1.0-preview.5/AnyDive-mac-arm64.dmg) и [соответствующий файл SHA-256](https://github.com/jd-opensource/AnyDive/releases/download/macos-v0.1.0-preview.5/AnyDive-mac-arm64.dmg.sha256). [Проверьте установщик](artifacts/anydive-macos-arm64/README.md#en), откройте образ диска и перетащите **AnyDive** в папку **Программы**. Это сборка для разработки с подписью ad hoc. Она не прошла нотариальное заверение Apple. После обновления macOS может повторно запросить разрешения.
2. Откройте **Settings → Connection**. Выберите **Pilot · Vision & voice**, чтобы отдельно настроить сервисы обработки изображений и речи. Модель должна принимать изображения и поддерживать вызов инструментов. Голосовой ввод можно оставить выключенным и вводить команды с клавиатуры. Для работы с API OpenAI выберите **OpenAI-compatible API**, укажите базовый URL `https://api.openai.com/v1`, введите ключ API и идентификатор доступной вам модели с поддержкой изображений. Нажмите **Save changes**. Чтобы переключить интерфейс на упрощённый китайский, откройте **Preferences → Interface language**.
3. В разделе **Permissions** разрешите **Screen capture**, чтобы AnyDive видел экран, и **Accessibility**, чтобы он мог использовать клавиатуру и мышь. Нажмите **Recheck**. Доступ к микрофону нужен только для голосовых команд.
4. Включите **Vision** на плавающей панели. В режиме **Preview** можно посмотреть план. Для выполнения переключитесь на **Control**. Попробуйте команду «Открой калькулятор и умножь 37 на 16». На экране должно появиться **592**.
5. Для голосовых команд в **Voice input** выберите **Apple Speech** или сервис с поддержкой Realtime. Для Apple Speech выберите язык, проверьте доступность и при появлении запроса разрешите распознавание речи. Нажмите на микрофон и говорите.
6. Если Pilot спросит, какой элемент вы имеете в виду, ответьте голосом, напишите ответ или выберите вариант. Перед продолжением Pilot сделает новый снимок экрана. Включите озвучивание кнопкой с динамиком и попробуйте прервать его словами «Только заголовок». Если эхоподавление недоступно, перед началом речи нажмите на динамик, чтобы остановить воспроизведение. Нажмите `Esc` один раз для паузы и ещё раз в течение секунды для завершения сеанса. Уже выполненные действия сохранятся.
7. **Кнопка со значком пульса** включена по умолчанию. Когда плавающая панель скрыта, в строке меню Mac видны текущий этап задачи и прошедшее время. **Listening** означает, что микрофон ждёт команду. Включить или скрыть индикацию можно кнопкой со значком пульса или через меню AnyDive.

По умолчанию Pilot хранит на устройстве инструкции, действия и ответы для последних 50 задач. В **Settings → History** можно приостановить запись, сбросить контекст сеанса или удалить историю. Если из первых слов ясно, какое приложение нужно открыть, Pilot может запустить поддерживаемое приложение до того, как вы закончите фразу. Функцию можно отключить в настройках подключения.

Apple Speech преобразует речь в текст на Mac. Если вы выберете облачный голосовой сервис, он получит звук с микрофона. Модель, выполняющая задачу, получает инструкции, включая расшифровки речи, и необходимые снимки экрана. В начале сеанса Pilot также передаёт распознанные сочетания клавиш для Spotlight, Raycast и смены источника ввода, а также клавиши, зарезервированные AnyDive. Сначала попробуйте приложение на рабочем столе без конфиденциальных данных. См. [настройку настольного приложения и сборку из исходного кода](anydive/README.md).

<a id="rua-setup"></a>

## Подготовка демонстраций AnyDive RUA

Клонируйте эту ветку на сервере симуляции. Команда пропускает установщик для Mac и демонстрационное видео из Git LFS. В каждом терминале начинайте работу из корневого каталога репозитория.

```bash
GIT_LFS_SKIP_SMUDGE=1 git clone --single-branch --branch main https://github.com/jd-opensource/AnyDive.git AnyDive
cd AnyDive
```

- **Доступ к моделям** — В терминале сервера задайте `OPENAI_API_KEY` или укажите в `ANYDIVE_KEY_FILE` путь к существующему файлу ключа на сервере. У каждой демонстрации свои настройки модели, и каждой нужен доступ к учётным данным. Проверьте, что вашей учётной записи доступны модели с указанными идентификаторами.
- **Браузер** — Используйте Chrome или Edge. В примерах используются порты `8772`, `8773` и `8774`, чтобы можно было открыть все три страницы одновременно. Если сервер удалённый, перенаправьте нужные порты в VS Code или выполните следующую команду на своём компьютере. Замените `user@host` адресом назначения SSH и оставьте туннель открытым.

```bash
ssh -N -L 8772:127.0.0.1:8772 -L 8773:127.0.0.1:8773 -L 8774:127.0.0.1:8774 user@host
```

<a id="rua-manipulation"></a>

## AnyDive RUA ① · Захват и перемещение предметов

LIBERO и RoboDojo используют общую консоль `benchmarks live`. На компьютере с Linux, где будет работать консоль, создайте окружение Python 3.11 и выберите симулятор. Для первой пробы с одним манипулятором достаточно раздела LIBERO.

```bash
python3.11 -m venv .venv
.venv/bin/python -m pip install -r requirements-test.txt
.venv/bin/python -m benchmarks list
```

В примерах используется [эта конфигурация модели для обработки изображений](benchmarks/registry/gpt-6.1-terra.yaml). Выберите [другую конфигурацию](benchmarks/registry/) или замените `--model-config` и путь к файлу параметрами `--base-url` и `--model`. Для отдельного выбора голосовой модели и модели распознавания речи используйте `--voice-model` и `--transcription-model`. Если сервис поддерживает только работу с изображениями, добавьте `--no-realtime-voice` для распознавания речи в браузере.

### LIBERO · Один манипулятор · 8772

С Mesa симулятор LIBERO может работать на центральном процессоре. В Linux запустите [установщик](benchmarks/deploy/libero/install_libero.sh) с помощью Bash 4.4 или новее. Он подготовит изолированное окружение симулятора в `.rua_work/` и проверит запуск.

```bash
bash benchmarks/deploy/libero/install_libero.sh
```

```bash
.venv/bin/python -m benchmarks live \
  --benchmark libero --split smoke --episode-index 0 \
  --model-config benchmarks/registry/gpt-6.1-terra.yaml \
  --reasoning-effort low --port 8772
```

Откройте [консоль LIBERO](http://localhost:8772). Когда вы увидите общий план стола и изображение с камеры на запястье манипулятора, нажмите **Use scene goal**, затем **Send**. Во время движения скажите или напишите «Остановись прямо над предметом. Пока не бери его». Проверьте по камере на запястье, где остановился манипулятор.

### RoboDojo · Два манипулятора · 8773

Для RoboDojo нужны графический процессор NVIDIA и Isaac Sim 5.1. Если у вас уже есть доверенный HTTP-мост, перейдите к терминалу B и используйте адрес моста, доступный из консоли.

<details>
<summary>Первоначальная настройка симулятора с двумя манипуляторами</summary>

Запустите [установщик ресурсов](benchmarks/deploy/robodojo/install_robodojo_host.sh) на компьютере с Linux и доступом в интернет. Убедитесь, что на диске достаточно места для ресурсов сцен.

```bash
bash benchmarks/deploy/robodojo/install_robodojo_host.sh --with-assets
```

Подключите репозиторий и `.rua_work/` к контейнеру Isaac Sim 5.1 с доступом к графическому процессору. В контейнере запустите [скрипт настройки](benchmarks/deploy/robodojo/setup_robodojo_sim_pod.sh) из корня репозитория. Если ресурсы смонтированы в другом каталоге, укажите путь к нему в `WORK_DIR` и при настройке, и при запуске.

```bash
bash benchmarks/deploy/robodojo/setup_robodojo_sim_pod.sh
```

</details>

**Терминал A** — Запустите [HTTP-мост](benchmarks/deploy/robodojo/robodojo_http_bridge.py) в окружении симулятора. В этом примере мост и консоль используют общий петлевой интерфейс. Если они работают в разных контейнерах, используйте доверенную частную сеть и не открывайте порт моста для внешних подключений.

```bash
python3 benchmarks/deploy/robodojo/robodojo_http_bridge.py --host 127.0.0.1 --port 18766 --gpu 0
```

**Терминал B** — Проверьте мост из окружения консоли. Когда получите ответ `OK`, запустите демонстрацию.

```bash
curl -fsS http://127.0.0.1:18766/health
.venv/bin/python -m benchmarks live \
  --benchmark robodojo --backend http --robodojo-bridge-url http://127.0.0.1:18766 \
  --split smoke --episode-index 1 \
  --model-config benchmarks/registry/gpt-6.1-terra.yaml \
  --reasoning-effort low --port 8773
```

Откройте [консоль RoboDojo](http://localhost:8773). Пример начинается со второй сцены `align_blocks`. Попробуйте команду «Выложи блоки на столе в ряд, используя оба манипулятора». Переключайтесь между камерами на левом и правом запястьях, чтобы увидеть захваты. Для тренировки захвата предметов выберите `general_pickup` в меню сцен.

**В обеих демонстрациях на столе используются одинаковые элементы управления.** Нажмите **Start voice**, чтобы дать дополнительные указания. Новая цель вступит в силу после распознавания речи. **Stop motion** останавливает движение и отключает голосовой ввод. **Clear context** очищает диалог, а **Reset scene** возвращает симуляцию в исходное состояние. См. [управление консолью, запись и пакетную оценку](benchmarks/README.md).

<a id="rua-computer"></a>

## AnyDive RUA ② · Управление роботом за клавиатурой и мышью

[Посмотреть демонстрацию ROSWorld](https://drive.google.com/file/d/1ss8_llo8nzX8eKXD6pDH1stv-4O5nuXp/view) · [Установка](benchmarks/sim/rosworld/README.md#installation) · [Настройка робота и камер](benchmarks/sim/rosworld/rosworld.yaml)

ROSWorld выводит экран виртуальной машины Ubuntu на виртуальный монитор. Вы и модель видите одни и те же изображения с четырёх камер. Модель направляет манипулятор по этим изображениям. Когда манипулятор перемещает виртуальную мышь или нажимает клавишу, виртуальная машина получает соответствующий ввод. Вы управляете демонстрацией из консоли в браузере.

### Запуск ROSWorld · 8774

По [инструкции по установке](benchmarks/sim/rosworld/README.md#installation) подготовьте компьютер с Ubuntu x86-64, графический процессор NVIDIA с поддержкой RTX и Vulkan, Isaac Sim 5.1, QEMU и образ виртуальной машины Ubuntu. Отдельно получите ресурсы ROSWorld и задайте `ROSWORLD_REPO_URL` по инструкции. У этой демонстрации отдельное окружение `.runtime/venv` и собственные файлы конфигурации.

Проверьте значения `provider`, `openai.decision_model`, `voice_model` и `transcription_model` в [rosworld.yaml](benchmarks/sim/rosworld/rosworld.yaml). Для локальной модели следуйте [руководству по настройке](benchmarks/sim/rosworld/README.md#models-and-existing-installations) и укажите `provider: local`. Если вы принимаете условия лицензии NVIDIA, выполните предварительную проверку и запустите демонстрацию.

```bash
cd benchmarks/sim/rosworld
export OMNI_KIT_ACCEPT_EULA=YES
./run.sh --check --config rosworld.yaml
./run.sh --demo --config rosworld.yaml --port 8774
```

Откройте [консоль ROSWorld](http://localhost:8774) и дождитесь появления изображений с четырёх камер. Первый запуск может занять время, пока Isaac Sim загружает расширения и компилирует шейдеры.

### Как изменить команду во время набора текста

1. Введите «Открой текстовый редактор» и нажмите **Send** или нажмите **Start voice** и произнесите команду. Посмотрите, как манипулятор двигает мышь, и следите за указателем на рабочем столе Ubuntu.
2. Когда окно редактора станет активным, произнесите команду «Напечатай LOL заглавными буквами».
3. Как только появится `LO`, скажите «Лучше напиши LOVE. Оставь первые две буквы и добавь только VE». Посмотрите, какие клавиши робот нажмёт дальше, и проверьте результат.
4. Нажмите **Stop motion**, чтобы прервать задачу. Если клавиатура или мышь сдвинулись, нажмите **Reset devices**. Манипулятор и устройства вернутся в исходное положение, а указатель переместится в центр экрана. Открытые окна останутся на месте.

По умолчанию используется один манипулятор Franka со щупом (`franka_probe`). Чтобы попробовать два манипулятора ARX-X5 из видео ROSWorld, [установите ресурсы X5](benchmarks/sim/rosworld/README.md#x5-setup) и укажите [dual.yaml](benchmarks/sim/rosworld/dual.yaml) в командах проверки и запуска. Также можно [выбрать два манипулятора Franka с многопалыми кистями](benchmarks/sim/rosworld/README.md#choose-a-robot).

## API и устранение неполадок

Обе консоли поддерживают HTTP и WebSocket. Выполните команды на сервере консоли. Для переключения между демонстрациями меняйте порт. В запросах на запись заголовок `Origin` должен совпадать с адресом сервера.

```bash
base=http://127.0.0.1:8774
curl -fsS "$base/state"
curl -fsS -H "Origin: $base" -H 'Content-Type: application/json' \
  -d '{"text":"Open a text editor"}' "$base/instruction"
```

| Действие | LIBERO / RoboDojo | ROSWorld |
| --- | --- | --- |
| Получить состояние и текущее изображение | `GET /state`, `GET /eye` | Аналогично |
| Передавать кадры и звук | WebSocket `/frames`, `/voice` | Аналогично |
| Остановить движение | `POST /stop` | `POST /instruction` с телом `{"text":""}` |
| Очистить контекст | `POST /clear` | Аналогично |
| Сбросить состояние | `POST /reset` сбрасывает сцену. При необходимости передайте `{"episode_index":0}` | `POST /reset` возвращает робота и устройства ввода в исходное положение |

- **Консоль открывается без изображения.** Проверьте `status` и `frame_seq` в `/state`. Если номер кадра растёт, новые изображения поступают. Для RoboDojo проверьте ответ моста по адресу `/health`. Для ROSWorld просмотрите вывод `./run.sh --check`.
- **Поток останавливается после первого кадра.** Если вы подключаетесь к `/frames` из собственного клиента, после каждого двоичного JPEG отправляйте текст `next`, чтобы запросить следующий кадр. Для WebSocket также требуется совпадение `Origin` с адресом сервера.
- **Текстовые команды работают, а голосовые нет.** Проверьте доступ браузера к микрофону и настройки моделей. Для `/voice` нужна поддержка звука в реальном времени на сервере. При использовании распознавания речи в браузере преобразованием речи в текст занимается браузер. Облачные демонстрации отправляют команды и изображения симуляции выбранному поставщику, а при включении облачной обработки речи передают и звук.

## Запуск проверок без симулятора

В корне репозитория используйте созданное ранее окружение `.venv`. Первая команда проверяет консоль для работы с предметами на столе и её протокол с помощью имитации серверной части. Вторая использует локальную тестовую модель для проверки передачи кадров, доставки команд и прерывания действий в ROSWorld. Обе проверки работают без ключей API. Для полноценных демонстраций требуются ресурсы соответствующих симуляторов.

```bash
.venv/bin/python -B -m unittest discover -s benchmarks/tests -q
.venv/bin/python -B benchmarks/sim/rosworld/check_stream.py
```

## Планы развития

<div align="center">
<table>
  <tr>
    <td align="center" width="25%">
      <img src="https://cdn.simpleicons.org/apple/808890" width="36" height="36" alt=""><br>
      <strong>macOS</strong><br>
      <sub>✓ Доступно</sub><br>
      <a href="https://github.com/jd-opensource/AnyDive/releases/download/macos-v0.1.0-preview.5/AnyDive-mac-arm64.dmg">Установщик для Mac с чипом Apple</a>
    </td>
    <td align="center" width="25%">
      <img src="https://cdn.jsdelivr.net/gh/devicons/devicon@v2.17.0/icons/android/android-original.svg" width="36" height="36" alt=""><br>
      <strong>Мобильные устройства</strong><br>
      <sub>Android 13 и новее · Сервер на Mac</sub><br>
      <a href="mobile_anydive/PHONE_EN.md">Настройка телефона Android</a>
    </td>
    <td align="center" width="25%">
      <img src="https://cdn.jsdelivr.net/gh/devicons/devicon@v2.17.0/icons/windows11/windows11-original.svg" width="36" height="36" alt=""><br>
      <strong>Windows</strong><br>
      <sub>Доступна предварительная версия</sub><br>
      <a href="https://github.com/jd-opensource/AnyDive/releases/tag/windows-v0.1.0-preview.7">Предварительная версия для Windows 11 x64</a>
    </td>
    <td align="center" width="25%">
      <img src="https://cdn.jsdelivr.net/gh/devicons/devicon@v2.17.0/icons/linux/linux-original.svg" width="36" height="36" alt=""><br>
      <strong>Linux</strong><br>
      <sub>◷ Скоро</sub><br>
      <a href="anydive/docs/linux.md">Сборка из исходного кода</a>
    </td>
  </tr>
  <tr>
    <td colspan="4" align="center">
      <strong>🎙️ Полнодуплексная речевая модель</strong><br>
      Мы разрабатываем модель, которая сможет слушать и говорить одновременно. Вы сможете прервать её и изменить указания, как в демонстрации.
    </td>
  </tr>
</table>
</div>

<h2 id="community">Сообщество</h2>

<p>Отсканируйте QR-код в WeChat, чтобы вступить в группу обсуждения AnyDive. Коды групп 1 и 2 нужно отсканировать до 24 декабря 2026 года, а код группы 3 — до 27 декабря 2026 года.</p>

<p align="center">
  <a href="docs/media/anydive-wechat-group.jpg"><img src="docs/media/anydive-wechat-group.jpg" width="258" alt="QR-код WeChat для группы обсуждения AnyDive № 1"></a>
  <a href="docs/media/anydive-wechat-group-2.jpg"><img src="docs/media/anydive-wechat-group-2.jpg" width="258" alt="QR-код WeChat для группы обсуждения AnyDive № 2"></a>
  <a href="docs/media/anydive-wechat-group-3.jpg"><img src="docs/media/anydive-wechat-group-3.jpg" width="265" alt="QR-код WeChat для группы обсуждения AnyDive № 3"></a>
</p>

## Динамика звёзд на GitHub

<p align="center">
  <a href="https://www.star-history.com/?repos=jd-opensource%2FAnyDive&amp;type=date">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=jd-opensource/AnyDive&amp;type=date&amp;theme=dark">
      <img src="https://api.star-history.com/chart?repos=jd-opensource/AnyDive&amp;type=date" alt="Изменение общего числа звёзд AnyDive на GitHub со временем" width="800">
    </picture>
  </a>
</p>

## Благодарности

Благодарим создателей и участников проектов [OpenSky](https://github.com/saadkamal/opensky) и [Freefall](https://github.com/walidboulanouar/freefall) за то, что они поделились результатами своей работы.

## Разработка и лицензии

[Исходный код настольного приложения](anydive/) · [Удалённое управление Android](mobile_anydive/README.md) · [Телефон Android](mobile_anydive/PHONE_EN.md) · [Тестирование и оценка симуляций](benchmarks/README.md) · [Лицензия настольного приложения](anydive/LICENSE) · [Уведомления о сторонних компонентах](anydive/NOTICE.md) · [Уведомления о ресурсах симуляции](benchmarks/NOTICE)

## Участники проекта

**Команда JoyAI**

*Участники перечислены в алфавитном порядке по фамилиям.*

Wenzheng Chang<sup>1,5</sup>, Shuai Dong<sup>1,2,3</sup>, Caoyuan Ma<sup>1,7</sup>, Wenqi Shao<sup>1</sup> (руководитель проекта), Haiyuan Wan<sup>1,4</sup>, Jiaqi Wang<sup>1</sup>, Xuehui Wang<sup>1</sup>, Taiqiang Wu<sup>1,8</sup>, Ji Zhao<sup>1,2,6</sup>, Yongfu Zhu<sup>1</sup>

<sup>1</sup> JD.com · <sup>2</sup> Shanghai Innovation Institute · <sup>3</sup> Fudan University<br>
<sup>4</sup> Tsinghua University · <sup>5</sup> Shanghai Jiao Tong University<br>
<sup>6</sup> University of Science and Technology of China · <sup>7</sup> The University of Tokyo<br>
<sup>8</sup> The University of Hong Kong

Контакт для связи weqish@gmail.com (Wenqi Shao)

Спасибо всем, кто помогает писать код, тесты и документацию AnyDive. [Все участники проекта](https://github.com/jd-opensource/AnyDive/graphs/contributors)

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
