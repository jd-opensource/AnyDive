from __future__ import annotations

import asyncio
import json
import shlex
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from benchmarks.core.agent import AgentConfig, JsonPoseAgent
from benchmarks.core.model import MockPolicyTransport, OpenAIChatTransport, get_profile
from benchmarks.core.schema import ClockMode, EpisodeSpec
from benchmarks.core.scoring import (
    format_summary_table,
    load_jsonl_records,
    summarize_records,
    to_compact_summary,
    wilson_ci,
)
from benchmarks.envs.libero.env import LiberoBenchmarkEnv
from benchmarks.runners.cli import build_parser, main as cli_main
from benchmarks.runners.local import AsyncEvalRunner
from benchmarks.runners.cluster import (
    build_libero_cluster_plan,
    build_robodojo_cluster_plan,
)
from benchmarks.tests.test_envs_and_clock import _FakeLiberoBackend


class RunnerAndScoringTests(unittest.IsolatedAsyncioTestCase):
    async def test_async_runner_and_resume(self) -> None:
        episodes = [
            EpisodeSpec(
                benchmark="libero",
                data_source="libero_spatial" if i < 2 else "libero_goal",
                env_class="benchmarks.sim.libero.sim_env.LiberoSimEnv",
                env_args={"suite": "libero_spatial" if i < 2 else "libero_goal", "task_id": i, "trial_id": 0},
                index=i,
            )
            for i in range(4)
        ]
        agent = JsonPoseAgent(MockPolicyTransport(), config=AgentConfig(clock_mode=ClockMode.PAUSED))

        with tempfile.TemporaryDirectory() as tmp:
            out_dir = Path(tmp)
            runner = AsyncEvalRunner(
                env_factory=lambda: LiberoBenchmarkEnv(backend=_FakeLiberoBackend(succeed_on_step=1)),
                agent=agent,
                output_dir=out_dir,
                concurrency=2,
                split="smoke",
            )
            summary = await runner.run(episodes[:2])
            self.assertEqual(summary["episodes"], 2)
            self.assertAlmostEqual(summary["score"], 1.0)

            resumed_runner = AsyncEvalRunner(
                env_factory=lambda: LiberoBenchmarkEnv(backend=_FakeLiberoBackend(succeed_on_step=1)),
                agent=agent,
                output_dir=out_dir,
                concurrency=2,
                split="smoke",
                resume=True,
            )
            full_summary = await resumed_runner.run(episodes)
            self.assertEqual(full_summary["episodes"], 4)
            self.assertAlmostEqual(full_summary["score"], 1.0)
            self.assertEqual(set(full_summary["by_data_source"].keys()), {"libero_spatial", "libero_goal"})

            eval_sum = json.loads((out_dir / "eval_0_summary.json").read_text())
            self.assertEqual(eval_sum["episodes"], 4)
            self.assertEqual(len(load_jsonl_records(out_dir / "eval_0.jsonl")), 4)

    async def test_failed_run_cannot_append_after_resume(self) -> None:
        started = asyncio.Event()
        release = asyncio.Event()
        finished = asyncio.Event()
        drained_at_shutdown = []

        class DelayedBackend(_FakeLiberoBackend):
            async def rollout(self, env_args, history, action):
                if action is not None and env_args["task_id"] == 1:
                    await started.wait()
                    raise RuntimeError("rollout failed")
                if action is not None and env_args["task_id"] == 2:
                    started.set()
                    try:
                        await release.wait()
                    finally:
                        finished.set()
                return await super().rollout(env_args, history, action)

        class TrackedEnv(LiberoBenchmarkEnv):
            async def shutdown(self):
                drained_at_shutdown.append(finished.is_set())
                await super().shutdown()

        episodes = [
            EpisodeSpec(
                benchmark="libero",
                data_source="libero_spatial",
                env_class="benchmarks.sim.libero.sim_env.LiberoSimEnv",
                env_args={"suite": "libero_spatial", "task_id": i, "trial_id": 0},
                index=i,
            )
            for i in range(3)
        ]
        with tempfile.TemporaryDirectory() as tmp:
            runner = AsyncEvalRunner(
                env_factory=lambda: TrackedEnv(
                    backend=DelayedBackend(succeed_on_step=1)
                ),
                agent=JsonPoseAgent(MockPolicyTransport()),
                output_dir=tmp,
                concurrency=2,
            )
            with self.assertRaisesRegex(RuntimeError, "rollout failed"):
                await asyncio.wait_for(runner.run(episodes), timeout=5)
            retry = AsyncEvalRunner(
                env_factory=lambda: LiberoBenchmarkEnv(
                    backend=_FakeLiberoBackend(succeed_on_step=1)
                ),
                agent=runner.agent,
                output_dir=tmp,
                resume=True,
            )
            summary = await retry.run(episodes)
            release.set()
            await asyncio.wait_for(finished.wait(), timeout=5)

            self.assertEqual(summary["episodes"], len(episodes))
            for filename in ("trajectories.jsonl", "eval_0.jsonl"):
                rows = load_jsonl_records(Path(tmp) / filename)
                self.assertCountEqual(
                    [r["uid"] for r in rows], [ep.uid for ep in episodes]
                )
            self.assertEqual(drained_at_shutdown, [True, True])

    async def test_resume_after_interrupted_write(self) -> None:
        episodes = [
            EpisodeSpec(
                benchmark="libero",
                data_source="libero_goal",
                env_class="benchmarks.sim.libero.sim_env.LiberoSimEnv",
                env_args={"suite": "libero_goal", "task_id": i, "trial_id": 0},
                index=i,
            )
            for i in range(3)
        ]
        agent = JsonPoseAgent(MockPolicyTransport(), config=AgentConfig(clock_mode=ClockMode.PAUSED))

        def runner(out_dir: Path, *, resume: bool) -> AsyncEvalRunner:
            return AsyncEvalRunner(
                env_factory=lambda: LiberoBenchmarkEnv(backend=_FakeLiberoBackend(succeed_on_step=1)),
                agent=agent,
                output_dir=out_dir,
                step=7,
                resume=resume,
            )

        for case in ("trajectory", "newline", "eval", "between", "missing", "utf8"):
            with self.subTest(case=case), tempfile.TemporaryDirectory() as tmp:
                out_dir = Path(tmp)
                await runner(out_dir, resume=False).run(episodes[:2])
                traj = out_dir / "trajectories.jsonl"
                export = out_dir / "eval_7.jsonl"
                original = load_jsonl_records(export)
                if case == "trajectory":
                    traj.write_bytes(traj.read_bytes()[:-40])
                elif case == "newline":
                    traj.write_bytes(traj.read_bytes()[:-1])
                elif case == "eval":
                    export.write_bytes(export.read_bytes()[:-40])
                elif case == "between":
                    export.write_bytes(export.read_bytes().splitlines(keepends=True)[0])
                elif case == "missing":
                    export.unlink()
                else:
                    with traj.open("ab") as f:
                        f.write(b'{"instruction":"\xe4\xb8')

                rerun: list[int] = []
                resumed = runner(out_dir, resume=True)
                resumed.progress_callback = lambda _done, _total, rec: rerun.append(rec.env_args["task_id"])
                summary = await resumed.run(episodes)
                self.assertEqual(rerun, [1, 2] if case == "trajectory" else [2])
                self.assertEqual(summary["episodes"], 3)
                records = load_jsonl_records(traj)
                results = load_jsonl_records(export)
                self.assertEqual([r["env_args"]["task_id"] for r in records], [0, 1, 2])
                self.assertEqual([r["extra_fields"]["episode"]["env"]["task_id"] for r in results], [0, 1, 2])
                self.assertEqual(
                    [(r["uid"], r["score"]) for r in records],
                    [(r["uid"], r["score"]) for r in results],
                )
                self.assertEqual(results[:1], original[:1])
                self.assertTrue(traj.read_bytes().endswith(b"\n"))
                # No pending work: still repair a lost export, without running any episode.
                export.unlink()
                rerun.clear()
                await resumed.run(episodes)
                self.assertEqual(rerun, [])
                self.assertEqual(load_jsonl_records(export), results)

    async def test_resume_checks_model_and_clock_before_repairing_files(self) -> None:
        episodes = [
            EpisodeSpec(
                benchmark="libero",
                data_source="libero_goal",
                env_class="benchmarks.sim.libero.sim_env.LiberoSimEnv",
                env_args={"suite": "libero_goal", "task_id": i, "trial_id": 0},
                index=i,
            )
            for i in range(2)
        ]
        with tempfile.TemporaryDirectory() as tmp:
            def runner(
                model: str, resume: bool, clock: ClockMode = ClockMode.PAUSED
            ) -> AsyncEvalRunner:
                return AsyncEvalRunner(
                    env_factory=lambda: LiberoBenchmarkEnv(backend=_FakeLiberoBackend(succeed_on_step=1)),
                    agent=JsonPoseAgent(
                        MockPolicyTransport(name=model),
                        config=AgentConfig(clock_mode=clock),
                    ),
                    output_dir=tmp,
                    resume=resume,
                )

            await runner("model-a", False).run(episodes[:1])
            traj = Path(tmp) / "trajectories.jsonl"
            export = Path(tmp) / "eval_0.jsonl"
            with traj.open("ab") as f:
                f.write(b'{"step":')
            export.write_bytes(b"partial")
            before = (traj.read_bytes(), export.read_bytes())

            with self.assertRaisesRegex(ValueError, "model mismatch"):
                await runner("model-b", True).run(episodes)
            self.assertEqual((traj.read_bytes(), export.read_bytes()), before)

            with self.assertRaisesRegex(ValueError, "clock mode mismatch"):
                await runner("model-a", True, ClockMode.VIRTUAL).run(episodes)
            self.assertEqual((traj.read_bytes(), export.read_bytes()), before)

            summary = await runner("model-a", True).run(episodes)
            self.assertEqual(summary["episodes"], 2)
            self.assertEqual(len(load_jsonl_records(export)), 2)

    async def test_resume_preserves_export_on_recovery_failure(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            traj = Path(tmp) / "trajectories.jsonl"
            export = Path(tmp) / "eval_0.jsonl"
            original = b'{"score": 1.0}\n'
            export.write_bytes(original)
            runner = AsyncEvalRunner(
                env_factory=lambda: LiberoBenchmarkEnv(backend=_FakeLiberoBackend()),
                agent=JsonPoseAgent(MockPolicyTransport()),
                output_dir=tmp,
                resume=True,
            )
            with self.assertRaisesRegex(ValueError, "without its trajectory"):
                await runner.run([])
            for invalid_step in (1, False, 0.0):
                data = (json.dumps({"step": invalid_step}) + "\n").encode()
                traj.write_bytes(data)
                with self.assertRaisesRegex(ValueError, "mismatched step"):
                    await runner.run([])
                self.assertEqual(traj.read_bytes(), data)
                self.assertEqual(export.read_bytes(), original)
            traj.write_bytes(b'{"step":')
            with patch.object(Path, "replace", side_effect=OSError("replace failed")):
                with self.assertRaisesRegex(OSError, "replace failed"):
                    await runner.run([])
            self.assertEqual(export.read_bytes(), original)
            await runner.run([])
            self.assertEqual(export.read_bytes(), b"")

    async def test_resume_rejects_corruption_before_the_last_record(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            traj = Path(tmp) / "trajectories.jsonl"
            export = Path(tmp) / "eval_0.jsonl"
            broken = b'{"score": 1.0\n{"score": 0.0'
            traj.write_bytes(broken)
            export.write_bytes(b'{"score": 1.0}\n')
            runner = AsyncEvalRunner(
                env_factory=lambda: LiberoBenchmarkEnv(backend=_FakeLiberoBackend()),
                agent=JsonPoseAgent(MockPolicyTransport()),
                output_dir=tmp,
                resume=True,
            )
            with self.assertRaises(json.JSONDecodeError):
                await runner.run([])
            self.assertEqual(traj.read_bytes(), broken)
            self.assertEqual(export.read_bytes(), b'{"score": 1.0}\n')

    def test_summary_shows_wilson_bounds_overall_and_by_source(self) -> None:
        cases = [
            (0, "[0.00%, 27.75%]"),
            (1, "[1.79%, 40.42%]"),
            (9, "[59.58%, 98.21%]"),
            (10, "[72.25%, 100.00%]"),
        ]
        for count, bounds in cases:
            with self.subTest(count=count):
                records = [{"score": int(i < count), "data_source": "demo"} for i in range(10)]
                lines = format_summary_table(summarize_records(records)).splitlines()
                self.assertIn(f"95% Wilson CI {bounds}", lines[0])
                self.assertIn(f"95% Wilson CI {bounds}", lines[1])

        self.assertNotIn("Wilson", format_summary_table(summarize_records([])))

    def test_score_rejects_wrong_or_mixed_steps_before_writing(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp) / "trajectories.jsonl"
            output = Path(tmp) / "summary.json"
            output.write_bytes(b"existing summary")
            cases = [
                ([0, 0], ["--step", "7"]),
                ([7, 0], ["--step", "7"]),
                ([7], []),
                ([False], []),
                ([0.0], []),
            ]
            for steps, args in cases:
                with self.subTest(steps=steps, args=args):
                    data = "".join(json.dumps({"step": s, "score": 1}) + "\n" for s in steps)
                    source.write_text(data, encoding="utf-8")
                    with patch("builtins.print") as emit:
                        with self.assertRaisesRegex(SystemExit, "step mismatch"):
                            cli_main(["score", str(source), *args, "--json-out", str(output)])
                        emit.assert_not_called()
                    self.assertEqual(source.read_text(encoding="utf-8"), data)
                    self.assertEqual(output.read_bytes(), b"existing summary")

    def test_score_rejects_mixed_models_before_writing(self) -> None:
        records = [
            {"score": 1, "run_tag": {"model": "model-a"}},
            {"score": 0, "run_tag": {"model": "model-b"}},
        ]
        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp) / "trajectories.jsonl"
            output = Path(tmp) / "summary.json"
            source.write_text("".join(json.dumps(r) + "\n" for r in records), encoding="utf-8")
            output.write_bytes(b"existing summary")
            with patch("builtins.print") as emit:
                with self.assertRaisesRegex(SystemExit, "model mismatch at record 2"):
                    cli_main(["score", str(source), "--json-out", str(output)])
                emit.assert_not_called()
            self.assertEqual(output.read_bytes(), b"existing summary")

        with self.assertRaisesRegex(ValueError, "model mismatch at record 3"):
            summarize_records([{"run_tag": {}}, *records])
        with self.assertRaisesRegex(ValueError, "model mismatch at record 1"):
            summarize_records(records[:1], run_tag={"model": "model-b"})
        same = summarize_records([records[0], {"score": 0}, records[0]])
        self.assertEqual(same["episodes"], 3)
        self.assertEqual(same["run_tag"]["model"], "model-a")

    def test_score_rejects_mixed_clock_modes(self) -> None:
        paused = {"score": 1, "run_tag": {"clock_mode": "paused"}}
        virtual = {"score": 0, "run_tag": {"clock_mode": "virtual"}}
        legacy = {"score": 0, "run_tag": {"model": "model-a"}}
        with self.assertRaisesRegex(ValueError, "clock mode mismatch at record 3"):
            summarize_records([legacy, paused, virtual])
        with self.assertRaisesRegex(ValueError, "clock mode mismatch at record 1"):
            summarize_records([paused], run_tag={"clock_mode": "virtual"})
        same = summarize_records([paused, legacy, paused])
        self.assertEqual(same["episodes"], 3)
        self.assertEqual(same["run_tag"]["clock_mode"], "paused")

    def test_score_matching_steps_and_legacy_records(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp) / "eval_7.jsonl"
            output = Path(tmp) / "summary.json"
            source.write_text('{"step":7,"score":1}\n{"step":7,"score":0}\n', encoding="utf-8")
            with patch("builtins.print"):
                self.assertEqual(cli_main(["score", str(source), "--step", "7", "--json-out", str(output)]), 0)
            result = json.loads(output.read_text(encoding="utf-8"))
            self.assertEqual((result["step"], result["episodes"], result["score"]), (7, 2, 0.5))
            self.assertEqual(summarize_records([{"score": 1}])["step"], 0)

    def test_wilson_ci_and_cluster_plans(self) -> None:
        ci = wilson_ci(1482, 2000)
        self.assertAlmostEqual(ci["mean"], 0.741, places=4)
        self.assertAlmostEqual(ci["half_width"], 0.0192, places=3)

        lib_plan = build_libero_cluster_plan(eval_job_id="job-test-lib")
        lib_txt = lib_plan.render()
        self.assertIn("start_32g_ray_cluster.sh", lib_txt)
        self.assertIn("job-test-lib", lib_txt)

        rd_plan = build_robodojo_cluster_plan(eval_job_id="job-eval", sim_job_id="job-sim")
        rd_txt = rd_plan.render()
        self.assertIn("setup_robodojo_sim_pod.sh", rd_txt)
        self.assertIn("start_robodojo_dual_ray.sh", rd_txt)
        self.assertIn("job-sim", rd_txt)

    def test_cluster_plans_forward_eval_step(self) -> None:
        for build in (build_libero_cluster_plan, build_robodojo_cluster_plan):
            with self.subTest(builder=build.__name__):
                plan = build(eval_step=7)
                for command in ("eval", "score"):
                    marker = f" -m benchmarks {command} "
                    line, = [cmd for _, cmd in plan.steps if marker in cmd]
                    args = build_parser().parse_args([command, *shlex.split(line.split(marker)[1])])
                    self.assertEqual(args.step, 7)

    def test_empty_episode_selection_preserves_output(self) -> None:
        for command in ("eval", "stream"):
            with self.subTest(command=command), tempfile.TemporaryDirectory() as tmp:
                log = Path(tmp) / "trajectories.jsonl"
                summary = Path(tmp) / "summary.json"
                log.write_bytes(b"existing log")
                summary.write_bytes(b"existing summary")
                args = [command, "--benchmark", "libero", "--mock", "--output-dir", tmp]
                factory = "create_env" if command == "eval" else "create_streaming_env"
                env = LiberoBenchmarkEnv(backend=_FakeLiberoBackend())
                with patch(f"benchmarks.runners.cli.{factory}", return_value=env):
                    with self.assertRaisesRegex(SystemExit, "No episodes"):
                        cli_main([*args, "--data-sources", "libero_spatila"])
                self.assertEqual(log.read_bytes(), b"existing log")
                self.assertEqual(summary.read_bytes(), b"existing summary")

    def test_invalid_episode_counts_do_not_start_evaluation(self) -> None:
        cases = [
            (["--data-sources"], "data-sources"),
            (["--limit", "-1"], "limit"),
            (["--subset-total", "-1"], "subset-total"),
            (["--limit", "0"], "No episodes"),
            (["--subset-total", "0"], "No episodes"),
        ]
        with tempfile.TemporaryDirectory() as tmp:
            for command in ("eval", "stream"):
                for flags, message in cases:
                    with self.subTest(command=command, flags=flags):
                        args = [command, "--benchmark", "libero", "--mock", "--output-dir", tmp, *flags]
                        with patch("benchmarks.runners.cli.AsyncEvalRunner", side_effect=AssertionError("started runner")):
                            with self.assertRaisesRegex(SystemExit, message):
                                cli_main(args)

    def test_cli_list_and_cluster(self) -> None:
        self.assertEqual(cli_main(["list"]), 0)
        self.assertEqual(cli_main(["cluster", "--benchmark", "libero"]), 0)
        self.assertEqual(cli_main(["cluster", "--benchmark", "robodojo"]), 0)

    def test_scoring_aggregates_ttft_and_prefix_cache_metrics(self) -> None:
        records = [
            {
                "step": 0,
                "score": 1.0,
                "data_source": "libero_spatial",
                "num_turns": 2,
                "turns": [
                    {
                        "think_wall_s": 1.0,
                        "ttft_s": 0.4,
                        "prompt_tokens": 1000,
                        "cached_tokens": 0,
                        "completion_tokens": 100,
                    },
                    {
                        "think_wall_s": 0.6,
                        "ttft_s": 0.15,
                        "prompt_tokens": 1500,
                        "cached_tokens": 1200,
                        "completion_tokens": 80,
                    },
                    {
                        "think_wall_s": 0.0,
                        "ttft_s": None,
                        "prompt_tokens": 0,
                        "cached_tokens": 0,
                        "completion_tokens": 0,
                        "cancelled": True,
                    },
                ],
            }
        ]
        summary = summarize_records(records)
        rt = summary["realtime_metrics"]
        self.assertAlmostEqual(rt["ttft_s_p50"], 0.275, places=3)
        self.assertAlmostEqual(rt["ttft_s_p95"], 0.3875, places=3)
        self.assertEqual(rt["total_prompt_tokens"], 2500)
        self.assertEqual(rt["total_cached_tokens"], 1200)
        self.assertAlmostEqual(rt["prefix_cache_hit_rate"], 0.48, places=4)

        table = format_summary_table(summary)
        self.assertIn("TTFT:", table)
        self.assertIn("Prefix cache: 48.0%", table)

        # When the server omits cached_tokens (None), do not report a misleading 0.0% cache hit rate.
        unreported = [
            {
                "step": 0,
                "score": 0.0,
                "data_source": "libero_spatial",
                "num_turns": 1,
                "turns": [
                    {
                        "think_wall_s": 1.0,
                        "ttft_s": 0.3,
                        "prompt_tokens": 1000,
                        "cached_tokens": None,
                        "completion_tokens": 50,
                    }
                ],
            }
        ]
        unreported_summary = summarize_records(unreported)
        self.assertNotIn("prefix_cache_hit_rate", unreported_summary["realtime_metrics"])
        self.assertNotIn("Prefix cache:", format_summary_table(unreported_summary))

    async def test_openai_transport_records_ttft_and_cached_tokens(self) -> None:
        from aiohttp import web

        async def _handle_chat(request: web.Request) -> web.StreamResponse:
            body = await request.json()
            if not body.get("stream", False):
                return web.json_response(
                    {
                        "choices": [{"index": 0, "message": {"content": "ok"}, "finish_reason": "stop"}],
                        "usage": {
                            "prompt_tokens": 2000,
                            "completion_tokens": 20,
                            "prompt_cache_hit_tokens": 1600,
                        },
                    }
                )
            resp = web.StreamResponse(status=200, headers={"Content-Type": "text/event-stream"})
            await resp.prepare(request)
            chunks = [
                {"choices": [{"index": 0, "delta": {"reasoning_content": "plan"}, "finish_reason": None}]},
                {"choices": [{"index": 0, "delta": {"content": "hello"}, "finish_reason": "stop"}]},
                {
                    "choices": [],
                    "usage": {
                        "prompt_tokens": 4000,
                        "completion_tokens": 50,
                        "prompt_tokens_details": {"cached_tokens": 3000},
                        "completion_tokens_details": {"reasoning_tokens": 15},
                    },
                },
            ]
            for c in chunks:
                await resp.write(f"data: {json.dumps(c)}\n\n".encode("utf-8"))
            await resp.write(b"data: [DONE]\n\n")
            await resp.write_eof()
            return resp

        app = web.Application()
        app.router.add_post("/v1/chat/completions", _handle_chat)
        runner = web.AppRunner(app)
        await runner.setup()
        site = web.TCPSite(runner, "127.0.0.1", 0)
        await site.start()
        port = site._server.sockets[0].getsockname()[1]
        base_url = f"http://127.0.0.1:{port}/v1"

        t_stream = OpenAIChatTransport(base_url=base_url, model="m", stream=True)
        t_sync = OpenAIChatTransport(base_url=base_url, model="m", stream=False)
        try:
            res_s = await t_stream.generate([{"role": "user", "content": "hi"}], profile=get_profile("openai_chat"))
            self.assertEqual(res_s.text, "hello")
            self.assertEqual(res_s.reasoning_text, "plan")
            self.assertEqual(res_s.prompt_tokens, 4000)
            self.assertEqual(res_s.cached_tokens, 3000)
            self.assertIsNotNone(res_s.ttft_s)
            self.assertGreaterEqual(res_s.ttft_s, 0.0)
            self.assertLessEqual(res_s.ttft_s, res_s.wall_time_s + 1e-6)

            res_ns = await t_sync.generate([{"role": "user", "content": "hi"}], profile=get_profile("deepseek_chat"))
            self.assertEqual(res_ns.cached_tokens, 1600)
            self.assertIsNone(res_ns.ttft_s)
        finally:
            await t_stream.close()
            await t_sync.close()
            await runner.cleanup()


if __name__ == "__main__":
    unittest.main()
