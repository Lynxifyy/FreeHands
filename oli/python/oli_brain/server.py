"""The brain service: one turn in, phase notifications and tool requests out.

Pipeline for `brain.handle_turn`:

    PARSING -> RETRIEVING -> PLANNING -> (AWAITING_CONFIRMATION) -> EXECUTING
            -> RESPONDING -> IDLE

The brain never runs a tool itself. Each planned call is sent to the Rust core as
`tool.invoke`; the core's permission gate decides whether it runs, and the brain
reports whatever came back.
"""

from __future__ import annotations

import json
import os
from dataclasses import dataclass, field
from pathlib import Path

from .intents import Intent, IntentClassifier
from .planner import Plan, build_plan
from .retrieval import CodeIndex, Symbol, find_symbol
from .rpc import RpcError, RpcServer, ToolResult
from .state import (
    ContextTracker,
    DialogueManager,
    DialogueState,
    Proposal,
    detect_entities,
    fill_slots,
    missing_slots,
)
from . import templates

PHASE_PARSING = "parsing"
PHASE_RETRIEVING = "retrieving"
PHASE_PLANNING = "planning"
PHASE_EXECUTING = "executing"
PHASE_RESPONDING = "responding"
PHASE_AWAITING = "awaiting_confirmation"
PHASE_IDLE = "idle"
PHASE_ERROR = "error"


@dataclass
class TurnOutcome:
    message: str
    phase: str = PHASE_IDLE
    awaiting: Proposal | None = None


@dataclass
class BrainConfig:
    workspace: Path
    database: Path | None = None
    skills: list[str] = field(default_factory=list)


