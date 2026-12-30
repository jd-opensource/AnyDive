from __future__ import annotations

from dataclasses import replace
import argparse
import asyncio
import json
import os
import signal
import sys
import time
from pathlib import Path
from typing import Any

from benchmarks.core.agent import AgentConfig, JsonPoseAgent
from benchmarks.core.duplex_agent import (
    StreamingAgentConfig,
    StreamingDuplexAgent,
)
from benchmarks.core.episodes import load_episodes, stratified_subset
from benchmarks.core.model import (
    MockPolicyTransport,
    ModelTransport,
    OpenAIChatTransport,
    build_context_policy,
    get_profile,
    load_model_registry_yaml,
)
from benchmarks.core.protocol import JsonBlockProtocol
from benchmarks.core.schema import ClockMode, EnvEvent, EpisodeSpec
from benchmarks.core.scoring import (
    format_summary_table,
    load_jsonl_records,
    summarize_records,
)
from benchmarks.envs import (
    BENCHMARK_REGISTRY,
    create_env,
    create_streaming_env,
    get_benchmark,
    resolve_split_path,
)
from benchmarks.runners.local import AsyncEvalRunner, format_run_banner
from benchmarks.runners.cluster import (
    build_libero_cluster_plan,
    build_robodojo_cluster_plan,
)


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="python -m benchmarks",
        description="Unified CUA / RUA Benchmark Harness for AnyDive (LIBERO, RoboDojo).",
    )
    sub = p.add_subparsers(dest="command", required=True)

    sub.add_parser("list", help="List registered benchmarks, splits, cameras, and schemas.")

    chk = sub.add_parser("check", help="Run a live 1-episode environment smoke check.")
    chk.add_argument("--benchmark", required=True, choices=sorted(BENCHMARK_REGISTRY))
    chk.add_argument("--backend", default=None, choices=["local", "ray", "http"])
    chk.add_argument("--split", default="smoke", help="Built-in split name or JSON episode path.")
    chk.add_argument("--episode-index", type=int, default=0)
    chk.add_argument("--action-json", default=None, help="Optional canonical JSON action to step once.")
    chk.add_argument("--clock", default="paused", choices=[c.value for c in ClockMode])
    chk.add_argument("--virtual-hold-s", type=float, default=0.0, help="Test advance_clock(s) when --clock virtual.")
    chk.add_argument("--work-dir", default=None)
    chk.add_argument("--ray-address", default=None)
    chk.add_argument("--robodojo-bridge-url", default=None, help="HTTP URL of robodojo_http_bridge.py (e.g. http://host:18766).")

    ev = sub.add_parser("eval", help="Run benchmark evaluation with an OpenAI-compatible, vLLM, or mock model.")
    ev.add_argument("--benchmark", required=True, choices=sorted(BENCHMARK_REGISTRY))
    ev.add_argument("--backend", default=None, choices=["local", "ray", "http"])
    ev.add_argument("--split", default="smoke", help="Built-in split name (all, goal_val, smoke) or JSON path.")
    ev.add_argument("--data-sources", nargs="*", default=None, help="Filter by data_source (e.g. libero_spatial).")
    ev.add_argument("--subset-total", type=int, default=None, help="Stratified subset size (e.g. 200 for LIBERO-200).")
    ev.add_argument("--subset-seed", type=int, default=0)
    ev.add_argument("--limit", type=int, default=None, help="Take first N episodes after filtering.")
    ev.add_argument("--clock", default="paused", choices=[c.value for c in ClockMode])
    ev.add_argument("--virtual-latency-mode", default="wall", choices=["wall", "token_rate"])
    ev.add_argument("--ref-tokens-per-s", type=float, default=120.0)
    ev.add_argument("--max-sim-time-s", type=float, default=None)
    ev.add_argument(
        "--context-policy",
        default="full_history",
        help="full_history | windowed_images:8 | block_windowed_images:4:8 | compaction:6[:stride]",
    )
    ev.add_argument("--profile", default=None, help="Model profile (qwen3_vl, qwen36, gpt6_terra, deepseek_chat, openai_chat).")
    ev.add_argument("--model-config", default=None, help="Path to YAML model registry file.")
    ev.add_argument("--base-url", default=None, help="OpenAI-compatible API base URL.")
    ev.add_argument("--model", default=None, help="Model name for API requests.")
    ev.add_argument("--api-key-env", default=None, help="Env var holding the API key.")
    ev.add_argument("--no-stream", action="store_true", help="Disable SSE streaming.")
    ev.add_argument("--mock", action="store_true", help="Use deterministic zero-delta MockPolicyTransport.")
    ev.add_argument("--mock-delay-s", type=float, default=0.0)
    ev.add_argument("--max-turns", type=int, default=80)
    ev.add_argument("--max-response-tokens", type=int, default=256000)
    ev.add_argument("--concurrency", type=int, default=1)
    ev.add_argument("--step", type=int, default=0)
    ev.add_argument("--output-dir", required=True)
    ev.add_argument("--resume", action="store_true")
    ev.add_argument("--events-json", default=None, help="Optional JSON list of scheduled Track B EnvEvents.")
    ev.add_argument("--work-dir", default=None)
    ev.add_argument("--ray-address", default=None)
    ev.add_argument("--robodojo-bridge-url", default=None, help="HTTP URL of robodojo_http_bridge.py (e.g. http://host:18766).")

    cl = sub.add_parser("cluster", help="Print official JBC multi-GPU Ray cluster eval SOP commands.")
    cl.add_argument("--benchmark", required=True, choices=["libero", "robodojo"])
    cl.add_argument("--eval-job-id", default="<EVAL_JOB_ID>")
    cl.add_argument("--sim-job-id", default="<SIM_JOB_ID>")
    cl.add_argument("--model", default=None)
    cl.add_argument("--draft-model", default=None)
    cl.add_argument("--speculative-tokens", type=int, default=3)
    cl.add_argument("--episodes", default=None)
    cl.add_argument("--rollout-nnodes", type=int, default=None)
    cl.add_argument("--sim-nnodes", type=int, default=1)
    cl.add_argument("--lmcache-l1-gb", type=int, default=300)
    cl.add_argument("--eval-step", type=int, default=0)
    cl.add_argument("--run-dir", default=None)
    cl.add_argument("--work-dir", default=None)

    sc = sub.add_parser("score", help="Score trajectories.jsonl or eval_0.jsonl with Wilson 95%% CI.")
    sc.add_argument("jsonl_path", help="Path to trajectories.jsonl or eval_<step>.jsonl")
    sc.add_argument("--step", type=int, default=0, help="Expected evaluation step for all records (default: 0).")
    sc.add_argument("--json-out", default=None, help="Optional path to write full summary JSON.")

    st = sub.add_parser(
        "stream",
        help="Run continuous video-stream RUA evaluation (KV prewarm + mid-stream SSE cancel).",
    )
    st.add_argument("--benchmark", required=True, choices=["libero", "robodojo"])
    st.add_argument("--split", default="smoke")
    st.add_argument("--data-sources", nargs="*", default=None, help="Filter by data_source (e.g. libero_spatial).")
    st.add_argument("--subset-total", type=int, default=None, help="Stratified subset size (e.g. 40 or 200).")
    st.add_argument("--subset-seed", type=int, default=0)
    st.add_argument("--limit", type=int, default=None, help="Take first N episodes after filtering.")
    st.add_argument("--stream-hz", type=float, default=2.5, help="Continuous video frame rate (Hz).")
    st.add_argument("--frame-size", type=int, default=512, help="LIBERO stream camera resolution (e.g. 256 or 512).")
    st.add_argument("--clock", default="wallclock", choices=[c.value for c in ClockMode])
    st.add_argument("--no-realtime-pacing", action="store_true")
    st.add_argument("--context-policy", default="windowed_images:5")
    st.add_argument("--profile", default=None)
    st.add_argument("--model-config", default=None)
    st.add_argument("--base-url", default=None)
    st.add_argument("--model", default=None)
    st.add_argument("--api-key-env", default=None)
    st.add_argument("--no-stream", action="store_true")
    st.add_argument("--mock", action="store_true")
    st.add_argument("--mock-delay-s", type=float, default=0.0)
    st.add_argument("--prewarm-kv", action="store_true", help="Enable async KV-cache prewarm on changed frames.")
    st.add_argument("--no-replan-during-motion", action="store_true", help="Wait for action completion before replanning.")
    st.add_argument("--min-replan-interval-s", type=float, default=0.5, help="Minimum sim-time gap between mid-motion replans.")
    st.add_argument("--no-motion-compensation", action="store_true", help="Disable async motion delta compensation.")
    st.add_argument("--no-fine-motion-guard", action="store_true", help="Allow mid-motion preemption during gripper/fine alignment actions.")
    st.add_argument("--fine-distance-cm", type=float, default=3.0, help="Arm displacement threshold (cm) below which mid-motion preemption pauses.")
    st.add_argument("--no-early-dispatch", action="store_true", help="Wait for SSE EOS instead of dispatching immediately on closed action JSON.")
    st.add_argument("--max-concurrent-requests", type=int, default=2, help="Bounded overlapping HTTP+SSE request slots (default: 2).")
    st.add_argument("--no-interrupt-on-change", action="store_true")
    st.add_argument("--stable-prefix", action="store_true", help="Keep system prompt immutable across instruction updates for prefix KV-cache reuse.")
    st.add_argument("--adaptive-effort", action="store_true", help="Adapt reasoning effort across coarse, fine, stalled, and interrupted phases.")
    st.add_argument(
        "--initial-effort",
        default=None,
        choices=["low", "medium", "high", "xhigh"],
        help="Starting effort gear when --adaptive-effort is enabled (default: low).",
    )
    st.add_argument("--max-wall-s", type=float, default=240.0)
    st.add_argument("--max-actions", type=int, default=60)
    st.add_argument("--max-frames", type=int, default=600)
    st.add_argument("--video-frames-per-turn", type=int, default=2)
    st.add_argument("--concurrency", type=int, default=1)
    st.add_argument("--output-dir", required=True)
    st.add_argument("--resume", action="store_true")
    st.add_argument("--backend", default=None, choices=["local", "ray", "http"])
    st.add_argument("--work-dir", default=None)
    st.add_argument("--ray-address", default=None)
    st.add_argument("--robodojo-bridge-url", default=None, help="HTTP URL of robodojo_http_bridge.py (e.g. http://host:18766).")
    st.add_argument("--events-json", default=None)

    lv = sub.add_parser(
        "live",
        help="Start the interactive browser voice & text live control console (LIBERO & RoboDojo).",
    )
    lv.add_argument("--benchmark", required=True, choices=["libero", "robodojo"])
    lv.add_argument("--host", default="127.0.0.1", help="HTTP/WebSocket bind host (default: 127.0.0.1).")
    lv.add_argument("--port", type=int, default=8772, help="Browser console port (default: 8772).")
    lv.add_argument("--split", default="smoke", help="Built-in split name or JSON episode path.")
    lv.add_argument("--data-sources", nargs="*", default=None)
    lv.add_argument("--episode-index", type=int, default=0, help="Initial scene episode index.")
    lv.add_argument("--stream-hz", type=float, default=2.5, help="Live camera grid rate (Hz).")
    lv.add_argument("--frame-size", type=int, default=512, help="LIBERO camera resolution (e.g. 256 or 512).")
    lv.add_argument("--context-policy", default="windowed_images:5")
    lv.add_argument("--profile", default=None)
    lv.add_argument("--model-config", default=None, help="Path to YAML model registry file.")
    lv.add_argument("--base-url", default=None, help="OpenAI-compatible API base URL.")
    lv.add_argument("--model", default=None, help="Decision model ID.")
    lv.add_argument("--api-key-env", default=None, help="Env var holding the API key.")
    lv.add_argument("--key-file", default=None, help="Optional file containing API key (or ANYDIVE_KEY_FILE).")
    lv.add_argument(
        "--reasoning-effort",
        default=None,
        choices=["none", "low", "medium", "high", "xhigh"],
        help="Override thinking/reasoning effort for snappy interactive response.",
    )
    lv.add_argument("--max-step-cm", type=float, default=12.0, help="Clamp single-turn translation step (cm; <=0 disables).")
    lv.add_argument("--no-stream", action="store_true")
    lv.add_argument("--mock", action="store_true", help="Run console with deterministic MockPolicyTransport.")
    lv.add_argument("--mock-delay-s", type=float, default=0.0)
    lv.add_argument("--no-replan-during-motion", action="store_true")
    lv.add_argument("--min-replan-interval-s", type=float, default=0.5)
    lv.add_argument("--no-motion-compensation", action="store_true")
    lv.add_argument("--no-fine-motion-guard", action="store_true")
    lv.add_argument("--fine-distance-cm", type=float, default=3.0)
    lv.add_argument("--no-early-dispatch", action="store_true")
    lv.add_argument("--max-concurrent-requests", type=int, default=2)
    lv.add_argument("--no-interrupt-on-change", action="store_true")
    lv.add_argument("--stable-prefix", action="store_true", help="Keep system prompt immutable across instruction updates for prefix KV-cache reuse.")
    lv.add_argument("--adaptive-effort", action="store_true", help="Adapt reasoning effort across coarse, fine, stalled, and interrupted phases.")
    lv.add_argument("--video-frames-per-turn", type=int, default=2)
    lv.add_argument("--voice-model", default="gpt-4o-realtime-preview", help="OpenAI Realtime voice session model.")
    lv.add_argument("--transcription-model", default="gpt-4o-mini-transcribe", help="Realtime VAD transcription model.")
    lv.add_argument("--no-realtime-voice", action="store_true", help="Use browser Web Speech API instead of server /v1/realtime.")
    lv.add_argument("--seconds", type=float, default=0.0, help="Optional run duration limit in seconds (0 = run until Ctrl+C).")
    lv.add_argument("--backend", default=None, choices=["local", "ray", "http"])
    lv.add_argument("--work-dir", default=None)
    lv.add_argument("--ray-address", default=None)
    lv.add_argument("--robodojo-bridge-url", default=None, help="HTTP URL of robodojo_http_bridge.py (e.g. http://127.0.0.1:18766).")

    return p


