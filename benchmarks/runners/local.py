from __future__ import annotations

import asyncio
import json
import time
from collections.abc import Callable
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Any

from benchmarks.core.agent import JsonPoseAgent
from benchmarks.core.env import BenchmarkEnv
from benchmarks.core.scoring import (
    format_summary_table,
    summarize_records,
    to_compact_summary,
)
from benchmarks.core.schema import EnvEvent, EpisodeSpec, TrajectoryRecord, eval_record_from_dict


def _episode_key(env_args: dict[str, Any]) -> str:
    return json.dumps(env_args, sort_keys=True)


def _resume_records(
    traj_path: Path, eval_path: Path, step: int, model: str, clock_mode: str
) -> list[dict[str, Any]]:
    """Treat the trajectory log as authoritative, even between the two writes."""
    records = []
    truncate_at = None
    needs_newline = False
    with traj_path.open("rb") as source:
        for line in source:
            needs_newline = not line.endswith(b"\n")
            if not line.strip():
                continue
            try:
                record = json.loads(line.decode("utf-8"))
            except (json.JSONDecodeError, UnicodeDecodeError):
                if not needs_newline:
                    raise
                # Only an unterminated last line can be an interrupted write.
                truncate_at = source.tell() - len(line)
                break
            if not isinstance(record, dict) or type(record.get("step")) is not int or record["step"] != step:
                raise ValueError(f"Invalid trajectory or mismatched step in {traj_path}")
            tag = record.get("run_tag")
            if isinstance(tag, dict):
                if tag.get("model") and tag["model"] != model:
                    raise ValueError(
                        f"Cannot resume {traj_path}: model mismatch "
                        f"(saved {tag['model']!r}, requested {model!r}). Use a separate output directory."
                    )
                saved_clock = tag.get("clock_mode")
                if saved_clock and saved_clock != clock_mode:
                    raise ValueError(
                        f"Cannot resume {traj_path}: clock mode mismatch "
                        f"(saved {saved_clock!r}, requested {clock_mode!r}). Use a separate output directory."
                    )
            records.append(record)

    # Stage the complete export before changing either file. A crash between
    # repairing the tail and replacing the export is safe to retry on resume.
    with TemporaryDirectory(dir=eval_path.parent) as tmp:
        staged = Path(tmp) / eval_path.name
        with staged.open("w", encoding="utf-8") as output:
            for record in records:
                output.write(json.dumps(eval_record_from_dict(record), ensure_ascii=False) + "\n")
        if truncate_at is not None:
            with traj_path.open("r+b") as f:
                f.truncate(truncate_at)
        elif needs_newline:
            with traj_path.open("ab") as f:
                f.write(b"\n")
        staged.replace(eval_path)
    return records


