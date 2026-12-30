from __future__ import annotations

import json
import math
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

WILSON_Z_95 = 1.959963984540054


def wilson_ci(successes: float, total: int, *, z: float = WILSON_Z_95) -> dict[str, float]:
    if total <= 0:
        return {"mean": 0.0, "low": 0.0, "high": 0.0, "half_width": 0.0}
    p = max(0.0, min(1.0, float(successes) / float(total)))
    z2 = z * z
    denom = 1.0 + z2 / total
    center = (p + z2 / (2.0 * total)) / denom
    margin = (z * math.sqrt((p * (1.0 - p) + z2 / (4.0 * total)) / total)) / denom
    low = max(0.0, center - margin)
    high = min(1.0, center + margin)
    return {
        "mean": p,
        "low": low,
        "high": high,
        "half_width": (high - low) / 2.0,
    }


def percentile(values: list[float], q: float) -> float:
    if not values:
        return 0.0
    xs = sorted(values)
    if len(xs) == 1:
        return float(xs[0])
    pos = (q / 100.0) * (len(xs) - 1)
    lo = int(math.floor(pos))
    hi = min(len(xs) - 1, lo + 1)
    frac = pos - lo
    return float(xs[lo] * (1.0 - frac) + xs[hi] * frac)


def load_jsonl_records(path: str | Path) -> list[dict[str, Any]]:
    records: list[dict[str, Any]] = []
    with Path(path).open("r", encoding="utf-8") as f:
        for line in f:
            stripped = line.strip()
            if stripped:
                records.append(json.loads(stripped))
    return records


