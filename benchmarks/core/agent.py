from __future__ import annotations

import time
from dataclasses import dataclass
from typing import Any

from benchmarks.core.env import BenchmarkEnv, EpisodeLostError
from benchmarks.core.model import (
    ContextPolicy,
    FullHistoryPolicy,
    ModelProfile,
    ModelTransport,
    get_profile,
)
from benchmarks.core.protocol import (
    InvalidActionError,
    JsonBlockProtocol,
    NoActionBlockError,
)
from benchmarks.core.schema import (
    ClockMode,
    EndReason,
    EnvEvent,
    EpisodeSpec,
    Observation,
    RunTag,
    TrajectoryRecord,
    TurnTrace,
)


@dataclass(frozen=True)
class AgentConfig:
    clock_mode: ClockMode = ClockMode.PAUSED
    max_turns: int = 80
    max_response_tokens: int = 256000
    max_sim_time_s: float | None = None
    virtual_latency_mode: str = "wall"
    ref_tokens_per_s: float = 120.0
    max_episode_retries: int = 2
    harness_level: str = "none"
    effort: str = "default"
    sampling: dict[str, Any] | None = None
    record_messages: bool = False


class JsonPoseAgent:
    def __init__(
        self,
        transport: ModelTransport,
        *,
        profile: ModelProfile | str = "qwen3_vl",
        context_policy: ContextPolicy | None = None,
        config: AgentConfig | None = None,
    ) -> None:
        self.transport = transport
        self.profile = get_profile(profile) if isinstance(profile, str) else profile
        self.context_policy = context_policy or FullHistoryPolicy()
        self.config = config or AgentConfig()

    async def run_episode(
        self,
        env: BenchmarkEnv,
        episode: EpisodeSpec,
        *,
        step: int = 0,
        split: str = "eval",
        scheduled_events: list[EnvEvent] | None = None,
    ) -> TrajectoryRecord:
        last_exc: Exception | None = None
        for attempt in range(self.config.max_episode_retries + 1):
            try:
                return await self._run_once(
                    env,
                    episode,
                    step=step,
                    split=split,
                    scheduled_events=scheduled_events,
                )
            except EpisodeLostError as exc:
                last_exc = exc
                await env.close()
                if attempt >= self.config.max_episode_retries:
                    break

        return TrajectoryRecord(
            step=step,
            uid=episode.uid,
            benchmark=env.spec.name,
            data_source=episode.data_source,
            env_args=dict(episode.env_args),
            instruction="",
            score=0.0,
            success=False,
            done=False,
            num_turns=0,
            num_chunks=0,
            executed_steps=0,
            end_reason=EndReason.UNSTABLE,
            env_end_reason="episode_lost",
            run_tag=self._run_tag(env, split),
            metrics={"error": str(last_exc)},
        )

    async def _run_once(
        self,
        env: BenchmarkEnv,
        episode: EpisodeSpec,
        *,
        step: int,
        split: str,
        scheduled_events: list[EnvEvent] | None,
    ) -> TrajectoryRecord:
        wall_start = time.monotonic()
        pending_events = sorted(list(scheduled_events or []), key=lambda e: e.t_sim)
        dispatched_events: list[dict[str, Any]] = []
        event_reaction_latencies: list[float] = []
        unanswered_event_t: float | None = None

        actions_executed: list[Any] = []
        chunk_rewards: list[float] = []
        turns: list[TurnTrace] = []
        messages: list[dict[str, Any]] = []

        total_prompt_tokens = 0
        total_cached_tokens: int | None = None
        total_completion_tokens = 0
        total_reasoning_tokens = 0

        end_reason = EndReason.ENV
        env_end_reason: str | None = None
        done = False
        success = False
        instruction = ""

        try:
            obs = await env.open(episode, clock_mode=self.config.clock_mode)
            instruction = obs.instruction

            system_prompt = JsonBlockProtocol.system_prompt(
                env.spec.environment_prompt,
                obs.instruction,
            )
            messages.append({"role": "system", "content": system_prompt})

            turn_events = await self._dispatch_due_events(env, obs.t_sim, pending_events, dispatched_events)
            if turn_events:
                unanswered_event_t = turn_events[0].t_sim
            messages.append(self._build_user_message(env, obs, turn_events))

            for turn_idx in range(self.config.max_turns):
                t_sim_start = obs.t_sim

                if (
                    self.config.max_sim_time_s is not None
                    and obs.t_sim >= self.config.max_sim_time_s
                ):
                    end_reason = EndReason.TIME_LIMIT
                    break

                if total_completion_tokens >= self.config.max_response_tokens:
                    end_reason = EndReason.BUDGET
                    break

                turn_effort = self.config.effort if self.config.effort != "default" else None
                prepared = self.context_policy.prepare(messages, profile=self.profile)
                model_result = await self.transport.generate(
                    prepared,
                    profile=self.profile,
                    sampling=self.config.sampling,
                    effort=self.config.effort,
                )

                total_prompt_tokens += model_result.prompt_tokens
                if model_result.cached_tokens is not None:
                    total_cached_tokens = (total_cached_tokens or 0) + model_result.cached_tokens
                total_completion_tokens += model_result.completion_tokens
                total_reasoning_tokens += model_result.reasoning_tokens

                assistant_msg: dict[str, Any] = {
                    "role": "assistant",
                    "content": model_result.text,
                }
                if model_result.reasoning_text:
                    assistant_msg["reasoning_content"] = model_result.reasoning_text
                messages.append(assistant_msg)

                if total_completion_tokens > self.config.max_response_tokens:
                    turns.append(
                        TurnTrace(
                            turn_idx=turn_idx,
                            t_sim_start=t_sim_start,
                            t_sim_after_think=t_sim_start,
                            t_sim_end=t_sim_start,
                            think_wall_s=model_result.wall_time_s,
                            think_virtual_s=0.0,
                            env_wall_s=0.0,
                            prompt_tokens=model_result.prompt_tokens,
                            cached_tokens=model_result.cached_tokens,
                            completion_tokens=model_result.completion_tokens,
                            reasoning_tokens=model_result.reasoning_tokens,
                            ttft_s=model_result.ttft_s,
                            response_text=model_result.text,
                            reasoning_text=model_result.reasoning_text,
                            error="response_token_budget_exceeded",
                            effort=turn_effort,
                        )
                    )
                    end_reason = EndReason.BUDGET
                    break

                think_virtual_s = 0.0
                clock_steps = 0
                if self.config.clock_mode == ClockMode.VIRTUAL:
                    think_virtual_s = self._compute_virtual_delta(model_result)
                    if think_virtual_s > 0.0:
                        adv_obs = await env.advance_clock(think_virtual_s)
                        if adv_obs is not None:
                            clock_steps = adv_obs.executed_steps
                            actions_executed.extend(adv_obs.actions)
                            obs = adv_obs
                            if obs.done:
                                done = True
                                success = obs.is_success
                                env_end_reason = obs.env_end_reason
                                end_reason = (
                                    EndReason.UNSTABLE
                                    if env_end_reason == "unstable"
                                    else EndReason.ENV
                                )
                                turns.append(
                                    TurnTrace(
                                        turn_idx=turn_idx,
                                        t_sim_start=t_sim_start,
                                        t_sim_after_think=obs.t_sim,
                                        t_sim_end=obs.t_sim,
                                        think_wall_s=model_result.wall_time_s,
                                        think_virtual_s=think_virtual_s,
                                        env_wall_s=0.0,
                                        prompt_tokens=model_result.prompt_tokens,
                                        cached_tokens=model_result.cached_tokens,
                                        completion_tokens=model_result.completion_tokens,
                                        reasoning_tokens=model_result.reasoning_tokens,
                                        ttft_s=model_result.ttft_s,
                                        outcome=obs.outcome,
                                        executed_steps=0,
                                        clock_advance_steps=clock_steps,
                                        response_text=model_result.text,
                                        reasoning_text=model_result.reasoning_text,
                                        effort=turn_effort,
                                    )
                                )
                                break

                t_sim_after_think = obs.t_sim

                parse_source = (
                    model_result.text
                    if model_result.text.strip()
                    else model_result.reasoning_text
                )
                try:
                    action = JsonBlockProtocol.extract_action(
                        parse_source,
                        env.spec.action_schema,
                        think_end=self.profile.think_end,
                    )
                except NoActionBlockError as exc:
                    end_reason = EndReason.PARSE
                    turns.append(
                        TurnTrace(
                            turn_idx=turn_idx,
                            t_sim_start=t_sim_start,
                            t_sim_after_think=t_sim_after_think,
                            t_sim_end=t_sim_after_think,
                            think_wall_s=model_result.wall_time_s,
                            think_virtual_s=think_virtual_s,
                            env_wall_s=0.0,
                            prompt_tokens=model_result.prompt_tokens,
                            cached_tokens=model_result.cached_tokens,
                            completion_tokens=model_result.completion_tokens,
                            reasoning_tokens=model_result.reasoning_tokens,
                            ttft_s=model_result.ttft_s,
                            response_text=model_result.text,
                            reasoning_text=model_result.reasoning_text,
                            error=str(exc),
                            effort=turn_effort,
                        )
                    )
                    break
                except InvalidActionError as exc:
                    end_reason = EndReason.INVALID_ACTION
                    turns.append(
                        TurnTrace(
                            turn_idx=turn_idx,
                            t_sim_start=t_sim_start,
                            t_sim_after_think=t_sim_after_think,
                            t_sim_end=t_sim_after_think,
                            think_wall_s=model_result.wall_time_s,
                            think_virtual_s=think_virtual_s,
                            env_wall_s=0.0,
                            prompt_tokens=model_result.prompt_tokens,
                            cached_tokens=model_result.cached_tokens,
                            completion_tokens=model_result.completion_tokens,
                            reasoning_tokens=model_result.reasoning_tokens,
                            ttft_s=model_result.ttft_s,
                            response_text=model_result.text,
                            reasoning_text=model_result.reasoning_text,
                            error=str(exc),
                            effort=turn_effort,
                        )
                    )
                    break

                if unanswered_event_t is not None:
                    event_reaction_latencies.append(max(0.0, t_sim_after_think - unanswered_event_t))
                    unanswered_event_t = None

                env_t0 = time.monotonic()
                obs = await env.step(action)
                env_wall_s = time.monotonic() - env_t0

                actions_executed.extend(obs.actions)
                step_reward = float(sum(float(r) for r in obs.rewards))
                chunk_rewards.append(step_reward)

                next_events = await self._dispatch_due_events(env, obs.t_sim, pending_events, dispatched_events)
                if next_events:
                    unanswered_event_t = next_events[0].t_sim

                turns.append(
                    TurnTrace(
                        turn_idx=turn_idx,
                        t_sim_start=t_sim_start,
                        t_sim_after_think=t_sim_after_think,
                        t_sim_end=obs.t_sim,
                        think_wall_s=model_result.wall_time_s,
                        think_virtual_s=think_virtual_s,
                        env_wall_s=env_wall_s,
                        prompt_tokens=model_result.prompt_tokens,
                        cached_tokens=model_result.cached_tokens,
                        completion_tokens=model_result.completion_tokens,
                        reasoning_tokens=model_result.reasoning_tokens,
                        ttft_s=model_result.ttft_s,
                        action=action,
                        outcome=obs.outcome,
                        executed_steps=obs.executed_steps,
                        reward=step_reward,
                        clock_advance_steps=clock_steps,
                        response_text=model_result.text,
                        reasoning_text=model_result.reasoning_text,
                        events_received=[e.to_dict() for e in next_events],
                        effort=turn_effort,
                    )
                )

                if obs.done:
                    done = True
                    success = obs.is_success
                    env_end_reason = obs.env_end_reason
                    end_reason = EndReason.UNSTABLE if env_end_reason == "unstable" else EndReason.ENV
                    break

                if turn_idx + 1 < self.config.max_turns:
                    messages.append(self._build_user_message(env, obs, next_events))
            else:
                end_reason = EndReason.STEP_LIMIT

        finally:
            await env.close()

        num_chunks = len(chunk_rewards)
        think_latencies = [t.think_wall_s for t in turns]
        metrics = {
            "total_prompt_tokens": total_prompt_tokens,
            "total_cached_tokens": total_cached_tokens,
            "total_completion_tokens": total_completion_tokens,
            "total_reasoning_tokens": total_reasoning_tokens,
            "mean_think_wall_s": (sum(think_latencies) / len(think_latencies)) if think_latencies else 0.0,
            "event_reaction_latencies_s": event_reaction_latencies,
        }

        serializable_messages: list[dict[str, Any]] = []
        if self.config.record_messages:
            serializable_messages = _strip_images_for_log(messages)

        return TrajectoryRecord(
            step=step,
            uid=episode.uid,
            benchmark=env.spec.name,
            data_source=episode.data_source,
            env_args=dict(episode.env_args),
            instruction=instruction,
            score=1.0 if success else 0.0,
            success=success,
            done=done,
            num_turns=len([m for m in messages if m["role"] in ("user", "assistant")]),
            num_chunks=num_chunks,
            executed_steps=len(actions_executed),
            end_reason=end_reason,
            env_end_reason=env_end_reason,
            run_tag=self._run_tag(env, split),
            actions=actions_executed,
            chunk_rewards=chunk_rewards,
            turns=turns,
            events=dispatched_events,
            messages=serializable_messages,
            metrics=metrics,
            wall_time_s=time.monotonic() - wall_start,
            sim_time_s=obs.t_sim if "obs" in locals() else 0.0,
        )

    def _compute_virtual_delta(self, model_result: Any) -> float:
        if self.config.virtual_latency_mode == "token_rate":
            if self.config.ref_tokens_per_s <= 0:
                return 0.0
            return float(model_result.completion_tokens) / self.config.ref_tokens_per_s
        return max(0.0, float(model_result.wall_time_s))

    async def _dispatch_due_events(
        self,
        env: BenchmarkEnv,
        t_sim: float,
        pending: list[EnvEvent],
        dispatched: list[dict[str, Any]],
    ) -> list[EnvEvent]:
        due: list[EnvEvent] = []
        while pending and pending[0].t_sim <= t_sim:
            ev = pending.pop(0)
            await env.inject_event(ev)
            due.append(ev)
            dispatched.append(ev.to_dict())
        return due

    @staticmethod
    def _build_user_message(
        env: BenchmarkEnv,
        obs: Observation,
        events: list[EnvEvent],
    ) -> dict[str, Any]:
        notes: list[str] = []
        for ev in events:
            if ev.kind == "instruction_update":
                notes.append(f"Updated instruction: {ev.payload.get('instruction', '')}")
            elif ev.kind == "user_utterance":
                notes.append(f"User says: {ev.payload.get('text', '')}")
            else:
                notes.append(f"{ev.kind}: {ev.payload}")

        text = JsonBlockProtocol.turn_text(obs.state, event_notes=notes or None)
        blocks: list[dict[str, Any]] = [{"type": "text", "text": text}]
        if obs.frames:
            for frame in obs.frames:
                blocks.append({"type": "text", "text": f"[{frame.name}]"})
                blocks.append({"type": "image", "frame": frame})
        return {"role": "user", "content": blocks}

    def _run_tag(self, env: BenchmarkEnv, split: str) -> RunTag:
        return RunTag(
            benchmark=env.spec.name,
            benchmark_version=env.spec.version,
            split=split,
            clock_mode=self.config.clock_mode,
            context_policy=self.context_policy.name,
            harness_level=self.config.harness_level,
            model=self.transport.model_name,
            profile=self.profile.name,
            effort=self.config.effort,
            sampling=dict(self.config.sampling or self.profile.default_sampling),
            reps=1,
        )


def _strip_images_for_log(messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    cleaned: list[dict[str, Any]] = []
    for msg in messages:
        content = msg.get("content")
        if isinstance(content, list):
            blocks = []
            for block in content:
                if block.get("type") == "image":
                    frame = block["frame"]
                    blocks.append({"type": "image_ref", "camera": frame.name})
                else:
                    blocks.append(block)
            entry = {k: v for k, v in msg.items() if k != "content"}
            entry["content"] = blocks
            cleaned.append(entry)
        else:
            cleaned.append(dict(msg))
    return cleaned