def _cmd_list() -> int:
    for name, reg in sorted(BENCHMARK_REGISTRY.items()):
        spec = reg.spec
        print(f"{name} ({spec.domain.upper()}, {spec.version})")
        print(f"  env_class: {spec.env_class}")
        print(f"  stateful:  {spec.stateful}  |  control_hz: {spec.control_hz}  |  default_backend: {reg.default_backend}")
        print(f"  cameras:   {', '.join(spec.cameras)} ({spec.image_size})")
        print(f"  clocks:    {', '.join(c.value for c in spec.supported_clocks)}")
        print(f"  schema:    { {k: list(v) for k, v in spec.action_schema.items()} }")
        splits_info = []
        for s_name, s_path in sorted(reg.splits.items()):
            eps = load_episodes(s_path, benchmark=name)
            splits_info.append(f"{s_name}={len(eps)}ep")
        print(f"  splits:    {', '.join(splits_info)}")
    return 0


async def _cmd_check(args: argparse.Namespace) -> int:
    split_path = resolve_split_path(args.benchmark, args.split)
    episodes = load_episodes(split_path, benchmark=args.benchmark)
    episode = episodes[args.episode_index]

    env_kwargs: dict[str, Any] = {
        "backend": args.backend or get_benchmark(args.benchmark).default_backend,
        "work_dir": args.work_dir,
        "ray_address": args.ray_address,
    }
    if args.benchmark == "robodojo" and args.robodojo_bridge_url:
        env_kwargs["bridge_url"] = args.robodojo_bridge_url
    env = create_env(args.benchmark, **env_kwargs)
    clock = ClockMode(args.clock)
    t0 = time.monotonic()
    try:
        obs = await env.open(episode, clock_mode=clock)
        frame_sizes = [(f.name, f.width, f.height) for f in (obs.frames or [])]
        print(
            f"[open] {args.benchmark} {episode.data_source} {episode.env_args} "
            f"in {time.monotonic() - t0:.2f}s | frames={frame_sizes}"
        )
        print(f"  instruction: {obs.instruction}")
        print(f"  state:       {json.dumps(obs.state)}")

        if clock == ClockMode.VIRTUAL and args.virtual_hold_s > 0:
            adv = await env.advance_clock(args.virtual_hold_s)
            if adv is not None:
                print(
                    f"[advance_clock] +{args.virtual_hold_s:.2f}s -> t_sim={adv.t_sim:.2f}s "
                    f"hold_steps={adv.executed_steps} done={adv.done}"
                )

        if args.action_json:
            action = json.loads(args.action_json)
            JsonBlockProtocol.check_action(action, env.spec.action_schema)
            t1 = time.monotonic()
            obs2 = await env.step(action)
            print(
                f"[step] executed={obs2.executed_steps} outcome={obs2.outcome} "
                f"done={obs2.done} success={obs2.is_success} in {time.monotonic() - t1:.2f}s"
            )
            print(f"  new_state:   {json.dumps(obs2.state)}")
    finally:
        shutdown = getattr(env, "shutdown", None)
        if callable(shutdown):
            await shutdown()
        else:
            await env.close()
    return 0