def summarize_records(
    records: list[dict[str, Any]],
    *,
    step: int = 0,
    run_tag: dict[str, Any] | None = None,
) -> dict[str, Any]:
    if not records:
        return {
            "step": step,
            "episodes": 0,
            "score": 0.0,
            "wilson_95_ci": wilson_ci(0, 0),
            "by_data_source": {},
            "end_reasons": {},
            "turns": {"mean": 0.0, "median": 0.0, "max": 0},
            "run_tag": run_tag,
        }

    by_source_scores: dict[str, list[float]] = defaultdict(list)
    by_source_turns: dict[str, list[int]] = defaultdict(list)
    end_reasons: Counter[str] = Counter()
    all_scores: list[float] = []
    all_turns: list[int] = []
    think_latencies: list[float] = []
    ttft_latencies: list[float] = []
    event_latencies: list[float] = []
    completion_tokens: list[int] = []
    reasoning_tokens: list[int] = []
    effort_counts: Counter[str] = Counter()
    total_prompt_tokens = 0
    total_cached_tokens = 0
    cache_reported_turns = 0

    detected_tag = run_tag
    expected_model = (run_tag or {}).get("model")
    for index, rec in enumerate(records, start=1):
        # Legacy exports may lack a step. Never relabel an explicit one.
        recorded_step = rec.get("step", step)
        if type(recorded_step) is not int or recorded_step != step:
            raise ValueError(
                f"step mismatch at record {index}: found {recorded_step!r}, expected {step}. "
                "Use a single evaluation step per file and match it with --step."
            )
        score = float(rec.get("score", 0.0))
        source = str(rec.get("data_source", "default"))
        turns = int(rec.get("num_turns", 0))
        all_scores.append(score)
        all_turns.append(turns)
        by_source_scores[source].append(score)
        by_source_turns[source].append(turns)

        reason = _extract_end_reason(rec)
        end_reasons[reason] += 1

        tag = rec.get("run_tag")
        if isinstance(tag, dict):
            if detected_tag is None:
                detected_tag = tag
            # Compact exports and older trajectories may not identify the model.
            model = tag.get("model")
            if model:
                if expected_model and model != expected_model:
                    raise ValueError(
                        f"model mismatch at record {index}: found {model!r}, expected {expected_model!r}. "
                        "Score each model separately."
                    )
                expected_model = model

        for turn in rec.get("turns") or []:
            if not isinstance(turn, dict):
                continue
            if "think_wall_s" in turn:
                think_latencies.append(float(turn["think_wall_s"]))
            if not turn.get("cancelled") and turn.get("ttft_s") is not None:
                ttft_latencies.append(float(turn["ttft_s"]))
            if "completion_tokens" in turn:
                completion_tokens.append(int(turn["completion_tokens"]))
            if not turn.get("cancelled") and "reasoning_tokens" in turn:
                reasoning_tokens.append(int(turn["reasoning_tokens"]))
            if not turn.get("cancelled") and turn.get("effort"):
                effort_counts[str(turn["effort"])] += 1
            # Include only turns where the server reported cached_tokens so
            # unreported turns do not dilute prefix_cache_hit_rate toward 0.
            p_tok = int(turn.get("prompt_tokens") or 0)
            c_tok = turn.get("cached_tokens")
            if p_tok > 0 and c_tok is not None:
                cache_reported_turns += 1
                total_prompt_tokens += p_tok
                total_cached_tokens += min(p_tok, max(0, int(c_tok)))

        metrics = rec.get("metrics") or (rec.get("extra_fields") or {}).get("metrics") or {}
        if isinstance(metrics, dict):
            for lat in metrics.get("event_reaction_latencies_s") or []:
                event_latencies.append(float(lat))

    total = len(all_scores)
    total_score = sum(all_scores)
    mean_score = total_score / total

    by_data_source: dict[str, Any] = {}
    for source in sorted(by_source_scores):
        s_scores = by_source_scores[source]
        s_turns = by_source_turns[source]
        s_sum = sum(s_scores)
        s_len = len(s_scores)
        by_data_source[source] = {
            "episodes": s_len,
            "successes": int(round(s_sum)),
            "score": s_sum / s_len,
            "wilson_95_ci": wilson_ci(s_sum, s_len),
            "turns": {
                "mean": sum(s_turns) / s_len if s_turns else 0.0,
                "median": percentile([float(t) for t in s_turns], 50.0),
                "max": max(s_turns) if s_turns else 0,
            },
        }

    summary: dict[str, Any] = {
        "step": step,
        "episodes": total,
        "successes": int(round(total_score)),
        "score": mean_score,
        "wilson_95_ci": wilson_ci(total_score, total),
        "by_data_source": by_data_source,
        "end_reasons": dict(sorted(end_reasons.items())),
        "turns": {
            "mean": sum(all_turns) / total,
            "median": percentile([float(t) for t in all_turns], 50.0),
            "max": max(all_turns),
        },
    }
    if think_latencies or ttft_latencies or event_latencies or completion_tokens or total_prompt_tokens:
        rt_metrics: dict[str, Any] = {
            "think_wall_s_p50": percentile(think_latencies, 50.0),
            "think_wall_s_p95": percentile(think_latencies, 95.0),
            "mean_completion_tokens_per_turn": (
                sum(completion_tokens) / len(completion_tokens) if completion_tokens else 0.0
            ),
            "event_reaction_s_p50": percentile(event_latencies, 50.0),
            "event_reaction_s_p95": percentile(event_latencies, 95.0),
            "events_measured": len(event_latencies),
        }
        if ttft_latencies:
            rt_metrics["ttft_s_p50"] = percentile(ttft_latencies, 50.0)
            rt_metrics["ttft_s_p95"] = percentile(ttft_latencies, 95.0)
            rt_metrics["ttft_measured"] = len(ttft_latencies)
        if cache_reported_turns > 0 and total_prompt_tokens > 0:
            rt_metrics["total_prompt_tokens"] = total_prompt_tokens
            rt_metrics["total_cached_tokens"] = total_cached_tokens
            rt_metrics["prefix_cache_hit_rate"] = total_cached_tokens / total_prompt_tokens
        if any(r > 0 for r in reasoning_tokens) or (effort_counts and reasoning_tokens):
            total_reasoning = sum(reasoning_tokens)
            rt_metrics["mean_reasoning_tokens_per_turn"] = total_reasoning / len(reasoning_tokens)
            total_comp = sum(completion_tokens)
            if total_comp > 0 and total_reasoning <= total_comp:
                rt_metrics["reasoning_token_share"] = total_reasoning / total_comp
        if effort_counts:
            rt_metrics["effort_counts"] = dict(effort_counts)
        summary["realtime_metrics"] = rt_metrics
    if detected_tag is not None:
        summary["run_tag"] = detected_tag
    return summary