class Brain:
    def __init__(self, config: BrainConfig, server: RpcServer) -> None:
        self.config = config
        self.server = server
        self.classifier = IntentClassifier()
        self.context = ContextTracker()
        self.dialogue = DialogueManager()
        self.index = CodeIndex(
            config.database or config.workspace / ".oli" / "index.sqlite"
        )
        self.turns = 0
        self._request_id = 1000

    # ---------------------------------------------------------------- helpers

    def _notify_phase(self, phase: str, label: str, progress: float | None = None) -> None:
        params = {"phase": phase, "label": label}
        if progress is not None:
            params["progress"] = progress
        self.server.channel.notify("agent.phase", params)

    def _notify_trace(
        self,
        *,
        trace_id: str,
        tool: str,
        status: str,
        duration_ms: int,
        summary: str,
        output_preview: str = "",
    ) -> None:
        self.server.channel.notify(
            "trace.event",
            {
                "trace_id": trace_id,
                "tool": tool,
                "status": status,
                "duration_ms": duration_ms,
                "summary": summary,
                "output_preview": output_preview,
            },
        )

    def _message(self, text: str) -> None:
        self.server.channel.notify(
            "agent.message", {"role": "assistant", "text": text}
        )

    def _invoke(self, tool: str, args: dict, reason: str) -> ToolResult:
        self._request_id += 1
        try:
            result = self.server.channel.request(
                "tool.invoke",
                {"tool": tool, "args": args, "reason": reason},
                self._request_id,
            )
        except RpcError as error:
            return ToolResult(ok=False, output="", error=error.message)
        return ToolResult(
            ok=bool(result.get("ok", True)),
            output=str(result.get("output", "")),
            duration_ms=int(result.get("duration_ms", 0)),
            error=result.get("error"),
        )

    # ------------------------------------------------------------------- turn

    def handle_turn(self, text: str) -> TurnOutcome:
        self.turns += 1
        entities = detect_entities(text)
        self._notify_phase(PHASE_PARSING, "Classifying the request", 0.1)

        # A reply to an open proposal is resolved before any classification.
        resolution, proposal = self.dialogue.resolve_pending(text)
        if resolution == "reject":
            self._notify_phase(PHASE_IDLE, "")
            outcome = TurnOutcome("Discarded. Nothing was written.", PHASE_IDLE)
            self._message(outcome.message)
            return outcome
        if resolution in {"accept", "choose"} and proposal is not None:
            return self._continue_after_confirmation(proposal, resolution)

        classification = self.classifier.classify(text)
        intent = classification.intent
        slots = fill_slots(intent, text, entities, self.context)
        self.context.remember(entities, intent=intent)

        if intent == Intent.HELP:
            self._notify_phase(PHASE_RESPONDING, "Writing the answer", 0.8)
            self._notify_phase(PHASE_IDLE, "")
            self._message(templates.render_help())
            return TurnOutcome(templates.render_help())

        if intent in templates.INTENT_GREETING:
            text_out = templates.INTENT_GREETING[intent]
            self._notify_phase(PHASE_IDLE, "")
            self._message(text_out)
            return TurnOutcome(text_out)

        if intent == Intent.STATUS:
            return self._status_turn()
        if intent == Intent.MEMORY:
            message = templates.render_memory(
                list(self.context.last_files),
                list(self.context.last_symbols),
                self.context.last_intent,
            )
            self._notify_phase(PHASE_IDLE, "")
            self._message(message)
            return TurnOutcome(message)
        if intent == Intent.INDEX_REPO:
            return self._index_turn()

        if intent == Intent.UNKNOWN:
            message = templates.render_unknown(text)
            self._notify_phase(PHASE_IDLE, "")
            self._message(message)
            return TurnOutcome(message)

        missing = missing_slots(intent, slots)
        if missing:
            return self._clarify(intent, slots, missing, text)

        if intent in (Intent.SEARCH_CODE, Intent.EXPLAIN_SYMBOL) and self.index.count() == 0:
            self._notify_phase(PHASE_RETRIEVING, "Building the index", 0.4)
            self.index.build(self.config.workspace)

        return self._execute(intent, slots, classification.confidence)

    # ------------------------------------------------------------ sub-pipelines

    def _clarify(
        self, intent: str, slots: dict, missing: tuple[str, ...], text: str
    ) -> TurnOutcome:
        self._notify_phase(PHASE_PARSING, "Checking required details", 0.3)
        slot = missing[0]
        options: list[str] = []
        if slot == "path":
            chunks = self.index.search(text, limit=4)
            options = [chunk.path for chunk in chunks]

        if slot == "find":
            question = (
                "What should I replace? Name both sides, for example "
                "`replace Teh with The in README.md`."
            )
        elif options:
            question = f"Which file should I use for `{slot}`?"
        else:
            question = f"I need a `{slot}` before I can continue."
        proposal = self.dialogue.ask_slot(question, intent, slots, options)
        message = templates.render_clarification(question, options)
        self._notify_phase(PHASE_AWAITING, "Waiting for your confirmation")
        self._message(message)
        return TurnOutcome(message, PHASE_AWAITING, awaiting=proposal)

    def _continue_after_confirmation(
        self, proposal: Proposal, resolution: str
    ) -> TurnOutcome:
        if proposal.intent is None:
            return TurnOutcome("Nothing left to confirm.")
        slots = dict(proposal.slots)
        if resolution == "choose" and proposal.options:
            slots["path"] = proposal.options[0]
        return self._execute(proposal.intent, slots, 1.0, confirmed=True)

    def _execute(
        self, intent: str, slots: dict, confidence: float, confirmed: bool = False
    ) -> TurnOutcome:
        plan = build_plan(intent, slots)
        self._notify_phase(PHASE_PLANNING, f"{len(plan.calls)} tool call(s) planned", 0.5)

        if plan.needs_confirmation() and not confirmed and plan.calls[-1].tool != "patch_file":
            proposal = self.dialogue.propose_shell(
                Proposal(
                    kind="shell",
                    prompt="Run this plan?",
                    intent=intent,
                    slots=slots,
                    args={"calls": [
                        {"tool": call.tool, "args": call.args, "reason": call.reason}
                        for call in plan.calls
                    ]},
                )
            )
            message = (
                "This needs your approval:\n"
                + "\n".join(f"- `{call.tool}`" for call in plan.calls)
                + "\n\nReply `yes` to run it or `no` to cancel."
            )
            self._notify_phase(PHASE_AWAITING, "Waiting for your confirmation")
            self._message(message)
            return TurnOutcome(message, PHASE_AWAITING, awaiting=proposal)

        if plan.needs_confirmation() and not confirmed:
            proposal = self.dialogue.propose_patch(
                Proposal(
                    kind="patch",
                    prompt="Apply this patch?",
                    tool=plan.calls[-1].tool,
                    args=plan.calls[-1].args,
                    intent=intent,
                    slots=slots,
                )
            )
            preview, failure = self._preview_patch(plan)
            if failure is not None:
                self.dialogue.clear()
                self._notify_phase(PHASE_ERROR, "Tool failed")
                message = f"`patch_file` failed: {failure}"
                self._message(message)
                return TurnOutcome(message, PHASE_ERROR)
            message = templates.render_patch_preview(
                preview["patch_id"], preview["path"], preview["diff"]
            )
            self.server.channel.notify(
                "agent.diff",
                {
                    "patch_id": preview["patch_id"],
                    "path": preview["path"],
                    "diff": preview["diff"],
                    "added": preview["added"],
                    "removed": preview["removed"],
                },
            )
            self._notify_phase(PHASE_AWAITING, "Waiting for your confirmation")
            self._message(message)
            return TurnOutcome(message, PHASE_AWAITING, awaiting=proposal)

        outputs: dict[str, str] = {}
        self._notify_phase(PHASE_EXECUTING, "Running tools", 0.6)
        for index, call in enumerate(plan.calls, start=1):
            result = self._invoke(call.tool, call.args, call.reason)
            outputs[call.tool] = result.output if result.ok else (result.error or "")
            self._notify_trace(
                trace_id=f"tr_{self.turns}_{index}",
                tool=call.tool,
                status="ok" if result.ok else "error",
                duration_ms=result.duration_ms,
                summary=_summarize(call.tool, result),
                output_preview=result.output[:600],
            )
            if not result.ok:
                self.context.remember(entities=detect_entities(""), error=result.error)
                message = f"`{call.tool}` failed: {result.error}"
                self._notify_phase(PHASE_ERROR, "Tool failed")
                self._message(message)
                return TurnOutcome(message, PHASE_ERROR)

        self._notify_phase(PHASE_RESPONDING, "Writing the answer", 0.9)
        message = self._compose(intent, slots, outputs)
        self.context.remember(entities=detect_entities(""))
        self.dialogue.show_results()
        self._notify_phase(PHASE_IDLE, "")
        self._message(message)
        return TurnOutcome(message)

    def _preview_patch(self, plan: Plan) -> tuple[dict, str | None]:
        """Dry-run the patch. A dry run that fails is a failure, not a preview:
        proposing an empty diff would ask the user to approve nothing."""
        call = plan.calls[-1]
        result = self._invoke(call.tool, call.args, call.reason)
        self._notify_trace(
            trace_id=f"tr_{self.turns}_patch",
            tool=call.tool,
            status="ok" if result.ok else "error",
            duration_ms=result.duration_ms,
            summary="dry run" if result.ok else "failed",
            output_preview=result.output[:600],
        )
        if not result.ok:
            return {}, result.error or "the dry run failed"
        payload = _parse_patch_output(result.output)
        payload.setdefault("path", call.args.get("path", ""))
        return payload, None

    def _compose(self, intent: str, slots: dict, outputs: dict[str, str]) -> str:
        turn = self.turns
        if intent == Intent.SEARCH_CODE:
            chunks = self.index.search(slots.get("query", ""), limit=5)
            return templates.render_search(slots.get("query", ""), chunks, turn)
        if intent == Intent.READ_FILE:
            start, end = slots.get("line_range", (1, 0))
            return templates.render_read(
                slots.get("path", ""), _text(outputs.get("read_file", "")), start, end
            )
        if intent == Intent.EXPLAIN_SYMBOL:
            name = slots.get("symbol", slots.get("symbol_or_path", ""))
            symbols: list[Symbol] = find_symbol(name, self.config.workspace)
            return templates.render_symbol(
                name, symbols, self.index.search(name, limit=3)
            )
        if intent == Intent.GIT_STATUS:
            return templates.render_git_status(_text(outputs.get("git_status", "")))
        if intent == Intent.GIT_DIFF:
            return templates.render_git_diff(_text(outputs.get("git_diff", "")))
        if intent == Intent.RUN_TESTS:
            output = _text(outputs.get("run_tests", ""))
            return templates.render_tests(
                slots.get("test_command") or "tests", "failed" not in output.lower(), output
            )
        if intent == Intent.GIT_COMMIT:
            return "Committed:\n```\n" + outputs.get("git_commit", "") + "\n```"
        return "Done."

    def _status_turn(self) -> TurnOutcome:
        branch = None
        result = self._invoke("git_status", {}, "Read the branch for the status line")
        if result.ok and result.output:
            for line in result.output.splitlines():
                if line.startswith("##"):
                    branch = line[2:].strip()
                    break
        message = templates.render_status(
            indexed_files=self._indexed_files(),
            indexed_chunks=self.index.count(),
            branch=branch,
            skills=self.config.skills,
        )
        self._notify_phase(PHASE_IDLE, "")
        self._message(message)
        return TurnOutcome(message)

    def _index_turn(self) -> TurnOutcome:
        self._notify_phase(PHASE_EXECUTING, "Rebuilding the index", 0.5)
        stats = self.index.build(self.config.workspace)
        message = (
            f"Index rebuilt: {stats['indexed']} file(s) updated, "
            f"{stats['skipped']} unchanged, {stats['removed']} removed."
        )
        self._notify_trace(
            trace_id=f"tr_{self.turns}_index",
            tool="index.build",
            status="ok",
            duration_ms=0,
            summary=f"{stats['indexed']} updated",
        )
        self._notify_phase(PHASE_IDLE, "")
        self._message(message)
        return TurnOutcome(message)

    def _indexed_files(self) -> int:
        return self.index.file_count()

    def confirm(self, patch_id: str) -> dict:
        proposal = self.dialogue.pending
        if proposal is None:
            raise RpcError(-32602, f"nothing is waiting for confirmation ({patch_id})")
        if proposal.kind != "patch":
            calls = proposal.args.get("calls", [])
            outputs = []
            for index, call in enumerate(calls, start=1):
                result = self._invoke(call["tool"], call["args"], call.get("reason", ""))
                outputs.append(result.output if result.ok else (result.error or ""))
                self._notify_trace(
                    trace_id=f"tr_{self.turns}_confirmed_{index}",
                    tool=call["tool"],
                    status="ok" if result.ok else "error",
                    duration_ms=result.duration_ms,
                    summary=_summarize(call["tool"], result),
                    output_preview=result.output[:600],
                )
                if not result.ok:
                    self.dialogue.clear()
                    return {"ok": False, "output": result.error or "failed"}
            self.dialogue.clear()
            self._notify_phase(PHASE_IDLE, "")
            return {"ok": True, "output": "\n".join(outputs)}
        call_args = dict(proposal.args)
        call_args["dry_run"] = False
        call_args["patch_id"] = patch_id
        result = self._invoke(proposal.tool or "patch_file", call_args, "Apply the patch")
        self.dialogue.clear()
        self._notify_trace(
            trace_id=f"tr_{self.turns}_apply",
            tool=proposal.tool or "patch_file",
            status="ok" if result.ok else "error",
            duration_ms=result.duration_ms,
            summary="applied" if result.ok else "failed",
            output_preview=result.output[:600],
        )
        return {"ok": result.ok, "output": result.output}