def _build_transport_and_profile(args: argparse.Namespace) -> tuple[ModelTransport, Any, str, dict[str, Any] | None]:
    reg_cfg: dict[str, Any] = {}
    if args.model_config:
        reg_cfg = load_model_registry_yaml(args.model_config)

    profile_name = args.profile or reg_cfg.get("profile") or "qwen3_vl"
    profile = get_profile(profile_name)
    context_policy_name = args.context_policy or reg_cfg.get("default_context_policy") or "full_history"
    sampling = reg_cfg.get("sampling")

    if args.mock:
        transport: ModelTransport = MockPolicyTransport(
            name=args.model or "mock-zero-policy",
            simulated_delay_s=args.mock_delay_s,
        )
        return transport, profile, context_policy_name, sampling

    base_url = args.base_url or reg_cfg.get("base_url")
    model = args.model or reg_cfg.get("model")
    if not base_url or not model:
        raise SystemExit("Provide --mock, --model-config <yaml>, or both --base-url and --model.")

    transport = OpenAIChatTransport(
        base_url=base_url,
        model=model,
        api_key_env=args.api_key_env or reg_cfg.get("api_key_env"),
        stream=not args.no_stream,
    )
    return transport, profile, context_policy_name, sampling


def _select_episodes(args: argparse.Namespace) -> list[EpisodeSpec]:
    if args.data_sources == []:
        raise SystemExit("--data-sources requires at least one source.")
    if args.subset_total is not None and args.subset_total < 0:
        raise SystemExit("--subset-total must be non-negative.")
    if args.limit is not None and args.limit < 0:
        raise SystemExit("--limit must be non-negative.")

    split_path = resolve_split_path(args.benchmark, args.split)
    episodes = load_episodes(
        split_path,
        benchmark=args.benchmark,
        data_sources=args.data_sources,
    )
    if args.subset_total is not None:
        episodes = stratified_subset(episodes, total=args.subset_total, seed=args.subset_seed)
    if args.limit is not None:
        episodes = episodes[: args.limit]
    if not episodes:
        raise SystemExit(
            f"No episodes selected for {args.benchmark} split {args.split!r}. "
            "Check --data-sources, --subset-total and --limit."
        )
    return episodes