def to_compact_summary(summary: dict[str, Any]) -> dict[str, Any]:
    return {
        "step": int(summary["step"]),
        "episodes": int(summary["episodes"]),
        "score": float(summary["score"]),
        "by_data_source": {
            source: {
                "episodes": int(entry["episodes"]),
                "score": float(entry["score"]),
            }
            for source, entry in sorted(summary["by_data_source"].items())
        },
    }


def format_summary_table(summary: dict[str, Any]) -> str:
    def interval(entry: dict[str, Any]) -> str:
        ci = entry.get("wilson_95_ci")
        if not ci or not entry["episodes"]:
            return ""
        return f" (95% Wilson CI [{ci['low']:.2%}, {ci['high']:.2%}])"

    lines = [
        f"Overall: {summary['score'] * 100:.2f}%{interval(summary)} "
        f"({summary.get('successes', 0)}/{summary['episodes']})  "
        f"[turns mean={summary['turns']['mean']:.1f}, median={summary['turns']['median']:.1f}, max={summary['turns']['max']}]"
    ]
    for source, entry in summary.get("by_data_source", {}).items():
        lines.append(
            f"  - {source:<16} {entry['score'] * 100:6.2f}%{interval(entry)} "
            f"({entry.get('successes', 0)}/{entry['episodes']})"
        )
    if summary.get("end_reasons"):
        reasons_str = ", ".join(f"{k}={v}" for k, v in summary["end_reasons"].items())
        lines.append(f"End reasons: {reasons_str}")
    rt = summary.get("realtime_metrics")
    if rt:
        lines.append(
            f"Latency: think p50={rt['think_wall_s_p50']:.2f}s, p95={rt['think_wall_s_p95']:.2f}s, "
            f"mean_tok/turn={rt['mean_completion_tokens_per_turn']:.1f}"
        )
        if rt.get("ttft_measured"):
            lines.append(
                f"TTFT: p50={rt['ttft_s_p50']:.2f}s, p95={rt['ttft_s_p95']:.2f}s"
            )
        if rt.get("total_prompt_tokens"):
            lines.append(
                f"Prefix cache: {rt['prefix_cache_hit_rate'] * 100:.1f}% "
                f"({rt['total_cached_tokens']}/{rt['total_prompt_tokens']} prompt tokens)"
            )
        if "mean_reasoning_tokens_per_turn" in rt:
            share_str = (
                f" ({rt['reasoning_token_share'] * 100:.1f}% of completion)"
                if "reasoning_token_share" in rt
                else ""
            )
            lines.append(
                f"Reasoning: mean_tok/turn={rt['mean_reasoning_tokens_per_turn']:.1f}{share_str}"
            )
        if rt.get("effort_counts"):
            eff_str = ", ".join(f"{k}={v}" for k, v in rt["effort_counts"].items())
            lines.append(f"Effort tiers: {eff_str}")
        if rt.get("events_measured"):
            lines.append(
                f"Events ({rt['events_measured']}): reaction p50={rt['event_reaction_s_p50']:.2f}s, "
                f"p95={rt['event_reaction_s_p95']:.2f}s"
            )
    return "\n".join(lines)


def _extract_end_reason(rec: dict[str, Any]) -> str:
    if "end_reason" in rec and rec["end_reason"]:
        return str(rec["end_reason"])
    extra = rec.get("extra_fields") or {}
    if isinstance(extra, dict):
        if extra.get("end_reason"):
            return str(extra["end_reason"])
        if extra.get("env_end_reason"):
            return str(extra["env_end_reason"])
        episode = extra.get("episode")
        if isinstance(episode, dict) and "done" in episode:
            if episode.get("done"):
                return "env_success" if episode.get("success") else "env_fail"
            return "budget_or_parse"
    return "unknown"
