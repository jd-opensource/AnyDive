from __future__ import annotations

from dataclasses import asdict, dataclass, field
from enum import Enum
from typing import Any
from uuid import uuid4


class ClockMode(str, Enum):
    PAUSED = "paused"
    VIRTUAL = "virtual"
    WALLCLOCK = "wallclock"


class EndReason(str, Enum):
    ENV = "env"
    PARSE = "parse"
    INVALID_ACTION = "invalid_action"
    BUDGET = "budget"
    STEP_LIMIT = "step_limit"
    TIME_LIMIT = "time_limit"
    UNSTABLE = "unstable"
    CANCELLED = "cancelled"
    ERROR = "error"


@dataclass(frozen=True)
class EnvSpec:
    name: str
    version: str
    domain: str
    env_class: str
    cameras: tuple[str, ...]
    action_schema: dict[str, tuple[str, ...]]
    environment_prompt: str
    control_hz: float
    stateful: bool
    supported_clocks: tuple[ClockMode, ...] = (ClockMode.PAUSED, ClockMode.VIRTUAL)
    image_size: tuple[int, int] | None = None
    data_source_key: str = "suite"

    def to_dict(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "version": self.version,
            "domain": self.domain,
            "env_class": self.env_class,
            "cameras": list(self.cameras),
            "action_schema": {k: list(v) for k, v in self.action_schema.items()},
            "control_hz": self.control_hz,
            "stateful": self.stateful,
            "supported_clocks": [c.value for c in self.supported_clocks],
            "image_size": list(self.image_size) if self.image_size else None,
            "data_source_key": self.data_source_key,
        }


@dataclass(frozen=True)
class EpisodeSpec:
    benchmark: str
    data_source: str
    env_class: str
    env_args: dict[str, Any]
    index: int = 0
    uid: str = field(default_factory=lambda: uuid4().hex)

    def to_dict(self) -> dict[str, Any]:
        return {
            "benchmark": self.benchmark,
            "data_source": self.data_source,
            "env_class": self.env_class,
            "env_args": dict(self.env_args),
            "index": self.index,
            "uid": self.uid,
        }


@dataclass
class CameraFrame:
    name: str
    image: Any = None
    png_base64: str | None = None
    width: int | None = None
    height: int | None = None


@dataclass
class Observation:
    t_sim: float
    t_wall: float
    state: dict[str, dict[str, float]] | None
    frames: list[CameraFrame] | None
    instruction: str
    done: bool = False
    executed_steps: int = 0
    actions: list[Any] = field(default_factory=list)
    rewards: list[float] = field(default_factory=list)
    outcome: str | None = None
    env_end_reason: str | None = None
    extra: dict[str, Any] = field(default_factory=dict)

    @property
    def is_success(self) -> bool:
        return bool(self.done) and sum(float(r) for r in self.rewards) > 0.0

    @property
    def images(self) -> list[Any] | None:
        if self.frames is None:
            return None
        return [f.image for f in self.frames]


@dataclass(frozen=True)
class EnvEvent:
    t_sim: float
    kind: str
    payload: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {"t_sim": self.t_sim, "kind": self.kind, "payload": dict(self.payload)}


@dataclass(frozen=True)
class ActionStatus:
    action_id: str
    status: str
    t_sim: float
    executed_steps: int = 0
    outcome: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class EpisodeEnd:
    t_sim: float
    t_wall: float
    reason: EndReason
    score: float
    success: bool
    env_end_reason: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "t_sim": self.t_sim,
            "t_wall": self.t_wall,
            "reason": self.reason.value,
            "score": self.score,
            "success": self.success,
            "env_end_reason": self.env_end_reason,
        }