async def _cmd_eval(args: argparse.Namespace) -> int:
    episodes = _select_episodes(args)

    default_events: list[EnvEvent] = []
    if args.events_json:
        raw_events = json.loads(Path(args.events_json).read_text(encoding="utf-8"))
        default_events = [
            EnvEvent(t_sim=float(e["t_sim"]), kind=str(e["kind"]), payload=dict(e.get("payload") or {}))
            for e in raw_events
        ]

    transport, profile, ctx_name, sampling = _build_transport_and_profile(args)
    agent = JsonPoseAgent(
        transport,
        profile=profile,
        context_policy=build_context_policy(ctx_name),
        config=AgentConfig(
            clock_mode=ClockMode(args.clock),
            max_turns=args.max_turns,
            max_response_tokens=args.max_response_tokens,
            max_sim_time_s=args.max_sim_time_s,
            virtual_latency_mode=args.virtual_latency_mode,
            ref_tokens_per_s=args.ref_tokens_per_s,
            sampling=sampling,
        ),
    )

    backend_name = args.backend or get_benchmark(args.benchmark).default_backend

    def make_env():
        kw: dict[str, Any] = {
            "backend": backend_name,
            "work_dir": args.work_dir,
            "ray_address": args.ray_address,
        }
        if args.benchmark == "robodojo" and args.robodojo_bridge_url:
            kw["bridge_url"] = args.robodojo_bridge_url
        return create_env(args.benchmark, **kw)

    def on_progress(done_n: int, total_n: int, rec: Any) -> None:
        print(
            f"[{done_n}/{total_n}] {rec.data_source} score={rec.score:.1f} "
            f"turns={rec.num_turns} steps={rec.executed_steps} reason={rec.end_reason.value}",
            flush=True,
        )

    runner = AsyncEvalRunner(
        env_factory=make_env,
        agent=agent,
        output_dir=args.output_dir,
        concurrency=args.concurrency,
        step=args.step,
        split=args.split,
        resume=args.resume,
        default_events=default_events,
        progress_callback=on_progress,
    )
    try:
        summary = await runner.run(episodes)
    finally:
        await transport.close()

    print(format_run_banner(summary, Path(args.output_dir)))
    return 0


