from __future__ import annotations

import itertools
import json
import random
from collections import defaultdict, deque
from pathlib import Path
from typing import Any

from benchmarks.core.schema import EpisodeSpec


def parse_int_ranges(ranges: str) -> list[int]:
    numbers: list[int] = []
    for part in ranges.split(","):
        token = part.strip()
        if not token:
            continue
        if "-" in token:
            first_s, last_s = token.split("-", 1)
            first, last = int(first_s), int(last_s)
            if last < first:
                raise ValueError(f"invalid descending range {token!r}")
            numbers.extend(range(first, last + 1))
        else:
            numbers.append(int(token))
    return numbers


def expand_episode_config(
    config: dict[str, Any],
    *,
    benchmark: str | None = None,
) -> list[EpisodeSpec]:
    env_class = str(config["env_class"])
    data_source_key = str(config["data_source"])
    bench_name = benchmark or _infer_benchmark_name(env_class)

    products = config["env"] if isinstance(config["env"], list) else [config["env"]]
    episodes: list[EpisodeSpec] = []

    for product in products:
        keys = list(product.keys())
        values = [
            parse_int_ranges(v) if isinstance(v, str) else list(v)
            for v in product.values()
        ]
        for combination in itertools.product(*values):
            env_args = dict(zip(keys, combination))
            data_source = str(env_args[data_source_key])
            episodes.append(
                EpisodeSpec(
                    benchmark=bench_name,
                    data_source=data_source,
                    env_class=env_class,
                    env_args=env_args,
                    index=len(episodes),
                )
            )
    return episodes


def load_episodes(
    path: str | Path,
    *,
    benchmark: str | None = None,
    data_sources: list[str] | None = None,
    limit: int | None = None,
) -> list[EpisodeSpec]:
    cfg = json.loads(Path(path).read_text(encoding="utf-8"))
    episodes = expand_episode_config(cfg, benchmark=benchmark)
    if data_sources:
        allowed = set(data_sources)
        episodes = [ep for ep in episodes if ep.data_source in allowed]
    if limit is not None:
        if limit < 0:
            raise ValueError("limit must be non-negative")
        episodes = episodes[:limit]
    return episodes


def stratified_subset(
    episodes: list[EpisodeSpec],
    *,
    total: int | None = None,
    per_source: int | None = None,
    seed: int = 0,
) -> list[EpisodeSpec]:
    if (total is None) == (per_source is None):
        raise ValueError("specify exactly one of total or per_source")

    by_source: dict[str, list[EpisodeSpec]] = defaultdict(list)
    for ep in episodes:
        by_source[ep.data_source].append(ep)

    sources = sorted(by_source.keys())
    if not sources:
        return []

    rng = random.Random(seed)
    selected: list[EpisodeSpec] = []

    if per_source is not None:
        for src in sources:
            pool = list(by_source[src])
            rng.shuffle(pool)
            selected.extend(sorted(pool[:per_source], key=lambda e: e.index))
        return selected

    assert total is not None
    if total >= len(episodes):
        return list(episodes)

    quotas = dict.fromkeys(sources, 0)
    available = deque(sources)
    for _ in range(total):
        src = available.popleft()
        quotas[src] += 1
        if quotas[src] < len(by_source[src]):
            available.append(src)

    for src in sources:
        pool = list(by_source[src])
        rng.shuffle(pool)
        selected.extend(sorted(pool[: quotas[src]], key=lambda e: e.index))
    return selected


def _infer_benchmark_name(env_class: str) -> str:
    lower = env_class.lower()
    if "libero" in lower:
        return "libero"
    if "robodojo" in lower:
        return "robodojo"
    return env_class.rsplit(".", 1)[-1].lower()
