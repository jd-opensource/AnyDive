from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from benchmarks.core.agent import AgentConfig, JsonPoseAgent
from benchmarks.core.model import MockPolicyTransport
from benchmarks.core.schema import ClockMode, EpisodeSpec
from benchmarks.core.scoring import (
    format_summary_table,
    load_jsonl_records,
    summarize_records,
    to_compact_summary,
    wilson_ci,
)
from benchmarks.envs.libero.env import LiberoBenchmarkEnv
from benchmarks.runners.cli import main as cli_main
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
            traj.write_bytes(b'{"step": 1}\n')
            with self.assertRaisesRegex(ValueError, "mismatched step"):
                await runner.run([])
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

    def test_cli_list_and_cluster(self) -> None:
        self.assertEqual(cli_main(["list"]), 0)
        self.assertEqual(cli_main(["cluster", "--benchmark", "libero"]), 0)
        self.assertEqual(cli_main(["cluster", "--benchmark", "robodojo"]), 0)


if __name__ == "__main__":
    unittest.main()
