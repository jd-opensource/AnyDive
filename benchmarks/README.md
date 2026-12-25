# AnyDive RUA Benchmarks (`LIBERO` & `RoboDojo`)

Unified, self-contained, model-agnostic Robot-Use Agent (RUA) benchmark and real-time streaming harness integrating **LIBERO** and **RoboDojo**.

We also offer **[ROSWorld](sim/rosworld/)**, an interactive embodied AI demo. Start the simulation on a Linux server, then use text or voice commands in your browser to guide the robot. The robot operates a Linux virtual machine by physically interacting with a simulated keyboard and mouse.

## Architecture

```text
benchmarks/
├── core/
│   ├── schema.py       # EnvSpec, EpisodeSpec, Observation, EnvEvent, ClockMode, RunTag, TrajectoryRecord
│   ├── protocol.py     # Multi-turn JSONBlockProtocol (system prompt, turn text, JSON delta validation)
│   ├── episodes.py     # Episode JSON range expansion + deterministic stratified subsetting
│   ├── env.py          # Async event-stream BenchmarkEnv ABC (paused / virtual / wallclock)
│   ├── streaming.py    # Continuous VideoFramePacket, AdaptiveFrameGate, StreamingBenchmarkEnv
│   ├── model.py        # Decoupled Transport (OpenAI Chat SSE / Mock), Profile, ContextPolicy
│   ├── agent.py        # JsonPoseAgent (Track A paused clock + Track B virtual clock & events)
│   ├── duplex_agent.py # StreamingDuplexAgent (overlapping SSE, mid-motion replan, delta compensation)
│   └── scoring.py      # Overall & per-data_source scores, Wilson 95% CI, eval_0.jsonl compatibility
├── sim/                # Built-in simulator process driver, Ray ServerPool & motion controllers
│   ├── libero/         # Operational-space inertia-decoupled OSC controller & stateless CPU-Mesa env
│   ├── robodojo/       # CuRobo collision-aware IK controller, CUDA MPS daemon & Isaac Sim 5.1 apps
│   └── rosworld/       # Interactive embodied AI demo with browser controls and synchronized camera views
├── envs/
│   ├── sim_bridge.py   # Local subprocess pipe (Py3.10+Mesa / Py3.11+Isaac) & Ray ServerPool adapters
│   ├── libero/         # Single-arm Franka (20 Hz, 2x 512x512 RGB, StatelessEnv + 20 Hz streaming worker)
│   └── robodojo/       # Dual-arm ARX-X5 (25 Hz, 3x 640x480 RGB, Ray / HTTP bridge / local Isaac Sim 5.1)
├── deploy/
│   ├── common.sh       # Portable uv + micromamba bootstrapper (defaults WORK_DIR to <repo>/.rua_work)
│   ├── libero/         # One-click CPU-Mesa LIBERO installer, pinned constraints.txt & robosuite patch
│   ├── robodojo/       # Host asset/wheel stager, S3 MDL redirect, Isaac Sim pod setup & HTTP bridge
│   └── cluster/        # Multi-node Ray simulator cluster launchers
├── live/               # Interactive browser voice & text live control console (:8772) + MP4 recorder
├── runners/
│   ├── local.py        # Async concurrent runner with resume, trajectories.jsonl & eval_0.jsonl export
│   ├── cluster.py      # Multi-GPU Ray cluster SOP builder
│   └── cli.py          # `python -m benchmarks {list,check,eval,stream,live,cluster,score}`
├── registry/           # Declarative YAML model configs (Qwen3-VL, GPT-6.1-Terra, DeepSeek, etc.)
└── tests/              # Offline unit & protocol test suite
```

## One-Command Environment & Asset Setup (`benchmarks/deploy/`)

