<p align="center">
  <a href="README.md">English</a>&nbsp;·
  <a href="README_zh.md">简体中文</a>&nbsp;·
  <a href="README_ja.md">日本語</a>&nbsp;·
  <a href="README_ko.md">한국어</a>&nbsp;·
  <a href="README_de.md">Deutsch</a>&nbsp;·
  <strong>Español</strong>&nbsp;·
  <a href="README_fr.md">Français</a>&nbsp;·
  <a href="README_ru.md">Русский</a>
</p>

<h1 align="center">
  <img src="docs/media/anydive-light.svg#gh-light-mode-only" alt="AnyDive" width="320">
  <img src="docs/media/anydive-dark.svg#gh-dark-mode-only" alt="AnyDive" width="320">
</h1>

<p align="center">
  <sub>Un proyecto de <strong>Joy Future Academy</strong></sub>
</p>

<p align="center">
  <a href="https://github.com/jd-opensource/AnyDive/releases" title="Descargas totales de los archivos publicados en GitHub, incluidos los instaladores y los archivos de sumas de verificación"><img src="https://img.shields.io/github/downloads/jd-opensource/AnyDive/total?label=Descargas%20de%20versiones&amp;logo=github&amp;logoColor=white&amp;labelColor=151C2C&amp;color=3454F5" alt="Descargas de versiones"></a>
</p>

<p align="center">
  <strong>Any OS. Any device. CUA and RUA. One unified framework.</strong><br>
  Controla ordenadores y robots con la voz en tiempo real. Puedes interrumpir una tarea, corregir las instrucciones o continuar en cualquier momento.
</p>

<p align="center">
  <a href="https://github.com/jd-opensource/AnyDive/releases/download/macos-v0.1.0-preview.5/AnyDive-mac-arm64.dmg"><img src="https://img.shields.io/badge/Descargar%20para%20macOS-151C2C?style=for-the-badge&amp;logo=apple&amp;logoColor=white" alt="Descargar AnyDive para macOS"></a>
  <a href="https://github.com/jd-opensource/AnyDive/releases/download/windows-v0.1.0-preview.7/AnyDive-0.1.0-preview.7-win-x64-Setup.exe"><img src="https://img.shields.io/badge/Windows%20x64%20preliminar-2458B5?style=for-the-badge&amp;logoColor=white" alt="Descargar la versión preliminar para Windows x64"></a>
  <a href="https://github.com/jd-opensource/AnyDive/releases/download/android-v0.1.16-preview.1/AnyDive-0.1.16-android.apk"><img src="https://img.shields.io/badge/APK%20de%20Android%20preliminar-14764A?style=for-the-badge&amp;logo=android&amp;logoColor=white" alt="Descargar el APK de la versión preliminar para Android"></a>
  <a href="#rua-setup"><img src="https://img.shields.io/badge/Demos%20de%20rob%C3%B3tica-3454F5?style=for-the-badge" alt="Probar las demos de robótica"></a>
  <a href="#community"><img src="https://img.shields.io/badge/Grupo%20de%20WeChat-1F7853?style=for-the-badge&amp;logo=wechat&amp;logoColor=white" alt="Unirse al grupo de AnyDive en WeChat"></a>
</p>

https://github.com/user-attachments/assets/124c2957-7669-4ac8-a769-6c9ccf7e65ea