@dataclass(frozen=True)
class RunTag:
    benchmark: str
    benchmark_version: str
    split: str
    clock_mode: ClockMode
    context_policy: str
    harness_level: str
    model: str
    profile: str
    effort: str = "default"
    sampling: dict[str, Any] = field(default_factory=dict)
    reps: int = 1

    def to_dict(self) -> dict[str, Any]:
        return {
            "benchmark": self.benchmark,
            "benchmark_version": self.benchmark_version,
            "split": self.split,
            "clock_mode": self.clock_mode.value,
            "context_policy": self.context_policy,
            "harness_level": self.harness_level,
            "model": self.model,
            "profile": self.profile,
            "effort": self.effort,
            "sampling": dict(self.sampling),
            "reps": self.reps,
        }


@dataclass
class TurnTrace:
    turn_idx: int
    t_sim_start: float
    t_sim_after_think: float
    t_sim_end: float
    think_wall_s: float
    think_virtual_s: float
    env_wall_s: float
    prompt_tokens: int = 0
    completion_tokens: int = 0
    reasoning_tokens: int = 0
    action: dict[str, Any] | None = None
    outcome: str | None = None
    executed_steps: int = 0
    reward: float = 0.0
    clock_advance_steps: int = 0
    response_text: str = ""
    reasoning_text: str = ""
    events_received: list[dict[str, Any]] = field(default_factory=list)
    cancelled: bool = False
    error: str | None = None
    cached_tokens: int | None = None
    ttft_s: float | None = None
    effort: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class TrajectoryRecord:
    step: int
    uid: str
    benchmark: str
    data_source: str
    env_args: dict[str, Any]
    instruction: str
    score: float
    success: bool
    done: bool
    num_turns: int
    num_chunks: int
    executed_steps: int
    end_reason: EndReason
    env_end_reason: str | None = None
    run_tag: RunTag | None = None
    actions: list[Any] = field(default_factory=list)
    chunk_rewards: list[float] = field(default_factory=list)
    turns: list[TurnTrace] = field(default_factory=list)
    events: list[dict[str, Any]] = field(default_factory=list)
    messages: list[dict[str, Any]] = field(default_factory=list)
    rendered: dict[str, Any] | None = None
    metrics: dict[str, Any] = field(default_factory=dict)
    wall_time_s: float = 0.0
    sim_time_s: float = 0.0

    def to_dict(self) -> dict[str, Any]:
        return {
            "step": self.step,
            "uid": self.uid,
            "benchmark": self.benchmark,
            "data_source": self.data_source,
            "env_args": dict(self.env_args),
            "instruction": self.instruction,
            "score": float(self.score),
            "success": bool(self.success),
            "done": bool(self.done),
            "num_turns": int(self.num_turns),
            "num_chunks": int(self.num_chunks),
            "executed_steps": int(self.executed_steps),
            "end_reason": self.end_reason.value,
            "env_end_reason": self.env_end_reason,
            "run_tag": self.run_tag.to_dict() if self.run_tag else None,
            "actions": self.actions,
            "chunk_rewards": self.chunk_rewards,
            "turns": [t.to_dict() for t in self.turns],
            "events": self.events,
            "messages": self.messages,
            "rendered": self.rendered,
            "metrics": dict(self.metrics),
            "wall_time_s": round(self.wall_time_s, 4),
            "sim_time_s": round(self.sim_time_s, 4),
        }

    def to_eval_record(self) -> dict[str, Any]:
        return eval_record_from_dict(self.to_dict())


def eval_record_from_dict(record: dict[str, Any]) -> dict[str, Any]:
    """Use the same eval format for live and recovered trajectory records."""
    return {
        "step": record["step"],
        "uid": record["uid"],
        "data_source": record["data_source"],
        "score": float(record["score"]),
        "num_turns": int(record["num_turns"]),
        "extra_fields": {
            "end_reason": record["end_reason"],
            "env_end_reason": record.get("env_end_reason"),
            "episode": {
                "env": dict(record["env_args"]),
                "uid": record["uid"],
                "actions": record["actions"],
                "executed_steps": int(record["executed_steps"]),
                "num_chunks": int(record["num_chunks"]),
                "chunk_rewards": record["chunk_rewards"],
                "done": bool(record["done"]),
                "success": bool(record["success"]),
            },
            "metrics": dict(record["metrics"]),
        },
    }