**ROSWorld has a separate [installation guide](sim/rosworld/README.md#installation).** It requires access to the upstream ROSWorld repository, Isaac Sim 5.1, QEMU and an Ubuntu VM image. For the ARX-X5 arms, also follow the [X5 setup steps](sim/rosworld/README.md#x5-setup) for RoboDojo, cuRobo and robot assets.

For LIBERO and RoboDojo, the repository includes simulator controllers, prompts, episode splits and pinned dependency locks. Large binary environments and 3D assets are installed into `WORK_DIR` (defaults to `<repo_root>/.rua_work`, gitignored):

```bash
# 1. LIBERO (0 GPU required: installs Python 3.10.22 + LIBERO@8f1084e3 + CPU Mesa llvmpipe + smoke test)
bash benchmarks/deploy/libero/install_libero.sh

# 2. RoboDojo (prepares RoboDojo@1c175593, Kit 107.3 URDF extension, S3 MDL offline aliases & cp311 wheels)
bash benchmarks/deploy/robodojo/install_robodojo_host.sh --with-assets
#    Inside an `nvidia/isaac-sim:5.1.0` container (~45s offline initialization + 1-GPU HTTP bridge):
bash benchmarks/deploy/robodojo/setup_robodojo_sim_pod.sh
python3 benchmarks/deploy/robodojo/robodojo_http_bridge.py --port 18766 --gpu 0
```

## Three Evaluation Modes

- **Track A (Turn-Based, `eval --clock paused`)**: World pauses while the model thinks; uses `full_history` across all 2,000 LIBERO episodes or 328 RoboDojo episodes.
- **Track B (Virtual Real-Time, `eval --clock virtual`)**: Advances simulation time during model thinking (`--virtual-latency-mode wall|token_rate`). On LIBERO, thinking duration `Δt` is converted into 20 Hz hold steps (`[0,0,0,0,0,0,0]`) merged deterministically into replay history; scheduled mid-episode events (`instruction_update`, `user_utterance`, etc.) are injected at their `t_sim` timestamps and measured for reaction latency.
- **Continuous Video-Stream Mode (`stream`)**:
  - Uses stateful, mid-motion preemptible environments (`StatefulStreamingLiberoEnv` over a persistent Py3.10+Mesa MuJoCo worker running an autonomous 20 Hz physics loop with on-demand camera capture and `<= 50ms` preemption latency; `StreamingRoboDojoEnv` with preemptible sub-waypoint chunking) that continuously emit multi-camera RGB `VideoFramePacket`s at `stream_hz` (e.g. 2–5 Hz) **both during motion and while thinking**.
  - **Duplex Streaming Agent (`StreamingDuplexAgent`)**: `AdaptiveFrameGate` filters static frames; runs **bounded overlapping HTTP+SSE requests** (`--max-concurrent-requests 2`) with strict `scene_rev` guards; supports **early action dispatch on closed JSON fence**; triggers **mid-motion continuous replanning** (`--min-replan-interval-s 0.5`) with **asynchronous motion-delta compensation** (`(state_at_obs + delta) - state_now`) and `preempt=True` handoff on coarse moves while **holding gripper / fine alignment moves undisturbed** (`--fine-distance-cm 3.0`); and caps visual context with `windowed_images:5`.

```bash
# Continuous 2.5 Hz LIBERO video + mid-stream preemption
python3 -m benchmarks stream \
  --benchmark libero --split smoke --limit 1 \
  --stream-hz 2.5 --clock wallclock --context-policy windowed_images:5 \
  --base-url http://127.0.0.1:8000/v1 --model Qwen3-VL-27B --output-dir runs/stream_libero
```

## Interactive Browser Voice & Text Live Console (`benchmarks live`)

Operate **LIBERO** or **RoboDojo** interactively from Chrome or Edge with live text or speech (`http://localhost:8772` by default; forward port `8772` via VS Code **Ports** or `ssh -N -L 8772:127.0.0.1:8772 user@host` when running remotely):

- Synchronized camera grid (`All views` / `Workspace` / `Wrist close-up` for LIBERO; `Four views` / `Workspace` / `Table focus` / `Left wrist` / `Right wrist` for RoboDojo) streamed over `/frames` WebSocket with single-frame backpressure.
- Continuous open-ended physics session: send follow-up instructions, interrupt mid-motion by typing or speaking (`Start voice` — supports OpenAI `/v1/realtime` 24 kHz VAD transcription as well as zero-config browser speech recognition for local vLLM), hit **Stop motion**, **Clear context**, or **Reset scene** / switch scenes live from the header dropdown.
- Built-in 45-second three-track **Session timeline** highlighting mid-task interruptions (`● Interruption`) and motion-delta compensations, plus a read-only sidecar H.264 `.mp4` recorder (`benchmarks.live.record`).

```bash
# 1. LIBERO live browser console (0 GPU required; snappy low-effort interactive control)
export ANYDIVE_KEY_FILE="$HOME/.config/anydive/openai.key"   # or export OPENAI_API_KEY=...
python3 -m benchmarks live \
  --benchmark libero --split smoke --episode-index 0 \
  --model-config benchmarks/registry/gpt-6.1-terra.yaml \
  --reasoning-effort low --port 8772

# 2. RoboDojo dual-arm live browser console (against robodojo_http_bridge.py or Ray pool)
python3 -m benchmarks live \
  --benchmark robodojo --backend http --robodojo-bridge-url http://127.0.0.1:18766 \
  --model-config benchmarks/registry/gpt-6.1-terra.yaml \
  --reasoning-effort low --port 8772

# 3. Optional sidecar MP4 recording while operating the browser console
python3 -m benchmarks.live.record runs/live_demo.mp4 --port 8772 --seconds 120
```

## Quick Start

Use Python 3.10+:

```bash
# 1. Run offline unit & protocol tests
python3 -B -m unittest discover -s benchmarks/tests -v

# 2. List registered benchmarks, splits, cameras, and schemas
python3 -m benchmarks list

# 3. Live 1-episode LIBERO CPU-Mesa smoke check (zero GPU required)
python3 -m benchmarks check \
  --benchmark libero --backend local --split smoke --episode-index 0 \
  --clock virtual --virtual-hold-s 0.25 \
  --action-json '{"arm": {"x": 2.0, "y": 0, "z": 0, "roll": 0, "pitch": 0, "yaw": 0}, "gripper": {"width": 0}}'
```

## Evaluating Models

```bash
# LIBERO stratified 200-episode subset with windowed image context policy
python3 -m benchmarks eval \
  --benchmark libero \
  --backend local \
  --split all \
  --subset-total 200 \
  --clock paused \
  --context-policy windowed_images:8 \
  --model-config benchmarks/registry/qwen3-vl.yaml \
  --concurrency 4 \
  --output-dir runs/libero_200_eval \
  --resume

# RoboDojo over a 1-GPU HTTP bridge (or --backend ray for multi-GPU Ray cluster)
python3 -m benchmarks eval \
  --benchmark robodojo \
  --backend http \
  --robodojo-bridge-url http://127.0.0.1:18766 \
  --split all \
  --clock paused \
  --model-config benchmarks/registry/qwen3-vl.yaml \
  --output-dir runs/robodojo_328_eval
```

## Prefix-Cache Options

When serving against backends with prefix KV-caching (such as vLLM `--enable-prefix-caching` or cloud prompt caching):

- `--context-policy block_windowed_images:<keep_min>:<keep_max>` (e.g. `block_windowed_images:4:8`): keeps the prompt prefix unchanged within each epoch and evicts old image turns in blocks instead of shifting the prefix every turn.
- `--context-policy compaction:<keep>:<stride>` (e.g. `compaction:6:4`, default `stride=1`): compacts older turns in fixed-size strides rather than every turn.
- `--stable-prefix` (`stream` and `live`): keeps `messages[0]` immutable on `instruction_update` and passes goal changes via append-only `[EVENT]` notes.
- `--adaptive-effort` (`stream` and `live`, optional `--initial-effort low|medium|high|xhigh` on `stream`): adapts reasoning effort across coarse cruise (`low` or non-thinking on binary thinking backends), fine alignment or gripper actions, mid-task interrupts, and repeated stalls (`medium` to `xhigh`) across OpenAI, Qwen vLLM, DashScope, and DeepSeek endpoints.
- **Duplex session hold & forked-prefix read-only side-channel** (`stream` `pause`/`resume`/`readonly_query` events and `live` pause/status/resume/cancel commands, speech-onset hold, and `POST /ask`): holds active motion without losing the current goal and branches read-only visual Q&A requests off the cached prompt prefix without mutating the main control trajectory.

## Scoring & Wilson 95% CI

```bash
python3 -m benchmarks score runs/libero_200_eval/trajectories.jsonl
```

When present in trajectory logs, `score` also summarizes streaming `TTFT` (p50 and p95), token-weighted `Prefix cache` hit rate from provider-reported `cached_tokens`, `Reasoning` token share per turn, and `Effort tiers` distribution.

## Adding a New Benchmark

Create `benchmarks/envs/<name>/env.py` implementing `BenchmarkEnv` + `EnvSpec`, add its episode config(s), and register it in `benchmarks/envs/__init__.py`—no changes to `benchmarks/core/` or `benchmarks/runners/` are required.