[Demostración de AnyDive](docs/media/AnyDive-Full.mp4) · [Un robot al teclado](https://drive.google.com/file/d/1ss8_llo8nzX8eKXD6pDH1stv-4O5nuXp/view) · [Notas de macOS Preview 5](https://github.com/jd-opensource/AnyDive/releases/tag/macos-v0.1.0-preview.5) · [Verificar el instalador para Mac](artifacts/anydive-macos-arm64/README.md#en)

## Comparación de funciones

| Función | OpenSky | Freefall | **AnyDive** |
| :--- | :---: | :---: | :---: |
| Control por voz en tiempo real | ✅ | ✅ | **✅** |
| Ejecución de acciones a medida que se reciben | ✅ | ✅ | **✅** |
| Suspensión de la siguiente entrada en cuanto el dispositivo detecta que el usuario habla | ❌ | ❌ | **✅** |
| Registro de los caracteres ya escritos al interrumpir la escritura | ❌ | ❌ | **✅** |
| Consultas de solo lectura con reanudación de la tarea original | ❌ | ❌ | **✅** |
| Control remoto de Android mediante AndroidWorld | ❌ | ❌ | **✅** |
| Simulación con uno o dos brazos · LIBERO y RoboDojo | ❌ | ❌ | **✅** |
| Replanificación de las acciones del robot mientras se mueve | ❌ | ❌ | **✅** |
| Manejo de un ordenador con un robot simulado · ROSWorld | ❌ | ❌ | **✅** |
| Evaluación y puntuación de trayectorias del robot | ❌ | ❌ | **✅** |

<sub>✅ Compatible　·　❌ No se ha confirmado una función equivalente en las versiones comparadas</sub>

## Primeros pasos

AnyDive integra en un mismo entorno agentes que manejan ordenadores **(Computer-Use Agents, CUA)** y agentes que controlan robots **(Robot-Use Agents, RUA)**. Puedes dar instrucciones por voz o texto durante la tarea, tanto si el agente trabaja directamente con varias aplicaciones como si guía a un robot ante el teclado.

| Qué quieres hacer | Por dónde empezar | Qué necesitas |
| --- | --- | --- |
| **Controlar el ordenador por voz en tiempo real**, desde órdenes sencillas hasta tareas que abarcan varias aplicaciones | [Configurar macOS](#anydive-macos) · [Versión preliminar para Windows](https://github.com/jd-opensource/AnyDive/releases/tag/windows-v0.1.0-preview.7) | Mac con chip de Apple o Windows 11 x64 |
| **Controlar un teléfono Android por voz o texto** | [Versión preliminar para Android](https://github.com/jd-opensource/AnyDive/releases/tag/android-v0.1.16-preview.1) · [Configurar el Mac y enlazar los dispositivos](mobile_anydive/PHONE_EN.md) | Un teléfono con Android 13 o posterior y un Mac |
| **Guiar robots simulados con la voz** para que alcancen, agarren y muevan objetos con uno o dos brazos | [RUA ① · LIBERO y RoboDojo](#rua-manipulation) | Servidor Linux de simulación y navegador |
| **Pedir a un robot que maneje un ordenador** con un ratón y un teclado simulados y cambiar las instrucciones sobre la marcha | [RUA ② · ROSWorld](#rua-computer) | Servidor con GPU NVIDIA y navegador |

La aplicación de escritorio está disponible para Mac con chip de Apple y en versión preliminar para Windows 11 x64. Las demos de RUA se ejecutan en servidores de simulación y se controlan desde el navegador.

<a id="anydive-android"></a>

## AnyDive para Android

1. Descarga el APK y `SHA256SUMS.txt` de la [versión preliminar para Android](https://github.com/jd-opensource/AnyDive/releases/tag/android-v0.1.16-preview.1). Comprueba la suma de verificación e instala el APK en un teléfono de prueba con Android 13 o posterior.
2. Sigue la [guía del teléfono](mobile_anydive/PHONE_EN.md) para ejecutar el servidor correspondiente en un Mac. Conecta ambos dispositivos a la misma red local de confianza y enlázalos con la cadena que genera el Mac.
3. Empieza en modo de solo lectura y prueba a decir «Describe esta pantalla». Al activar el control, AnyDive puede realizar gestos y enviar mensajes en distintas aplicaciones. El Mac reenvía a OpenAI las capturas de pantalla, las instrucciones y, si lo usas, el audio del micrófono.

<a id="anydive-windows"></a>

## AnyDive para Windows

1. En **Releases**, abre la versión preliminar para Windows x64. Descarga el archivo cuyo nombre termina en `-win-x64-Setup.exe`. La versión preliminar carece de firma y Windows puede mostrar una advertencia sobre el editor. Compara el hash SHA-256 del archivo con la suma publicada antes de ejecutarlo para instalar la aplicación en tu cuenta.
2. Pulsa **Ctrl + Space** para abrir la barra y configura un modelo de visión en **Settings → Connection**. Al enviar una tarea, la vista seleccionada se comparte con el proveedor. AnyDive puede hacer clic, escribir, enviar o eliminar contenido de inmediato.
3. Abre un documento en blanco y selecciona su ventana en **Entire desktop**. Prueba con «Escribe Sample y comprueba el resultado». Para cambiar de instrucción, escribe la corrección y pulsa **Enter**. Pulsa **Esc** para pausar y escribe «continue» para reanudar.

Consulta la [guía de Windows](anydive/docs/windows.md) para configurar el micrófono, definir el área de captura y compilar la aplicación.

<a id="anydive-macos"></a>

## AnyDive para Mac

1. Descarga [macOS Preview 5 para Mac con chip de Apple](https://github.com/jd-opensource/AnyDive/releases/download/macos-v0.1.0-preview.5/AnyDive-mac-arm64.dmg) y el [archivo SHA-256 correspondiente](https://github.com/jd-opensource/AnyDive/releases/download/macos-v0.1.0-preview.5/AnyDive-mac-arm64.dmg.sha256). [Verifica el instalador](artifacts/anydive-macos-arm64/README.md#en), abre la imagen de disco y arrastra **AnyDive** a **Aplicaciones**. Esta versión de desarrollo lleva una firma ad hoc y no cuenta con la certificación notarial de Apple. Es posible que macOS vuelva a solicitar permisos después de una actualización.
2. Abre **Settings → Connection**. Elige **Pilot · Vision & voice** para configurar por separado los proveedores de visión y de voz. El modelo de visión debe admitir imágenes de entrada y llamadas a herramientas. También puedes dejar la voz desactivada y escribir las órdenes. Para usar la API de OpenAI, selecciona **OpenAI-compatible API**, configura `https://api.openai.com/v1` como URL base e introduce tu clave de API y el ID de un modelo de visión al que tengas acceso. Pulsa **Save changes**. Para cambiar la interfaz a chino simplificado, ve a **Preferences → Interface language**.
3. En **Permissions**, permite **Screen capture** para que AnyDive vea la pantalla y **Accessibility** para que pueda usar el teclado y el ratón. Pulsa **Recheck**. Solo necesitas conceder acceso al micrófono si vas a dar órdenes por voz.
4. Activa **Vision** en la barra flotante. **Preview** muestra el plan. Pasa a **Control** para ejecutarlo. Prueba con «Abre la calculadora y multiplica 37 por 16». Deberías ver **592**.
5. Para dar órdenes por voz, elige **Apple Speech** o un proveedor Realtime en **Voice input**. Con Apple Speech, elige un idioma, comprueba su disponibilidad y permite el reconocimiento de voz cuando se te solicite. Pulsa el micrófono para hablar.
6. Si Pilot te pregunta a qué elemento te refieres, responde de viva voz, escribe o selecciona una opción. Pilot toma otra captura de pantalla antes de continuar. Activa la narración con el botón del altavoz e interrúmpela diciendo «Solo el título». Si la cancelación de eco no está disponible, pulsa el altavoz para detener la reproducción antes de hablar. Pulsa `Esc` una vez para pausar y otra vez antes de que pase un segundo para terminar la sesión. Las acciones realizadas se conservan.
7. El **botón con el símbolo de pulso** está activado de forma predeterminada. Al ocultarse la barra flotante, la barra de menús del Mac muestra la fase de la tarea y el tiempo transcurrido. **Listening** indica que el micrófono espera instrucciones. Puedes cambiar esta opción con el botón de pulso o desde el menú de AnyDive.

De forma predeterminada, Pilot guarda en el equipo las instrucciones, acciones y respuestas de hasta 50 tareas. En **Settings → History** puedes pausar el registro, restablecer el contexto de la sesión o borrar el historial. Si las primeras palabras identifican claramente una aplicación compatible, Pilot puede abrirla antes de que termines de hablar. Puedes desactivar esta función en Connection.

Apple Speech transcribe el audio en tu Mac. Si eliges un servicio de voz en la nube, este recibe el audio del micrófono. El modelo que realiza la tarea recibe las instrucciones, incluidas las transcripciones, y las capturas de pantalla necesarias. Al iniciar la sesión, Pilot también comparte los atajos que detecta para Spotlight, Raycast y el cambio de fuente de entrada, además de las teclas reservadas por AnyDive. Empieza con un escritorio sin información confidencial. Consulta la [guía de configuración y compilación de la aplicación de escritorio](anydive/README.md).

<a id="rua-setup"></a>

## Preparar las demos de AnyDive RUA

Clona esta rama en el servidor de simulación. El comando omite el instalador para Mac y el vídeo de demostración almacenados en Git LFS. Empieza en el directorio raíz del repositorio en cada terminal.

```bash
GIT_LFS_SKIP_SMUDGE=1 git clone --single-branch --branch main https://github.com/jd-opensource/AnyDive.git AnyDive
cd AnyDive
```

- **Acceso a los modelos** — Define `OPENAI_API_KEY` en la terminal del servidor o asigna a `ANYDIVE_KEY_FILE` la ruta de un archivo de claves existente en el servidor. Cada demo lee su propia configuración de modelos y necesita acceso a las credenciales. Comprueba que tu cuenta tenga acceso a los ID de modelo configurados.
- **Navegador** — Usa Chrome o Edge. Los ejemplos utilizan los puertos `8772`, `8773` y `8774` para que puedas abrir las tres páginas a la vez. Si el servidor es remoto, reenvía los puertos necesarios en VS Code o ejecuta el siguiente comando en tu ordenador. Sustituye `user@host` por el destino SSH y deja abierto el túnel.

```bash
ssh -N -L 8772:127.0.0.1:8772 -L 8773:127.0.0.1:8773 -L 8774:127.0.0.1:8774 user@host
```

<a id="rua-manipulation"></a>

## AnyDive RUA ① · Recoger y colocar objetos

LIBERO y RoboDojo comparten la consola `benchmarks live`. Crea un entorno de Python 3.11 en el servidor Linux que ejecuta la consola y elige un simulador. Para probar primero con un solo brazo, basta con seguir el apartado de LIBERO.

```bash
python3.11 -m venv .venv
.venv/bin/python -m pip install -r requirements-test.txt
.venv/bin/python -m benchmarks list
```

Los ejemplos usan [esta configuración del modelo de visión](benchmarks/registry/gpt-6.1-terra.yaml). Puedes elegir [otra configuración](benchmarks/registry/) o sustituir `--model-config` y su ruta por `--base-url` y `--model`. Usa `--voice-model` y `--transcription-model` para elegir por separado los modelos de voz y de transcripción. Si tu proveedor solo admite visión, añade `--no-realtime-voice` para usar el reconocimiento de voz del navegador.

### LIBERO · Un brazo · 8772

LIBERO puede ejecutarse en CPU con Mesa. En Linux, ejecuta el [instalador](benchmarks/deploy/libero/install_libero.sh) con Bash 4.4 o posterior. Prepara un entorno aislado para el simulador en `.rua_work/` y comprueba que arranque.

```bash
bash benchmarks/deploy/libero/install_libero.sh
```

```bash
.venv/bin/python -m benchmarks live \
  --benchmark libero --split smoke --episode-index 0 \
  --model-config benchmarks/registry/gpt-6.1-terra.yaml \
  --reasoning-effort low --port 8772
```

Abre la [consola de LIBERO](http://localhost:8772). Cuando aparezcan la vista de la mesa y la de la muñeca, pulsa **Use scene goal** y después **Send**. Mientras se mueve el brazo, di o escribe «Detente justo encima del objeto. Todavía no lo agarres». Comprueba dónde se detiene con la cámara de la muñeca.

### RoboDojo · Dos brazos · 8773

RoboDojo requiere una GPU NVIDIA e Isaac Sim 5.1. Si ya tienes un puente HTTP de confianza, ve a la terminal B y utiliza la dirección del puente accesible desde la consola.

<details>
<summary>Configurar por primera vez el simulador de dos brazos</summary>

Ejecuta el [instalador de recursos](benchmarks/deploy/robodojo/install_robodojo_host.sh) en un servidor Linux con conexión a Internet. Reserva suficiente espacio en disco para los recursos de las escenas.

```bash
bash benchmarks/deploy/robodojo/install_robodojo_host.sh --with-assets
```

Monta el repositorio y `.rua_work/` en un contenedor de Isaac Sim 5.1 con acceso a la GPU. Dentro del contenedor, ejecuta el [script de configuración](benchmarks/deploy/robodojo/setup_robodojo_sim_pod.sh) desde la raíz del repositorio. Si montas los recursos en otra ubicación, indica esa ruta en `WORK_DIR` tanto para la configuración como para el arranque.

```bash
bash benchmarks/deploy/robodojo/setup_robodojo_sim_pod.sh
```

</details>

**Terminal A** — Inicia el [puente HTTP](benchmarks/deploy/robodojo/robodojo_http_bridge.py) en el entorno del simulador. El ejemplo presupone que el puente y la consola comparten la interfaz de bucle local. Si se ejecutan en contenedores separados, usa una red privada de confianza y mantén privado el puerto del puente.

```bash
python3 benchmarks/deploy/robodojo/robodojo_http_bridge.py --host 127.0.0.1 --port 18766 --gpu 0
```

**Terminal B** — Comprueba el puente desde el entorno de la consola. Cuando devuelva `OK`, inicia la demo.

```bash
curl -fsS http://127.0.0.1:18766/health
.venv/bin/python -m benchmarks live \
  --benchmark robodojo --backend http --robodojo-bridge-url http://127.0.0.1:18766 \
  --split smoke --episode-index 1 \
  --model-config benchmarks/registry/gpt-6.1-terra.yaml \
  --reasoning-effort low --port 8773
```

Abre la [consola de RoboDojo](http://localhost:8773). El ejemplo empieza en la segunda escena, `align_blocks`. Prueba con «Usa los dos brazos para alinear los bloques sobre la mesa». Alterna entre las cámaras de ambas muñecas para ver las pinzas. Elige `general_pickup` en el menú de escenas para practicar el agarre.

**Las dos demos de mesa usan los mismos controles.** Pulsa **Start voice** para añadir instrucciones. El nuevo objetivo se aplica tras la transcripción. **Stop motion** detiene el movimiento y desactiva la entrada de voz. **Clear context** borra la conversación y **Reset scene** reinicia la simulación. Consulta la [guía de controles, grabación y evaluación por lotes](benchmarks/README.md).

<a id="rua-computer"></a>

## AnyDive RUA ② · Guiar a un robot con teclado y ratón

[Ver la demo de ROSWorld](https://drive.google.com/file/d/1ss8_llo8nzX8eKXD6pDH1stv-4O5nuXp/view) · [Instalación](benchmarks/sim/rosworld/README.md#installation) · [Configuración del robot y las cámaras](benchmarks/sim/rosworld/rosworld.yaml)

ROSWorld muestra una máquina virtual de Ubuntu en un monitor simulado. Tú y el modelo veis las mismas cuatro vistas de cámara. El modelo se guía por las imágenes para mover el brazo. La máquina virtual recibe las entradas cuando el brazo mueve el ratón simulado o pulsa una tecla. Puedes dirigir la demo desde la consola del navegador.

### Iniciar ROSWorld · 8774

Sigue la [guía de instalación](benchmarks/sim/rosworld/README.md#installation) para preparar un servidor Ubuntu x86-64, una GPU NVIDIA compatible con RTX y Vulkan, Isaac Sim 5.1, QEMU y una imagen de máquina virtual de Ubuntu. Obtén los recursos de ROSWorld por separado y define `ROSWORLD_REPO_URL` como indica la guía. Esta demo utiliza su propio entorno `.runtime/venv` y sus propios archivos de configuración.

Revisa `provider`, `openai.decision_model`, `voice_model` y `transcription_model` en [rosworld.yaml](benchmarks/sim/rosworld/rosworld.yaml). Para usar un modelo local, sigue la [guía de configuración](benchmarks/sim/rosworld/README.md#models-and-existing-installations) y establece `provider: local`. Si aceptas la licencia de NVIDIA, ejecuta la comprobación previa e inicia la demo.

```bash
cd benchmarks/sim/rosworld
export OMNI_KIT_ACCEPT_EULA=YES
./run.sh --check --config rosworld.yaml
./run.sh --demo --config rosworld.yaml --port 8774
```

Abre la [consola de ROSWorld](http://localhost:8774) y espera a que aparezcan las cuatro vistas de cámara. El primer arranque puede tardar mientras Isaac Sim descarga extensiones y compila los sombreadores.

### Cambiar las instrucciones mientras el robot escribe

1. Escribe «Abre un editor de texto» y pulsa **Send**, o pulsa **Start voice** y dilo en voz alta. Observa cómo el brazo mueve el ratón y sigue el puntero en el escritorio de Ubuntu.
2. Cuando el editor tenga el foco, dile al robot «Escribe LOL en mayúsculas».
3. En cuanto veas `LO`, di «Mejor escribe LOVE. Conserva las dos primeras letras y añade solo VE». Observa qué teclas pulsa a continuación y comprueba el texto final.
4. Pulsa **Stop motion** para interrumpir la tarea. Si el teclado o el ratón se desplazan, pulsa **Reset devices** para devolver el brazo y los dispositivos a su posición inicial y centrar el puntero. Las ventanas abiertas se mantienen en su sitio.

El robot predeterminado es un brazo Franka con una sonda (`franka_probe`). Para probar los dos brazos ARX-X5 del vídeo de ROSWorld, [instala los recursos de X5](benchmarks/sim/rosworld/README.md#x5-setup) y usa [dual.yaml](benchmarks/sim/rosworld/dual.yaml) tanto en la comprobación como en el arranque. También puedes [seleccionar dos brazos Franka con manos articuladas](benchmarks/sim/rosworld/README.md#choose-a-robot).

## API y resolución de problemas

Ambas consolas ofrecen interfaces HTTP y WebSocket. Ejecuta estos comandos en el servidor de la consola y cambia el puerto para elegir otra demo. En las solicitudes de escritura, la cabecera `Origin` debe coincidir con la dirección del servidor.

```bash
base=http://127.0.0.1:8774
curl -fsS "$base/state"
curl -fsS -H "Origin: $base" -H 'Content-Type: application/json' \
  -d '{"text":"Open a text editor"}' "$base/instruction"
```

| Acción | LIBERO / RoboDojo | ROSWorld |
| --- | --- | --- |
| Consultar el estado y la imagen actual | `GET /state`, `GET /eye` | Igual |
| Transmitir fotogramas y voz | WebSocket `/frames`, `/voice` | Igual |
| Detener el movimiento | `POST /stop` | `POST /instruction` con `{"text":""}` |
| Borrar el contexto | `POST /clear` | Igual |
| Restablecer | `POST /reset` reinicia la escena, opcionalmente con `{"episode_index":0}` | `POST /reset` devuelve el robot y los dispositivos de entrada a su posición inicial |

- **La consola se abre sin mostrar imágenes.** Comprueba `status` y `frame_seq` en `/state`. Si el número de fotograma aumenta, están llegando imágenes nuevas. Para RoboDojo, comprueba la ruta `/health` del puente. Para ROSWorld, revisa la salida de `./run.sh --check`.
- **La transmisión se detiene tras el primer fotograma.** Si te conectas a `/frames` desde tu propio cliente, envía el texto `next` después de cada JPEG binario para solicitar el siguiente fotograma. Las conexiones WebSocket también exigen que `Origin` coincida con la dirección del servidor.
- **El texto funciona, pero la voz no responde.** Comprueba el permiso de micrófono del navegador y la configuración de los modelos. `/voice` requiere que el servidor admita audio en tiempo real. Si usas el reconocimiento de voz del navegador, este realiza la transcripción. Las demos en la nube envían las instrucciones y las imágenes de simulación al proveedor configurado. También envían el audio si activas el servicio de voz en la nube.

## Ejecutar pruebas sin simulador

Desde la raíz del repositorio, usa el entorno `.venv` que creaste antes. El primer comando prueba la consola de las demos de mesa y el protocolo con servicios simulados. El segundo usa un modelo local de prueba para verificar la transmisión de fotogramas, la entrega de acciones y la interrupción en ROSWorld. Ambas pruebas funcionan sin claves de API. Las demos completas necesitan los recursos de cada simulador.

```bash
.venv/bin/python -B -m unittest discover -s benchmarks/tests -q
.venv/bin/python -B benchmarks/sim/rosworld/check_stream.py
```

## Hoja de ruta

<div align="center">
<table>
  <tr>
    <td align="center" width="25%">
      <img src="https://cdn.simpleicons.org/apple/808890" width="36" height="36" alt=""><br>
      <strong>macOS</strong><br>
      <sub>✓ Disponible</sub><br>
      <a href="https://github.com/jd-opensource/AnyDive/releases/download/macos-v0.1.0-preview.5/AnyDive-mac-arm64.dmg">Instalador para Mac con chip de Apple</a>
    </td>
    <td align="center" width="25%">
      <img src="https://cdn.jsdelivr.net/gh/devicons/devicon@v2.17.0/icons/android/android-original.svg" width="36" height="36" alt=""><br>
      <strong>Móviles</strong><br>
      <sub>Android 13 o posterior · Servidor en Mac</sub><br>
      <a href="mobile_anydive/PHONE_EN.md">Configurar el teléfono Android</a>
    </td>
    <td align="center" width="25%">
      <img src="https://cdn.jsdelivr.net/gh/devicons/devicon@v2.17.0/icons/windows11/windows11-original.svg" width="36" height="36" alt=""><br>
      <strong>Windows</strong><br>
      <sub>Versión preliminar disponible</sub><br>
      <a href="https://github.com/jd-opensource/AnyDive/releases/tag/windows-v0.1.0-preview.7">Versión preliminar para Windows 11 x64</a>
    </td>
    <td align="center" width="25%">
      <img src="https://cdn.jsdelivr.net/gh/devicons/devicon@v2.17.0/icons/linux/linux-original.svg" width="36" height="36" alt=""><br>
      <strong>Linux</strong><br>
      <sub>◷ Próximamente</sub><br>
      <a href="anydive/docs/linux.md">Compilar desde el código fuente</a>
    </td>
  </tr>
  <tr>
    <td colspan="4" align="center">
      <strong>🎙️ Modelo de voz en dúplex completo</strong><br>
      Estamos desarrollando un modelo que escucha mientras habla para que puedas interrumpirlo y cambiar las instrucciones como en la demo.
    </td>
  </tr>
</table>
</div>

<h2 id="community">Comunidad</h2>

<p>Escanea un código QR con WeChat para unirte a un grupo de debate de AnyDive. Escanea los códigos de los grupos 1 y 2 antes del 24 de diciembre de 2026 y el del grupo 3 antes del 27 de diciembre de 2026.</p>

<p align="center">
  <a href="docs/media/anydive-wechat-group.jpg"><img src="docs/media/anydive-wechat-group.jpg" width="258" alt="Código QR de WeChat para el grupo de debate 1 de AnyDive"></a>
  <a href="docs/media/anydive-wechat-group-2.jpg"><img src="docs/media/anydive-wechat-group-2.jpg" width="258" alt="Código QR de WeChat para el grupo de debate 2 de AnyDive"></a>
  <a href="docs/media/anydive-wechat-group-3.jpg"><img src="docs/media/anydive-wechat-group-3.jpg" width="265" alt="Código QR de WeChat para el grupo de debate 3 de AnyDive"></a>
</p>

## Evolución de las estrellas en GitHub

<p align="center">
  <a href="https://www.star-history.com/?repos=jd-opensource%2FAnyDive&amp;type=date">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=jd-opensource/AnyDive&amp;type=date&amp;theme=dark">
      <img src="https://api.star-history.com/chart?repos=jd-opensource/AnyDive&amp;type=date" alt="Número acumulado de estrellas de AnyDive en GitHub a lo largo del tiempo" width="800">
    </picture>
  </a>
</p>

## Agradecimientos

Agradecemos a los equipos y colaboradores de [OpenSky](https://github.com/saadkamal/opensky) y [Freefall](https://github.com/walidboulanouar/freefall) que hayan compartido su trabajo.

## Desarrollo y licencias

[Código de la aplicación de escritorio](anydive/) · [Control remoto de Android](mobile_anydive/README.md) · [Teléfono Android](mobile_anydive/PHONE_EN.md) · [Pruebas de simulación y puntuación](benchmarks/README.md) · [Licencia de la aplicación de escritorio](anydive/LICENSE) · [Avisos de terceros](anydive/NOTICE.md) · [Avisos sobre los recursos de simulación](benchmarks/NOTICE)

## Colaboradores

**Equipo de JoyAI**

*Los nombres aparecen en orden alfabético por apellido.*

Wenzheng Chang<sup>1,5</sup>, Shuai Dong<sup>1,2,3</sup>, Caoyuan Ma<sup>1,7</sup>, Wenqi Shao<sup>1</sup> (responsable del proyecto), Haiyuan Wan<sup>1,4</sup>, Jiaqi Wang<sup>1</sup>, Xuehui Wang<sup>1</sup>, Taiqiang Wu<sup>1,8</sup>, Ji Zhao<sup>1,2,6</sup>, Yongfu Zhu<sup>1</sup>

<sup>1</sup> JD.com · <sup>2</sup> Shanghai Innovation Institute · <sup>3</sup> Fudan University<br>
<sup>4</sup> Tsinghua University · <sup>5</sup> Shanghai Jiao Tong University<br>
<sup>6</sup> University of Science and Technology of China · <sup>7</sup> The University of Tokyo<br>
<sup>8</sup> The University of Hong Kong

Contacto weqish@gmail.com (Wenqi Shao)

Gracias a todas las personas que aportan código, pruebas y documentación a AnyDive. [Ver la lista completa de colaboradores](https://github.com/jd-opensource/AnyDive/graphs/contributors)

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
