<p align="center">
  <a href="README.md">English</a>&nbsp;·
  <a href="README_zh.md">简体中文</a>&nbsp;·
  <a href="README_ja.md">日本語</a>&nbsp;·
  <a href="README_ko.md">한국어</a>&nbsp;·
  <a href="README_de.md">Deutsch</a>&nbsp;·
  <a href="README_es.md">Español</a>&nbsp;·
  <strong>Français</strong>&nbsp;·
  <a href="README_ru.md">Русский</a>
</p>

<h1 align="center">
  <img src="docs/media/anydive-light.svg#gh-light-mode-only" alt="AnyDive" width="320">
  <img src="docs/media/anydive-dark.svg#gh-dark-mode-only" alt="AnyDive" width="320">
</h1>

<p align="center">
  <sub>Un projet de <strong>Joy Future Academy</strong></sub>
</p>

<p align="center">
  <a href="https://github.com/jd-opensource/AnyDive/releases" title="Nombre total de téléchargements des fichiers publiés sur GitHub, y compris les programmes d’installation et les fichiers de sommes de contrôle"><img src="https://img.shields.io/github/downloads/jd-opensource/AnyDive/total?label=T%C3%A9l%C3%A9chargements&amp;logo=github&amp;logoColor=white&amp;labelColor=151C2C&amp;color=3454F5" alt="Téléchargements"></a>
</p>

<p align="center">
  <strong>Any OS. Any device. CUA and RUA. One unified framework.</strong><br>
  Pilotez des ordinateurs et des robots à la voix en temps réel. Vous pouvez interrompre la tâche, modifier vos consignes ou reprendre à tout moment.
</p>

<p align="center">
  <a href="https://github.com/jd-opensource/AnyDive/releases/download/macos-v0.1.0-preview.5/AnyDive-mac-arm64.dmg"><img src="https://img.shields.io/badge/T%C3%A9l%C3%A9charger%20pour%20macOS-151C2C?style=for-the-badge&amp;logo=apple&amp;logoColor=white" alt="Télécharger AnyDive pour macOS"></a>
  <a href="https://github.com/jd-opensource/AnyDive/releases/download/windows-v0.1.0-preview.7/AnyDive-0.1.0-preview.7-win-x64-Setup.exe"><img src="https://img.shields.io/badge/Aper%C3%A7u%20Windows%20x64-2458B5?style=for-the-badge&amp;logoColor=white" alt="Télécharger la préversion pour Windows x64"></a>
  <a href="https://github.com/jd-opensource/AnyDive/releases/download/android-v0.1.16-preview.1/AnyDive-0.1.16-android.apk"><img src="https://img.shields.io/badge/Aper%C3%A7u%20APK%20Android-14764A?style=for-the-badge&amp;logo=android&amp;logoColor=white" alt="Télécharger l’APK de la préversion pour Android"></a>
  <a href="#rua-setup"><img src="https://img.shields.io/badge/D%C3%A9mos%20robotiques-3454F5?style=for-the-badge" alt="Essayer les démonstrations de robotique"></a>
  <a href="#community"><img src="https://img.shields.io/badge/Groupe%20WeChat-1F7853?style=for-the-badge&amp;logo=wechat&amp;logoColor=white" alt="Rejoindre le groupe AnyDive sur WeChat"></a>
</p>

https://github.com/user-attachments/assets/124c2957-7669-4ac8-a769-6c9ccf7e65ea