class AsyncEvalRunner:
    def __init__(
        self,
        *,
        env_factory: Callable[[], BenchmarkEnv],
        agent: JsonPoseAgent,
        output_dir: str | Path,
        concurrency: int = 1,
        step: int = 0,
        split: str = "eval",
        resume: bool = False,
        events_by_episode: dict[int, list[EnvEvent]] | None = None,
        default_events: list[EnvEvent] | None = None,
        progress_callback: Callable[[int, int, TrajectoryRecord], None] | None = None,
    ) -> None:
        if concurrency < 1:
            raise ValueError("concurrency must be >= 1")
        self.env_factory = env_factory
        self.agent = agent
        self.output_dir = Path(output_dir)
        self.concurrency = concurrency
        self.step = step
        self.split = split
        self.resume = resume
        self.events_by_episode = events_by_episode or {}
        self.default_events = list(default_events or [])
        self.progress_callback = progress_callback

    async def run(self, episodes: list[EpisodeSpec]) -> dict[str, Any]:
        self.output_dir.mkdir(parents=True, exist_ok=True)
        traj_path = self.output_dir / "trajectories.jsonl"
        eval_path = self.output_dir / f"eval_{self.step}.jsonl"
        eval_summary_path = self.output_dir / f"eval_{self.step}_summary.json"
        rich_summary_path = self.output_dir / "summary.json"
        progress_path = self.output_dir / "progress.log"

        completed_records: list[dict[str, Any]] = []
        completed_keys: set[str] = set()

        if self.resume and not traj_path.exists() and eval_path.exists() and eval_path.stat().st_size:
            raise ValueError(f"Cannot resume {eval_path} without its trajectory log")
        if self.resume and traj_path.exists():
            completed_records = _resume_records(
                traj_path,
                eval_path,
                self.step,
                self.agent.transport.model_name,
                self.agent.config.clock_mode.value,
            )
            for rec in completed_records:
                if isinstance(rec.get("env_args"), dict):
                    completed_keys.add(_episode_key(rec["env_args"]))
        else:
            for p in (traj_path, eval_path, eval_summary_path, rich_summary_path, progress_path):
                if p.exists():
                    p.unlink()

        remaining = [ep for ep in episodes if _episode_key(ep.env_args) not in completed_keys]
        total = len(episodes)

        slot_count = min(self.concurrency, max(1, len(remaining)))
        env_pool: asyncio.Queue[BenchmarkEnv] = asyncio.Queue()
        created_envs: list[BenchmarkEnv] = []
        for _ in range(slot_count):
            env = self.env_factory()
            created_envs.append(env)
            env_pool.put_nowait(env)

        write_lock = asyncio.Lock()
        t_start = time.monotonic()

        async def _run_one(ep: EpisodeSpec) -> None:
            env = await env_pool.get()
            try:
                events = self.events_by_episode.get(ep.index, self.default_events)
                record = await self.agent.run_episode(
                    env,
                    ep,
                    step=self.step,
                    split=self.split,
                    scheduled_events=list(events) if events else None,
                )
            finally:
                env_pool.put_nowait(env)

            rec_dict = record.to_dict()
            eval_dict = eval_record_from_dict(rec_dict)

            async with write_lock:
                with traj_path.open("a", encoding="utf-8") as tf:
                    tf.write(json.dumps(rec_dict, ensure_ascii=False) + "\n")
                with eval_path.open("a", encoding="utf-8") as ef:
                    ef.write(json.dumps(eval_dict, ensure_ascii=False) + "\n")

                completed_records.append(rec_dict)
                done_n = len(completed_records)
                succ_n = sum(1 for r in completed_records if r.get("score", 0.0) > 0.0)
                elapsed = time.monotonic() - t_start
                line = (
                    f"[{time.strftime('%H:%M:%S')}] {done_n}/{total} "
                    f"({100.0 * succ_n / done_n:.2f}% = {succ_n}/{done_n}) "
                    f"last={ep.data_source}#{ep.index} score={record.score:.1f} "
                    f"turns={record.num_turns} reason={record.end_reason.value} "
                    f"elapsed={elapsed:.1f}s"
                )
                with progress_path.open("a", encoding="utf-8") as lf:
                    lf.write(line + "\n")
                if self.progress_callback is not None:
                    self.progress_callback(done_n, total, record)

        tasks = []
        try:
            for ep in remaining:
                tasks.append(asyncio.create_task(_run_one(ep)))
            if tasks:
                await asyncio.gather(*tasks)
        except BaseException:
            # A failed gather leaves siblings running. Drain them before closing
            # their environments or allowing a resume to reuse these files.
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
            raise
        finally:
            for env in created_envs:
                shutdown = getattr(env, "shutdown", None)
                if callable(shutdown):
                    await shutdown()
                else:
                    await env.close()

        summary = summarize_records(completed_records, step=self.step)
        compact_summary = to_compact_summary(summary)

        rich_summary_path.write_text(
            json.dumps(summary, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
        )
        eval_summary_path.write_text(
            json.dumps(compact_summary, indent=1, ensure_ascii=False) + "\n", encoding="utf-8"
        )
        return summary


def format_run_banner(summary: dict[str, Any], output_dir: Path) -> str:
    return f"{format_summary_table(summary)}\nArtifacts written to: {output_dir}"