def _payload(output: str) -> dict:
    try:
        value = json.loads(output)
    except (json.JSONDecodeError, TypeError):
        return {}
    return value if isinstance(value, dict) else {}


def _text(output: str) -> str:
    """Tools return JSON; templates want the human-readable field."""
    payload = _payload(output)
    for key in ("output", "stdout", "content"):
        value = payload.get(key)
        if isinstance(value, str):
            return value
    return output


def _summarize(tool: str, result: ToolResult) -> str:
    if not result.ok:
        return result.error or "failed"
    first_line = next(
        (line for line in result.output.splitlines() if line.strip()), "ok"
    )
    return first_line[:120]


def _parse_patch_output(output: str) -> dict:
    try:
        payload = json.loads(output)
    except (json.JSONDecodeError, TypeError):
        return {"patch_id": "patch_pending", "diff": output, "added": 0, "removed": 0}
    if not isinstance(payload, dict):
        return {"patch_id": "patch_pending", "diff": output, "added": 0, "removed": 0}
    diff = str(payload.get("diff", ""))
    payload["added"] = int(payload.get("added", diff.count("\n+")))
    payload["removed"] = int(payload.get("removed", diff.count("\n-")))
    payload.setdefault("patch_id", "patch_pending")
    payload["diff"] = diff
    return payload