[Démonstration d’AnyDive](docs/media/AnyDive-Full.mp4) · [Un robot au clavier](https://drive.google.com/file/d/1ss8_llo8nzX8eKXD6pDH1stv-4O5nuXp/view) · [Notes de version de macOS Preview 5](https://github.com/jd-opensource/AnyDive/releases/tag/macos-v0.1.0-preview.5) · [Vérifier le programme d’installation pour Mac](artifacts/anydive-macos-arm64/README.md#en)

## Comparatif des fonctionnalités

| Fonctionnalité | OpenSky | Freefall | **AnyDive** |
| :--- | :---: | :---: | :---: |
| Commande vocale en temps réel | ✅ | ✅ | **✅** |
| Exécution des actions au fil de leur réception | ✅ | ✅ | **✅** |
| Mise en attente de la prochaine saisie dès que la parole est détectée sur l’appareil | ❌ | ❌ | **✅** |
| Suivi des caractères déjà saisis en cas d’interruption | ❌ | ❌ | **✅** |
| Possibilité de poser une question en lecture seule puis de reprendre la tâche initiale | ❌ | ❌ | **✅** |
| Commande à distance d’Android via AndroidWorld | ❌ | ❌ | **✅** |
| Simulation à un ou deux bras · LIBERO et RoboDojo | ❌ | ❌ | **✅** |
| Révision du plan d’action du robot en cours de mouvement | ❌ | ❌ | **✅** |
| Utilisation d’un ordinateur par un robot simulé · ROSWorld | ❌ | ❌ | **✅** |
| Évaluation et notation des trajectoires du robot | ❌ | ❌ | **✅** |

<sub>✅ Disponible　·　❌ Aucune fonction équivalente confirmée dans les versions comparées</sub>

## Prise en main

AnyDive réunit dans un même environnement des agents capables de manipuler un ordinateur **(Computer-Use Agents, CUA)** ou de piloter un robot **(Robot-Use Agents, RUA)**. Vous pouvez modifier vos consignes à la voix ou par écrit pendant l’exécution, que l’agent agisse directement dans plusieurs applications ou qu’il guide un robot au clavier.

| Objectif | Pour commencer | Prérequis |
| --- | --- | --- |
| **Piloter un ordinateur à la voix en temps réel**, d’une commande simple à une tâche qui mobilise plusieurs applications | [Configurer macOS](#anydive-macos) · [Préversion Windows](https://github.com/jd-opensource/AnyDive/releases/tag/windows-v0.1.0-preview.7) | Mac avec puce Apple ou Windows 11 x64 |
| **Commander un téléphone Android à la voix ou par écrit** | [Préversion Android](https://github.com/jd-opensource/AnyDive/releases/tag/android-v0.1.16-preview.1) · [Configurer le Mac et jumeler les appareils](mobile_anydive/PHONE_EN.md) | Téléphone sous Android 13 ou version ultérieure et Mac |
| **Guider des robots simulés à la voix** pour qu’ils saisissent et déplacent des objets avec un ou deux bras | [RUA ① · LIBERO et RoboDojo](#rua-manipulation) | Serveur de simulation Linux et navigateur |
| **Faire manipuler un ordinateur par un robot** à l’aide d’une souris et d’un clavier simulés et modifier les consignes en cours de tâche | [RUA ② · ROSWorld](#rua-computer) | Serveur équipé d’un GPU NVIDIA et navigateur |

L’application de bureau est disponible pour les Mac avec puce Apple et en préversion pour Windows 11 x64. Les démos RUA s’exécutent sur des serveurs de simulation et se pilotent depuis un navigateur.

<a id="anydive-android"></a>

## AnyDive pour Android

1. Téléchargez l’APK et `SHA256SUMS.txt` depuis la page de la [préversion Android](https://github.com/jd-opensource/AnyDive/releases/tag/android-v0.1.16-preview.1). Vérifiez la somme de contrôle, puis installez l’APK sur un téléphone de test sous Android 13 ou version ultérieure.
2. Suivez le [guide du téléphone](mobile_anydive/PHONE_EN.md) pour lancer le serveur correspondant sur un Mac. Connectez les deux appareils au même réseau local de confiance, puis jumelez-les avec la chaîne de caractères générée sur le Mac.
3. Commencez en mode lecture seule et essayez « Décris cet écran ». Une fois les commandes activées, AnyDive peut effectuer des gestes et envoyer des messages dans plusieurs applications. Le Mac transmet à OpenAI les captures d’écran, les instructions et, si vous utilisez le micro, le son capté.

<a id="anydive-windows"></a>

## AnyDive pour Windows

1. Dans **Releases**, ouvrez la préversion Windows x64 et téléchargez le fichier dont le nom se termine par `-win-x64-Setup.exe`. La préversion est distribuée sans signature. Windows peut afficher un avertissement au sujet de l’éditeur. Comparez l’empreinte SHA-256 du fichier à la somme de contrôle publiée avant de lancer l’installation pour votre compte.
2. Appuyez sur **Ctrl + Space** pour ouvrir la barre et configurez un modèle de vision dans **Settings → Connection**. L’envoi d’une tâche transmet la vue sélectionnée au fournisseur et peut immédiatement déclencher des clics, des saisies, des envois ou des suppressions.
3. Ouvrez un document vierge et sélectionnez sa fenêtre dans **Entire desktop**. Essayez « Saisis Sample et vérifie le résultat ». Pour corriger la consigne, écrivez la modification et appuyez sur **Enter**. Appuyez sur **Esc** pour faire une pause et saisissez « continue » pour reprendre.

Consultez le [guide Windows](anydive/docs/windows.md) pour configurer le micro, délimiter la zone de capture et compiler l’application.

<a id="anydive-macos"></a>

## AnyDive pour Mac

1. Téléchargez [macOS Preview 5 pour Mac avec puce Apple](https://github.com/jd-opensource/AnyDive/releases/download/macos-v0.1.0-preview.5/AnyDive-mac-arm64.dmg) et le [fichier SHA-256 correspondant](https://github.com/jd-opensource/AnyDive/releases/download/macos-v0.1.0-preview.5/AnyDive-mac-arm64.dmg.sha256). [Vérifiez le programme d’installation](artifacts/anydive-macos-arm64/README.md#en), ouvrez l’image disque et faites glisser **AnyDive** dans **Applications**. Cette version de développement porte une signature ad hoc et n’a pas été notarisée par Apple. Après une mise à jour, macOS peut vous redemander des autorisations.
2. Ouvrez **Settings → Connection**. Choisissez **Pilot · Vision & voice** pour configurer séparément les services de vision et de traitement de la voix. Le modèle de vision doit accepter les images en entrée et prendre en charge les appels d’outils. Vous pouvez laisser la voix désactivée et saisir vos instructions au clavier. Pour utiliser l’API OpenAI, choisissez **OpenAI-compatible API**, indiquez `https://api.openai.com/v1` comme URL de base et saisissez votre clé d’API et l’identifiant d’un modèle de vision auquel vous avez accès. Cliquez sur **Save changes**. Pour passer l’interface en chinois simplifié, ouvrez **Preferences → Interface language**.
3. Dans **Permissions**, autorisez **Screen capture** pour qu’AnyDive puisse voir l’écran et **Accessibility** pour qu’il puisse se servir du clavier et de la souris. Cliquez sur **Recheck**. Seules les commandes vocales nécessitent l’accès au micro.
4. Activez **Vision** dans la barre flottante. **Preview** affiche le plan. Passez à **Control** pour l’exécuter. Essayez « Ouvre la calculatrice et multiplie 37 par 16 ». Le résultat attendu est **592**.
5. Pour donner des commandes vocales, choisissez **Apple Speech** ou un fournisseur Realtime dans **Voice input**. Avec Apple Speech, choisissez une langue, vérifiez sa disponibilité et autorisez la reconnaissance vocale à la demande. Cliquez sur le micro pour parler.
6. Si Pilot vous demande de préciser de quel élément il s’agit, répondez oralement, par écrit ou en sélectionnant une option. Pilot effectue une nouvelle capture d’écran avant de reprendre. Activez la narration avec le bouton du haut-parleur et interrompez-la en disant « Seulement le titre ». Si l’annulation d’écho est indisponible, cliquez sur le haut-parleur pour arrêter la lecture avant de parler. Appuyez sur `Esc` pour suspendre la tâche. Pour terminer la session, appuyez de nouveau sur cette touche dans un délai d’une seconde. Les actions déjà effectuées sont conservées.
7. Le **bouton représentant un pouls** est activé par défaut. Quand la barre flottante est masquée, la barre des menus du Mac affiche l’étape en cours et le temps écoulé. **Listening** indique que le micro attend vos instructions. Utilisez le bouton de pulsation ou le menu AnyDive pour activer ou masquer cet affichage.

Par défaut, Pilot conserve localement les instructions, les actions et les réponses de 50 tâches au maximum. Dans **Settings → History**, vous pouvez suspendre l’enregistrement, réinitialiser le contexte de la session ou effacer les données enregistrées. Si les premiers mots désignent clairement une application compatible, Pilot peut la lancer avant même que vous ayez fini de parler. Vous pouvez désactiver ce comportement dans les réglages de connexion.

Apple Speech transcrit le son sur votre Mac. Si vous choisissez un service vocal dans le cloud, le fournisseur reçoit le son du micro. Le modèle chargé de la tâche reçoit les instructions, y compris les transcriptions, ainsi que les captures d’écran nécessaires. Au début de chaque session, Pilot transmet aussi les raccourcis détectés pour Spotlight, Raycast et le changement de source de saisie, ainsi que les touches réservées par AnyDive. Faites d’abord un essai sur un bureau sans données sensibles. Consultez le [guide de configuration et de compilation de l’application de bureau](anydive/README.md).

<a id="rua-setup"></a>

## Préparer les démos AnyDive RUA

Clonez cette branche sur le serveur de simulation. La commande ignore le programme d’installation pour Mac et la vidéo de démonstration stockés dans Git LFS. Dans chaque terminal, commencez à la racine du dépôt.

```bash
GIT_LFS_SKIP_SMUDGE=1 git clone --single-branch --branch main https://github.com/jd-opensource/AnyDive.git AnyDive
cd AnyDive
```

- **Accès aux modèles** — Définissez `OPENAI_API_KEY` dans le terminal du serveur ou indiquez dans `ANYDIVE_KEY_FILE` le chemin d’un fichier de clés déjà présent sur l’hôte. Chaque démo lit sa propre configuration de modèle et doit avoir accès aux identifiants. Vérifiez que votre compte permet d’utiliser les modèles dont les identifiants sont configurés.
- **Navigateur** — Utilisez Chrome ou Edge. Les exemples utilisent les ports `8772`, `8773` et `8774` afin de pouvoir ouvrir les trois pages en même temps. Si le serveur est distant, transférez les ports nécessaires dans VS Code ou exécutez la commande suivante sur votre ordinateur. Remplacez `user@host` par votre destination SSH et gardez le tunnel ouvert.

```bash
ssh -N -L 8772:127.0.0.1:8772 -L 8773:127.0.0.1:8773 -L 8774:127.0.0.1:8774 user@host
```

<a id="rua-manipulation"></a>

## AnyDive RUA ① · Saisir et déposer des objets

LIBERO et RoboDojo partagent la console `benchmarks live`. Créez un environnement Python 3.11 sur la machine Linux qui exécute la console, puis choisissez un simulateur. Pour un premier essai avec un seul bras, suivez uniquement la section LIBERO.

```bash
python3.11 -m venv .venv
.venv/bin/python -m pip install -r requirements-test.txt
.venv/bin/python -m benchmarks list
```

Les exemples utilisent [cette configuration du modèle de vision](benchmarks/registry/gpt-6.1-terra.yaml). Choisissez [une autre configuration](benchmarks/registry/) ou remplacez `--model-config` et son chemin par `--base-url` et `--model`. Utilisez `--voice-model` et `--transcription-model` pour choisir séparément le modèle vocal et le modèle de transcription. Si votre fournisseur ne prend en charge que la vision, ajoutez `--no-realtime-voice` pour utiliser la reconnaissance vocale du navigateur.

### LIBERO · Un bras · 8772

Avec Mesa, LIBERO peut fonctionner sur le processeur seul. Sous Linux, lancez le [script d’installation](benchmarks/deploy/libero/install_libero.sh) avec Bash 4.4 ou une version ultérieure. Il prépare un environnement de simulation isolé dans `.rua_work/` et vérifie qu’il démarre.

```bash
bash benchmarks/deploy/libero/install_libero.sh
```

```bash
.venv/bin/python -m benchmarks live \
  --benchmark libero --split smoke --episode-index 0 \
  --model-config benchmarks/registry/gpt-6.1-terra.yaml \
  --reasoning-effort low --port 8772
```

Ouvrez la [console LIBERO](http://localhost:8772). Lorsque la vue de la table et celle de la caméra du poignet apparaissent, cliquez sur **Use scene goal**, puis sur **Send**. Pendant que le bras bouge, dites ou écrivez « Arrête-toi juste au-dessus de l’objet. Ne le saisis pas encore ». Vérifiez la position d’arrêt avec la caméra du poignet.

### RoboDojo · Deux bras · 8773

RoboDojo nécessite un GPU NVIDIA et Isaac Sim 5.1. Si vous disposez déjà d’une passerelle HTTP de confiance, passez au terminal B et utilisez l’adresse de la passerelle accessible depuis la console.

<details>
<summary>Configurer le simulateur à deux bras pour la première fois</summary>

Exécutez le [script d’installation des ressources](benchmarks/deploy/robodojo/install_robodojo_host.sh) sur un serveur Linux connecté à Internet. Prévoyez assez d’espace disque pour les ressources des scènes.

```bash
bash benchmarks/deploy/robodojo/install_robodojo_host.sh --with-assets
```

Montez le dépôt et `.rua_work/` dans un conteneur Isaac Sim 5.1 ayant accès au GPU. Dans le conteneur, exécutez le [script de configuration](benchmarks/deploy/robodojo/setup_robodojo_sim_pod.sh) depuis la racine du dépôt. Si les ressources sont montées ailleurs, affectez ce chemin à `WORK_DIR` pour la configuration et le démarrage.

```bash
bash benchmarks/deploy/robodojo/setup_robodojo_sim_pod.sh
```

</details>

**Terminal A** — Démarrez la [passerelle HTTP](benchmarks/deploy/robodojo/robodojo_http_bridge.py) dans l’environnement du simulateur. Cet exemple suppose que la passerelle et la console partagent la même interface de bouclage. Si elles s’exécutent dans des conteneurs distincts, utilisez un réseau privé de confiance et gardez le port de la passerelle inaccessible au public.

```bash
python3 benchmarks/deploy/robodojo/robodojo_http_bridge.py --host 127.0.0.1 --port 18766 --gpu 0
```

**Terminal B** — Vérifiez la passerelle depuis l’environnement de la console. Lorsqu’elle répond `OK`, lancez la démo.

```bash
curl -fsS http://127.0.0.1:18766/health
.venv/bin/python -m benchmarks live \
  --benchmark robodojo --backend http --robodojo-bridge-url http://127.0.0.1:18766 \
  --split smoke --episode-index 1 \
  --model-config benchmarks/registry/gpt-6.1-terra.yaml \
  --reasoning-effort low --port 8773
```

Ouvrez la [console RoboDojo](http://localhost:8773). L’exemple commence par la deuxième scène, `align_blocks`. Essayez « Utilise les deux bras pour aligner les blocs sur la table ». Passez d’une caméra de poignet à l’autre pour examiner les pinces. Pour vous entraîner à saisir des objets, sélectionnez `general_pickup` dans le menu des scènes.

**Les deux démos sur table utilisent les mêmes commandes.** Cliquez sur **Start voice** pour donner des consignes supplémentaires. Le nouvel objectif prend effet après la transcription. **Stop motion** arrête le mouvement et coupe l’entrée vocale. **Clear context** efface la conversation. **Reset scene** réinitialise la simulation. Consultez le [guide des commandes, de l’enregistrement et de l’évaluation par lots](benchmarks/README.md).

<a id="rua-computer"></a>

## AnyDive RUA ② · Guider un robot au clavier et à la souris

[Voir la démo ROSWorld](https://drive.google.com/file/d/1ss8_llo8nzX8eKXD6pDH1stv-4O5nuXp/view) · [Installation](benchmarks/sim/rosworld/README.md#installation) · [Configuration du robot et des caméras](benchmarks/sim/rosworld/rosworld.yaml)

ROSWorld affiche une machine virtuelle Ubuntu sur un moniteur simulé. Vous et le modèle disposez des mêmes vues issues de quatre caméras. Le modèle s’appuie sur les images pour guider le bras. La machine virtuelle reçoit les commandes quand le bras déplace la souris simulée ou appuie sur une touche. Vous pilotez la démo depuis la console du navigateur.

### Démarrer ROSWorld · 8774

Suivez le [guide d’installation](benchmarks/sim/rosworld/README.md#installation) pour préparer un hôte Ubuntu x86-64, un GPU NVIDIA compatible avec RTX et Vulkan, Isaac Sim 5.1, QEMU et une image de machine virtuelle Ubuntu. Récupérez séparément les ressources de ROSWorld et définissez `ROSWORLD_REPO_URL` comme indiqué dans le guide. Cette démo utilise son propre environnement `.runtime/venv` et ses propres fichiers de configuration.

Vérifiez les paramètres `provider`, `openai.decision_model`, `voice_model` et `transcription_model` dans [rosworld.yaml](benchmarks/sim/rosworld/rosworld.yaml). Pour exécuter un modèle local, suivez le [guide de configuration](benchmarks/sim/rosworld/README.md#models-and-existing-installations) et indiquez `provider: local`. Si vous acceptez la licence NVIDIA, exécutez les vérifications préalables et lancez la démo.

```bash
cd benchmarks/sim/rosworld
export OMNI_KIT_ACCEPT_EULA=YES
./run.sh --check --config rosworld.yaml
./run.sh --demo --config rosworld.yaml --port 8774
```

Ouvrez la [console ROSWorld](http://localhost:8774) et attendez l’affichage des quatre vues. Le premier démarrage peut prendre un moment, le temps qu’Isaac Sim télécharge ses extensions et compile les shaders.

### Modifier une consigne en cours de frappe

1. Saisissez « Ouvre un éditeur de texte » et cliquez sur **Send**, ou cliquez sur **Start voice** et prononcez la consigne. Regardez le bras déplacer la souris et suivez le pointeur sur le bureau Ubuntu.
2. Une fois l’éditeur actif, demandez au robot « Écris LOL en majuscules ».
3. Dès que `LO` apparaît, dites « Finalement, écris LOVE. Garde les deux premières lettres et ajoute seulement VE ». Observez les touches sur lesquelles le robot appuie ensuite et vérifiez le texte final.
4. Cliquez sur **Stop motion** pour interrompre la tâche. Si le clavier ou la souris a bougé, cliquez sur **Reset devices** pour remettre le bras et les périphériques à leur position initiale et recentrer le pointeur. Les fenêtres ouvertes restent en place.

Le robot par défaut est un bras Franka équipé d’une sonde (`franka_probe`). Pour essayer les deux bras ARX-X5 de la vidéo ROSWorld, [installez les ressources X5](benchmarks/sim/rosworld/README.md#x5-setup) et utilisez [dual.yaml](benchmarks/sim/rosworld/dual.yaml) dans les commandes de vérification et de démarrage. Vous pouvez aussi [choisir deux bras Franka dotés de mains articulées](benchmarks/sim/rosworld/README.md#choose-a-robot).

## API et dépannage

Les deux consoles proposent des points d’accès HTTP et WebSocket. Exécutez ces commandes sur l’hôte de la console et changez le port pour passer d’une démo à l’autre. Pour les opérations d’écriture, l’en-tête `Origin` doit correspondre à l’adresse du serveur.

```bash
base=http://127.0.0.1:8774
curl -fsS "$base/state"
curl -fsS -H "Origin: $base" -H 'Content-Type: application/json' \
  -d '{"text":"Open a text editor"}' "$base/instruction"
```

| Action | LIBERO / RoboDojo | ROSWorld |
| --- | --- | --- |
| Lire l’état et l’image actuelle | `GET /state`, `GET /eye` | Idem |
| Diffuser les images et la voix | WebSocket `/frames`, `/voice` | Idem |
| Arrêter le mouvement | `POST /stop` | `POST /instruction` avec `{"text":""}` |
| Effacer le contexte | `POST /clear` | Idem |
| Réinitialiser | `POST /reset` réinitialise la scène, avec l’option `{"episode_index":0}` si nécessaire | `POST /reset` remet le robot et les périphériques d’entrée à leur position initiale |

- **La console s’ouvre sans afficher d’image.** Vérifiez `status` et `frame_seq` dans `/state`. Si le numéro d’image augmente, de nouvelles images arrivent. Pour RoboDojo, vérifiez le point d’accès `/health` de la passerelle. Pour ROSWorld, consultez le résultat de `./run.sh --check`.
- **La diffusion s’arrête après la première image.** Si vous vous connectez à `/frames` depuis votre propre client, envoyez le texte `next` après chaque JPEG binaire pour demander l’image suivante. Les connexions WebSocket exigent aussi que `Origin` corresponde à l’adresse du serveur.
- **La saisie de texte fonctionne, mais les commandes vocales restent sans effet.** Vérifiez l’autorisation du navigateur à utiliser le micro et les réglages des modèles. Le serveur doit prendre en charge l’audio en temps réel pour utiliser `/voice`. Si vous utilisez la reconnaissance vocale du navigateur, celui-ci gère la transcription. Les démos dans le cloud envoient les commandes et les images de simulation au fournisseur configuré, ainsi que le son si le service vocal dans le cloud est activé.

## Exécuter les tests sans simulateur

Depuis la racine du dépôt, utilisez l’environnement `.venv` créé plus haut. La première commande teste la console des démos sur table et son protocole avec des services simulés. La seconde utilise un modèle factice local pour vérifier le flux d’images, la transmission des actions et leur interruption dans ROSWorld. Les deux tests fonctionnent sans clé d’API. Les démos complètes nécessitent les ressources de simulation correspondantes.

```bash
.venv/bin/python -B -m unittest discover -s benchmarks/tests -q
.venv/bin/python -B benchmarks/sim/rosworld/check_stream.py
```

## Feuille de route

<div align="center">
<table>
  <tr>
    <td align="center" width="25%">
      <img src="https://cdn.simpleicons.org/apple/808890" width="36" height="36" alt=""><br>
      <strong>macOS</strong><br>
      <sub>✓ Disponible</sub><br>
      <a href="https://github.com/jd-opensource/AnyDive/releases/download/macos-v0.1.0-preview.5/AnyDive-mac-arm64.dmg">Programme d’installation pour Mac avec puce Apple</a>
    </td>
    <td align="center" width="25%">
      <img src="https://cdn.jsdelivr.net/gh/devicons/devicon@v2.17.0/icons/android/android-original.svg" width="36" height="36" alt=""><br>
      <strong>Mobile</strong><br>
      <sub>Android 13 ou ultérieur · Serveur sur Mac</sub><br>
      <a href="mobile_anydive/PHONE_EN.md">Configurer le téléphone Android</a>
    </td>
    <td align="center" width="25%">
      <img src="https://cdn.jsdelivr.net/gh/devicons/devicon@v2.17.0/icons/windows11/windows11-original.svg" width="36" height="36" alt=""><br>
      <strong>Windows</strong><br>
      <sub>Préversion disponible</sub><br>
      <a href="https://github.com/jd-opensource/AnyDive/releases/tag/windows-v0.1.0-preview.7">Préversion pour Windows 11 x64</a>
    </td>
    <td align="center" width="25%">
      <img src="https://cdn.jsdelivr.net/gh/devicons/devicon@v2.17.0/icons/linux/linux-original.svg" width="36" height="36" alt=""><br>
      <strong>Linux</strong><br>
      <sub>◷ Prochainement</sub><br>
      <a href="anydive/docs/linux.md">Compiler à partir des sources</a>
    </td>
  </tr>
  <tr>
    <td colspan="4" align="center">
      <strong>🎙️ Modèle vocal en duplex intégral</strong><br>
      Nous développons un modèle capable d’écouter tout en parlant. Vous pourrez l’interrompre et modifier vos consignes comme dans la démo.
    </td>
  </tr>
</table>
</div>

<h2 id="community">Communauté</h2>

<p>Scannez un code QR avec WeChat pour rejoindre un groupe de discussion AnyDive. Pour les groupes 1 et 2, scannez le code avant le 24 décembre 2026. Pour le groupe 3, scannez-le avant le 27 décembre 2026.</p>

<p align="center">
  <a href="docs/media/anydive-wechat-group.jpg"><img src="docs/media/anydive-wechat-group.jpg" width="258" alt="Code QR WeChat du groupe de discussion AnyDive 1"></a>
  <a href="docs/media/anydive-wechat-group-2.jpg"><img src="docs/media/anydive-wechat-group-2.jpg" width="258" alt="Code QR WeChat du groupe de discussion AnyDive 2"></a>
  <a href="docs/media/anydive-wechat-group-3.jpg"><img src="docs/media/anydive-wechat-group-3.jpg" width="265" alt="Code QR WeChat du groupe de discussion AnyDive 3"></a>
</p>

## Évolution du nombre d’étoiles sur GitHub

<p align="center">
  <a href="https://www.star-history.com/?repos=jd-opensource%2FAnyDive&amp;type=date">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=jd-opensource/AnyDive&amp;type=date&amp;theme=dark">
      <img src="https://api.star-history.com/chart?repos=jd-opensource/AnyDive&amp;type=date" alt="Nombre cumulé d’étoiles d’AnyDive sur GitHub au fil du temps" width="800">
    </picture>
  </a>
</p>

## Remerciements

Merci aux équipes et aux contributeurs d’[OpenSky](https://github.com/saadkamal/opensky) et de [Freefall](https://github.com/walidboulanouar/freefall) d’avoir partagé leurs travaux.

## Développement et licences

[Code source de l’application de bureau](anydive/) · [Commande à distance d’Android](mobile_anydive/README.md) · [Téléphone Android](mobile_anydive/PHONE_EN.md) · [Tests de simulation et notation](benchmarks/README.md) · [Licence de l’application de bureau](anydive/LICENSE) · [Mentions relatives aux tiers](anydive/NOTICE.md) · [Mentions relatives aux ressources de simulation](benchmarks/NOTICE)

## Contributeurs

**Équipe JoyAI**

*Les noms sont classés par ordre alphabétique du nom de famille.*

Wenzheng Chang<sup>1,5</sup>, Shuai Dong<sup>1,2,3</sup>, Caoyuan Ma<sup>1,7</sup>, Wenqi Shao<sup>1</sup> (responsable du projet), Haiyuan Wan<sup>1,4</sup>, Jiaqi Wang<sup>1</sup>, Xuehui Wang<sup>1</sup>, Taiqiang Wu<sup>1,8</sup>, Ji Zhao<sup>1,2,6</sup>, Yongfu Zhu<sup>1</sup>

<sup>1</sup> JD.com · <sup>2</sup> Shanghai Innovation Institute · <sup>3</sup> Fudan University<br>
<sup>4</sup> Tsinghua University · <sup>5</sup> Shanghai Jiao Tong University<br>
<sup>6</sup> University of Science and Technology of China · <sup>7</sup> The University of Tokyo<br>
<sup>8</sup> The University of Hong Kong

Contact weqish@gmail.com (Wenqi Shao)

Merci à toutes les personnes qui contribuent au code, aux tests et à la documentation d’AnyDive. [Voir la liste complète des contributeurs](https://github.com/jd-opensource/AnyDive/graphs/contributors)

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