def _cmd_cluster(args: argparse.Namespace) -> int:
    if args.benchmark == "libero":
        plan = build_libero_cluster_plan(
            eval_job_id=args.eval_job_id,
            model_path=args.model,
            draft_model_path=args.draft_model,
            speculative_tokens=args.speculative_tokens,
            episodes_path=args.episodes,
            rollout_nnodes=args.rollout_nnodes or 4,
            lmcache_l1_gb=args.lmcache_l1_gb,
            eval_step=args.eval_step,
            run_dir=args.run_dir,
            work_dir=args.work_dir,
        )
    else:
        plan = build_robodojo_cluster_plan(
            eval_job_id=args.eval_job_id,
            sim_job_id=args.sim_job_id,
            model_path=args.model,
            draft_model_path=args.draft_model,
            speculative_tokens=args.speculative_tokens,
            episodes_path=args.episodes,
            rollout_nnodes=args.rollout_nnodes or 1,
            sim_nnodes=args.sim_nnodes,
            lmcache_l1_gb=args.lmcache_l1_gb,
            eval_step=args.eval_step,
            run_dir=args.run_dir,
            work_dir=args.work_dir,
        )
    print(plan.render())
    return 0


def _cmd_score(args: argparse.Namespace) -> int:
    records = load_jsonl_records(args.jsonl_path)
    try:
        summary = summarize_records(records, step=args.step)
    except ValueError as exc:
        raise SystemExit(f"Cannot score {args.jsonl_path}: {exc}") from None
    print(format_summary_table(summary))
    if args.json_out:
        Path(args.json_out).write_text(
            json.dumps(summary, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
        )
    return 0


async def _cmd_stream(args: argparse.Namespace) -> int:
    episodes = _select_episodes(args)

    default_events: list[EnvEvent] = []
    if args.events_json:
        raw_events = json.loads(Path(args.events_json).read_text(encoding="utf-8"))
        default_events = [
            EnvEvent(t_sim=float(e["t_sim"]), kind=str(e["kind"]), payload=dict(e.get("payload") or {}))
            for e in raw_events
        ]

    transport, profile, ctx_name, sampling = _build_transport_and_profile(args)
    cfg = StreamingAgentConfig(
        stream_hz=args.stream_hz,
        clock_mode=ClockMode(args.clock),
        realtime_pacing=not args.no_realtime_pacing,
        max_wall_s=args.max_wall_s,
        max_actions=args.max_actions,
        max_frames=args.max_frames,
        prewarm_kv=args.prewarm_kv,
        replan_during_motion=not args.no_replan_during_motion,
        min_replan_interval_s=args.min_replan_interval_s,
        motion_compensation=not args.no_motion_compensation,
        fine_motion_guard=not args.no_fine_motion_guard,
        fine_distance_cm=args.fine_distance_cm,
        max_concurrent_requests=args.max_concurrent_requests,
        early_dispatch_on_json=not args.no_early_dispatch,
        interrupt_on_scene_change=not args.no_interrupt_on_change,
        stable_system_prompt=args.stable_prefix,
        adaptive_effort=args.adaptive_effort,
        initial_effort=args.initial_effort or ("low" if args.adaptive_effort else "xhigh"),
        video_frames_per_turn=args.video_frames_per_turn,
        sampling=sampling,
    )
    ctx_policy = build_context_policy(ctx_name)
    agent = StreamingDuplexAgent(
        transport, profile=profile, context_policy=ctx_policy, config=cfg
    )

    def make_env():
        return create_streaming_env(
            args.benchmark,
            backend=args.backend,
            work_dir=args.work_dir,
            ray_address=args.ray_address,
            bridge_url=args.robodojo_bridge_url,
            frame_size=args.frame_size,
        )

    def on_progress(done_n: int, total_n: int, rec: Any) -> None:
        m = rec.metrics
        extra = (
            f"frames={m.get('frames_streamed', 0)} fps={m.get('effective_stream_fps', 0)} "
            f"preempts={m.get('action_preemptions', 0)} mid_replans={m.get('mid_motion_replans', 0)} "
            f"comps={m.get('motion_compensations', 0)} fine_holds={m.get('fine_motion_holds', 0)} "
            f"overlaps={m.get('overlapping_requests', 0)} early={m.get('early_dispatches', 0)} "
            f"prewarms={m.get('kv_prewarms', 0)} cancels={m.get('sse_cancellations', 0)}"
        )
        print(
            f"[{done_n}/{total_n}] {rec.data_source} score={rec.score:.1f} "
            f"actions={rec.num_chunks} steps={rec.executed_steps} reason={rec.end_reason.value} | {extra}",
            flush=True,
        )

    runner = AsyncEvalRunner(
        env_factory=make_env,
        agent=agent,
        output_dir=args.output_dir,
        concurrency=args.concurrency,
        step=0,
        split=f"{args.split}_stream",
        resume=args.resume,
        default_events=default_events,
        progress_callback=on_progress,
    )
    try:
        summary = await runner.run(episodes)
    finally:
        await transport.close()

    print(format_run_banner(summary, Path(args.output_dir)))
    return 0


def _resolve_optional_key_file(path_str: str | None) -> str | None:
    candidate = path_str or os.environ.get("ANYDIVE_KEY_FILE")
    if not candidate:
        return None
    raw_lines = Path(candidate).expanduser().read_text(encoding="utf-8").splitlines()
    for ln in raw_lines:
        s = ln.strip()
        if not s or s.startswith("#"):
            continue
        if s.startswith("export "):
            s = s[len("export ") :].strip()
        k, sep, val = s.partition("=")
        if sep and k.strip().endswith("_API_KEY"):
            return val.strip().strip("'\"")
        return s.strip("'\"")
    return None


def _apply_reasoning_effort_override(profile: Any, effort: str | None) -> Any:
    if not effort:
        return profile
    extra = dict(profile.extra_body)
    if "chat_template_kwargs" in extra and isinstance(extra["chat_template_kwargs"], dict):
        ctk = dict(extra["chat_template_kwargs"])
        ctk["enable_thinking"] = effort != "none"
        if effort != "none":
            ctk["reasoning_effort"] = effort
        extra["chat_template_kwargs"] = ctk
    elif effort == "none" and profile.name.startswith("deepseek"):
        extra["thinking"] = {"type": "disabled"}
    else:
        extra["reasoning_effort"] = effort
    return replace(profile, extra_body=extra)


async def _cmd_live(args: argparse.Namespace) -> int:
    from benchmarks.live.server import LiveConsoleConfig, LiveConsoleServer

    split_path = resolve_split_path(args.benchmark, args.split)
    episodes = load_episodes(
        split_path,
        benchmark=args.benchmark,
        data_sources=args.data_sources,
    )
    if not episodes:
        raise SystemExit(f"No episodes found in split {args.split!r} for {args.benchmark}")

    reg_cfg: dict[str, Any] = load_model_registry_yaml(args.model_config) if args.model_config else {}
    file_key = _resolve_optional_key_file(args.key_file)
    api_key_env = args.api_key_env or reg_cfg.get("api_key_env") or "OPENAI_API_KEY"
    resolved_key = file_key or os.environ.get(api_key_env, "").strip()

    if args.mock:
        profile = get_profile(args.profile or reg_cfg.get("profile") or "qwen3_vl")
        transport: ModelTransport = MockPolicyTransport(
            name=args.model or "mock-live-policy",
            simulated_delay_s=args.mock_delay_s,
        )
        model_label = args.model or "mock-live-policy"
        base_url = None
        sampling = reg_cfg.get("sampling")
    else:
        base_url = args.base_url or reg_cfg.get("base_url")
        model_name = args.model or reg_cfg.get("model")
        if not base_url or not model_name:
            raise SystemExit("Provide --mock, --model-config <yaml>, or both --base-url and --model.")
        profile = get_profile(args.profile or reg_cfg.get("profile") or "qwen3_vl")
        profile = _apply_reasoning_effort_override(profile, args.reasoning_effort)
        transport = OpenAIChatTransport(
            base_url=base_url,
            model=model_name,
            api_key=resolved_key or None,
            api_key_env=api_key_env,
            stream=not args.no_stream,
        )
        model_label = model_name
        sampling = reg_cfg.get("sampling")

    ctx_name = args.context_policy or reg_cfg.get("default_context_policy") or "windowed_images:5"
    ctx_policy = build_context_policy(ctx_name)
    image_turns = getattr(ctx_policy, "keep_image_turns", 5)

    env = create_streaming_env(
        args.benchmark,
        backend=args.backend,
        work_dir=args.work_dir,
        ray_address=args.ray_address,
        bridge_url=args.robodojo_bridge_url,
        frame_size=args.frame_size,
        continuous_session=True,
    )

    use_rt_voice = (
        not args.no_realtime_voice
        and not args.mock
        and bool(base_url)
        and bool(resolved_key)
    )
    initial_effort = "low"
    if args.reasoning_effort == "medium":
        initial_effort = "medium"
    elif args.reasoning_effort in ("high", "xhigh"):
        initial_effort = "xhigh"

    live_cfg = LiveConsoleConfig(
        benchmark=args.benchmark,
        host=args.host,
        port=args.port,
        stream_hz=args.stream_hz,
        video_frames_per_turn=args.video_frames_per_turn,
        image_turns=int(image_turns),
        replan_during_motion=not args.no_replan_during_motion,
        min_replan_interval_s=args.min_replan_interval_s,
        motion_compensation=not args.no_motion_compensation,
        fine_motion_guard=not args.no_fine_motion_guard,
        fine_distance_cm=args.fine_distance_cm,
        max_step_cm=args.max_step_cm if args.max_step_cm > 0 else None,
        max_concurrent_requests=args.max_concurrent_requests,
        early_dispatch_on_json=not args.no_early_dispatch,
        interrupt_on_scene_change=not args.no_interrupt_on_change,
        stable_system_prompt=args.stable_prefix,
        decision_model_label=model_label,
        realtime_base_url=base_url if use_rt_voice else None,
        realtime_api_key=resolved_key if use_rt_voice else None,
        voice_model=args.voice_model,
        transcription_model=args.transcription_model,
        sampling=sampling,
        adaptive_effort=args.adaptive_effort,
        initial_effort=initial_effort,
    )

    console = LiveConsoleServer(
        env=env,
        episodes=episodes,
        transport=transport,
        profile=profile,
        context_policy=ctx_policy,
        config=live_cfg,
        initial_episode_index=args.episode_index,
    )

    stop_sig = asyncio.Event()
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            loop.add_signal_handler(sig, stop_sig.set)
        except NotImplementedError:
            pass

    await console.start()
    print(
        f"Live RUA Console ({args.benchmark}): http://{args.host}:{console.port}  "
        f"[model={model_label}, stream_hz={args.stream_hz}]",
        flush=True,
    )
    try:
        if args.seconds and args.seconds > 0:
            try:
                await asyncio.wait_for(stop_sig.wait(), timeout=float(args.seconds))
            except asyncio.TimeoutError:
                pass
        else:
            await stop_sig.wait()
    finally:
        await console.close()
        await transport.close()
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.command == "list":
        return _cmd_list()
    if args.command == "check":
        return asyncio.run(_cmd_check(args))
    if args.command == "eval":
        return asyncio.run(_cmd_eval(args))
    if args.command == "stream":
        return asyncio.run(_cmd_stream(args))
    if args.command == "live":
        return asyncio.run(_cmd_live(args))
    if args.command == "cluster":
        return _cmd_cluster(args)
    if args.command == "score":
        return _cmd_score(args)
    parser.error(f"Unknown command: {args.command}")
    return 2


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