def build_server(channel, config: BrainConfig) -> tuple[RpcServer, Brain]:
    server = RpcServer(channel)
    brain = Brain(config, server)

    def handle_turn(params: dict) -> dict:
        text = str(params.get("text", ""))
        outcome = brain.handle_turn(text)
        return {
            "message": outcome.message,
            "phase": outcome.phase,
            "awaiting_confirmation": outcome.awaiting is not None,
        }

    def confirm(params: dict) -> dict:
        return brain.confirm(str(params.get("patch_id", "")))

    def cancel(_params: dict) -> dict:
        brain.dialogue.clear()
        brain._notify_phase(PHASE_IDLE, "")
        return {"ok": True}

    def list_skills(_params: dict) -> dict:
        skills = [
            {
                "id": skill,
                "name": skill,
                "version": "0.1.0",
                "triggers": [],
                "enabled": True,
            }
            for skill in config.skills
        ]
        return {"skills": skills}

    def reload_skills(_params: dict) -> dict:
        return {"ok": True, "skills": config.skills}

    def build_index(_params: dict) -> dict:
        return brain.index.build(config.workspace)

    server.register("brain.handle_turn", handle_turn)
    server.register("session.confirm", confirm)
    server.register("session.cancel", cancel)
    server.register("skills.list", list_skills)
    server.register("skills.reload", reload_skills)
    server.register("index.build", build_index)
    return server, brain


def workspace_from_env(default: Path | None = None) -> Path:
    return Path(os.environ.get("OLI_WORKSPACE", str(default or Path.cwd()))).resolve()
