"""Deterministic task -> tool plan compiler.

A plan is a list of typed tool calls with the permission scope each one needs.
The Rust side executes them; the brain never touches the filesystem or a shell
directly, which is what makes the permission gate meaningful.
"""

from __future__ import annotations

from dataclasses import dataclass, field

from .intents import Intent

SCOPE_READ = "fs:read"
SCOPE_WRITE = "fs:write"
SCOPE_GIT_READ = "git:read"
SCOPE_GIT_WRITE = "git:write"
SCOPE_SHELL = "shell:exec"


@dataclass(frozen=True)
class ToolCall:
    tool: str
    args: dict
    reason: str
    scope: str
    requires_confirmation: bool = False


@dataclass
class Plan:
    intent: str
    calls: list[ToolCall] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)

    def needs_confirmation(self) -> bool:
        return any(call.requires_confirmation for call in self.calls)

    def scopes(self) -> list[str]:
        return sorted({call.scope for call in self.calls})


def build_plan(intent: str, slots: dict, *, default_limit: int = 8) -> Plan:
    plan = Plan(intent=intent)

    if intent == Intent.SEARCH_CODE:
        plan.calls.append(
            ToolCall(
                tool="search_text",
                args={"query": slots.get("query", ""), "limit": default_limit},
                reason="Locate the code that matches the request",
                scope=SCOPE_READ,
            )
        )
        plan.calls.append(
            ToolCall(
                tool="find_files",
                args={"glob": f"**/*{slots.get('query', '').split()[0][:12]}*"}
                if slots.get("query")
                else {"glob": "*"},
                reason="Check whether a filename already carries the name",
                scope=SCOPE_READ,
            )
        )
        plan.notes.append("Search only reads files inside the workspace jail.")

    elif intent == Intent.READ_FILE:
        plan.calls.append(
            ToolCall(
                tool="read_file",
                args={
                    "path": slots.get("path", ""),
                    "start": slots.get("line_range", (1, 0))[0],
                    "end": slots.get("line_range", (1, 0))[1],
                },
                reason="Show the requested contents",
                scope=SCOPE_READ,
            )
        )

    elif intent == Intent.EXPLAIN_SYMBOL:
        plan.calls.append(
            ToolCall(
                tool="ast_inspect",
                args={"symbol": slots.get("symbol", slots.get("symbol_or_path", ""))},
                reason="Read the real signature before explaining it",
                scope=SCOPE_READ,
            )
        )
        plan.calls.append(
            ToolCall(
                tool="search_text",
                args={"query": slots.get("symbol", ""), "limit": default_limit},
                reason="Find the call sites that give the symbol its meaning",
                scope=SCOPE_READ,
            )
        )

    elif intent == Intent.GIT_STATUS:
        plan.calls.append(
            ToolCall(
                tool="git_status",
                args={},
                reason="Report branch, staged and untracked state",
                scope=SCOPE_GIT_READ,
            )
        )

    elif intent == Intent.GIT_DIFF:
        plan.calls.append(
            ToolCall(
                tool="git_diff",
                args={"ref": slots.get("ref"), "path": slots.get("path")},
                reason="Show what changed",
                scope=SCOPE_GIT_READ,
            )
        )

    elif intent == Intent.GIT_COMMIT:
        plan.calls.append(
            ToolCall(
                tool="git_status",
                args={},
                reason="Confirm what is staged before committing",
                scope=SCOPE_GIT_READ,
            )
        )
        plan.calls.append(
            ToolCall(
                tool="git_commit",
                args={"message": slots.get("message", "Update files")},
                reason="Create the commit the user asked for",
                scope=SCOPE_GIT_WRITE,
                requires_confirmation=True,
            )
        )
        plan.notes.append("A commit is never made without explicit approval.")

    elif intent == Intent.PATCH_EDIT:
        plan.calls.append(
            ToolCall(
                tool="read_file",
                args={"path": slots.get("path", "")},
                reason="Read the file before proposing an edit",
                scope=SCOPE_READ,
            )
        )
        plan.calls.append(
            ToolCall(
                tool="patch_file",
                args={
                    "path": slots.get("path", ""),
                    "find": slots.get("find", ""),
                    "replace": slots.get("replace", ""),
                    "dry_run": True,
                },
                reason=(
                    f"Replace {slots.get('find', '')!r} with "
                    f"{slots.get('replace', '')!r}"
                ),
                scope=SCOPE_WRITE,
                requires_confirmation=True,
            )
        )
        plan.notes.append("patch_file always dry-runs first and writes atomically.")

    elif intent == Intent.RUN_TESTS:
        plan.calls.append(
            ToolCall(
                tool="run_tests",
                args={
                    "command": slots.get("test_command"),
                    "filter": slots.get("filter"),
                },
                reason="Run the detected test suite",
                scope=SCOPE_SHELL,
                requires_confirmation=False,
            )
        )

    elif intent == Intent.INDEX_REPO:
        plan.calls.append(
            ToolCall(
                tool="find_files",
                args={"glob": "**/*", "limit": 2000},
                reason="Enumerate the files to index",
                scope=SCOPE_READ,
            )
        )
        plan.notes.append("The index is rebuilt from files the walker returns.")

    return plan


def describe_plan(plan: Plan) -> str:
    """One line per call, used in traces and confirmations."""
    return "\n".join(
        f"{call.tool}({', '.join(f'{key}={value}' for key, value in call.args.items())})"
        for call in plan.calls
    )
