"""Conversation state: entity context, the dialogue finite state machine, and
slot filling.

The FSM exists so a bare "yes", "2" or "do it" resolves against the proposal that
is actually open instead of being classified as a fresh request.
"""

from __future__ import annotations

import re
from collections import deque
from dataclasses import dataclass, field
from enum import Enum

from .intents import Intent
from .tokenize import Entities, extract_entities

CONTEXT_LIMIT = 12


class DialogueState(str, Enum):
    CHATTING = "chatting"
    CLARIFYING_SLOT = "clarifying_slot"
    CONFIRMING_PATCH = "confirming_patch"
    CONFIRMING_SHELL = "confirming_shell"
    MULTI_STEP_TASK = "multi_step_task"
    SHOWING_RESULTS = "showing_results"


PRONOUN_FILES = frozenset(
    {"it", "that", "this", "that file", "this file", "the file", "same file"}
)
ORDINAL_INDEX = {
    "first": 0,
    "1": 0,
    "second": 1,
    "2": 1,
    "third": 2,
    "3": 2,
    "fourth": 3,
    "4": 3,
    "last": -1,
}


@dataclass
class ContextTracker:
    """Rolling entities a follow-up turn can refer back to."""

    last_files: deque[str] = field(default_factory=lambda: deque(maxlen=CONTEXT_LIMIT))
    last_symbols: deque[str] = field(
        default_factory=lambda: deque(maxlen=CONTEXT_LIMIT)
    )
    last_search_results: list[str] = field(default_factory=list)
    last_diff: str | None = None
    last_error: str | None = None
    last_test_command: str | None = None
    last_intent: str | None = None

    def remember(
        self,
        entities: Entities,
        *,
        files: list[str] | None = None,
        symbols: list[str] | None = None,
        search_results: list[str] | None = None,
        diff: str | None = None,
        error: str | None = None,
        test_command: str | None = None,
        intent: str | None = None,
    ) -> None:
        for path in (files or []) + entities.paths + entities.file_refs:
            if path not in self.last_files:
                self.last_files.append(path)
        for symbol in (symbols or []) + entities.symbols:
            if symbol not in self.last_symbols:
                self.last_symbols.append(symbol)
        if search_results is not None:
            self.last_search_results = search_results
        if diff is not None:
            self.last_diff = diff
        if error is not None:
            self.last_error = error
        if test_command is not None:
            self.last_test_command = test_command
        if intent is not None:
            self.last_intent = intent

    def resolve(self, text: str) -> dict[str, str]:
        """Turn a pronoun or ordinal in `text` into a concrete value."""
        lowered = text.lower()
        resolved: dict[str, str] = {}

        words = set(lowered.split())
        if self.last_files and words & {
            "it",
            "that",
            "this",
            "file",
        }:
            if "it" in words or "file" in words or "that" in words:
                resolved["path"] = self.last_files[-1]

        if self.last_search_results:
            for word, index in ORDINAL_INDEX.items():
                if word in lowered.split():
                    try:
                        resolved["path"] = self.last_search_results[index]
                    except IndexError:
                        pass
                    break

        if self.last_symbols and any(
            token in lowered for token in ("that function", "this function", "it")
        ):
            resolved.setdefault("symbol", self.last_symbols[-1])

        if self.last_test_command and any(
            phrase in lowered for phrase in ("again", "those again", "rerun", "re-run")
        ):
            resolved["test_command"] = self.last_test_command

        if self.last_diff and "undo" in lowered:
            resolved["undo_diff"] = "1"

        return resolved


@dataclass
class Proposal:
    """Something the user has to approve before Oli does it."""

    kind: str  # "patch" | "shell" | "choice"
    prompt: str
    patch_id: str | None = None
    tool: str | None = None
    args: dict = field(default_factory=dict)
    options: list[str] = field(default_factory=list)
    intent: str | None = None
    slots: dict = field(default_factory=dict)


class DialogueManager:
    """Keeps exactly one open proposal and the slot question that led to it."""

    def __init__(self) -> None:
        self.state = DialogueState.CHATTING
        self.pending: Proposal | None = None

    def ask_slot(self, prompt: str, intent: str, slots: dict, options: list[str]) -> Proposal:
        self.state = DialogueState.CLARIFYING_SLOT
        self.pending = Proposal(
            kind="choice",
            prompt=prompt,
            options=options,
            intent=intent,
            slots=slots,
        )
        return self.pending

    def propose_patch(self, proposal: Proposal) -> Proposal:
        self.state = DialogueState.CONFIRMING_PATCH
        self.pending = proposal
        return proposal

    def propose_shell(self, proposal: Proposal) -> Proposal:
        self.state = DialogueState.CONFIRMING_SHELL
        self.pending = proposal
        return proposal

    def resolve_pending(self, text: str) -> tuple[str, Proposal | None]:
        """Interpret a reply against the open proposal.

        Returns ``(resolution, proposal)`` where resolution is one of
        ``accept``, ``reject``, ``choose`` or ``unrelated``.
        """
        proposal = self.pending
        if proposal is None:
            return "unrelated", None

        lowered = text.strip().lower()
        if lowered in {"no", "n", "nope", "discard", "reject", "cancel", "stop"}:
            self.clear()
            return "reject", proposal
        if lowered in {"yes", "y", "ok", "okay", "sure", "apply", "do it", "go ahead"}:
            self.clear()
            return "accept", proposal

        if proposal.kind == "choice" and proposal.options:
            if lowered.isdigit():
                index = int(lowered) - 1
                if 0 <= index < len(proposal.options):
                    self.clear()
                    return "choose", Proposal(
                        kind="choice",
                        prompt=proposal.prompt,
                        options=[proposal.options[index]],
                        intent=proposal.intent,
                        slots={**proposal.slots, "path": proposal.options[index]},
                    )
            for option in proposal.options:
                if option.lower() in lowered:
                    self.clear()
                    return "choose", Proposal(
                        kind="choice",
                        prompt=proposal.prompt,
                        options=[option],
                        intent=proposal.intent,
                        slots={**proposal.slots, "path": option},
                    )
        return "unrelated", proposal

    def clear(self) -> None:
        self.state = DialogueState.CHATTING
        self.pending = None

    def show_results(self) -> None:
        self.state = DialogueState.SHOWING_RESULTS

    def note_turn(self) -> None:
        if self.pending is None:
            self.state = DialogueState.CHATTING


# Slots each intent needs before it can act, in the order to ask for them.
REQUIRED_SLOTS: dict[str, tuple[str, ...]] = {
    Intent.READ_FILE: ("path",),
    Intent.PATCH_EDIT: ("path", "find"),
    Intent.EXPLAIN_SYMBOL: ("symbol_or_path",),
    Intent.GIT_COMMIT: ("message",),
    Intent.RUN_TESTS: (),
    Intent.SEARCH_CODE: ("query",),
    Intent.GIT_DIFF: (),
    Intent.GIT_STATUS: (),
    Intent.INDEX_REPO: (),
    Intent.MEMORY: (),
    Intent.STATUS: (),
    Intent.HELP: (),
    Intent.GREET: (),
    Intent.SMALLTALK: (),
    Intent.CANCEL: (),
    Intent.CONFIRM: (),
    Intent.UNKNOWN: (),
}


# `patch_file` is literal, so the only phrasing that can become a patch names
# both sides of the replacement.
PATCH_PAIR = re.compile(
    r"\b(?:replace|change|swap)\s+(?P<find>.+?)\s+(?:with|to|into|for)\s+(?P<replace>.+?)"
    r"(?:\s+(?:in|inside|at)\s+\S+)?\s*$",
    re.IGNORECASE | re.DOTALL,
)


def _unquote(text: str) -> str:
    text = text.strip()
    if len(text) >= 2 and text[0] == text[-1] and text[0] in "\"'`":
        return text[1:-1]
    return text


def fill_slots(intent: str, text: str, entities: Entities, context: ContextTracker) -> dict:
    """Extract the typed slots an intent needs, using context for gaps."""
    slots: dict = {}
    resolved = context.resolve(text)

    if entities.line_ranges:
        span = entities.line_ranges[0]
        slots["path"] = span.path
        slots["line_range"] = (span.start, span.end)
    if entities.paths:
        slots.setdefault("path", entities.paths[0])
    if entities.file_refs:
        slots.setdefault("path", entities.file_refs[0])
    if "path" not in slots and "path" in resolved:
        slots["path"] = resolved["path"]

    if entities.symbols:
        slots["symbol"] = entities.symbols[0]
    elif "symbol" in resolved:
        slots["symbol"] = resolved["symbol"]

    if entities.git_refs:
        slots["ref"] = entities.git_refs[0]

    if entities.quoted:
        slots["quoted"] = entities.quoted[0]

    if intent == Intent.PATCH_EDIT:
        slots["instruction"] = text.strip()
        pair = PATCH_PAIR.search(text)
        if pair:
            slots["find"] = _unquote(pair.group("find"))
            slots["replace"] = _unquote(pair.group("replace"))

    if intent == Intent.GIT_COMMIT:
        quoted = entities.quoted[0] if entities.quoted else None
        slots["message"] = quoted or _commit_message_from(text)

    if intent == Intent.SEARCH_CODE:
        slots["query"] = (
            entities.quoted[0] if entities.quoted else _strip_intent_words(text)
        )

    if intent == Intent.RUN_TESTS:
        slots["test_command"] = resolved.get("test_command")
        if entities.paths:
            slots["filter"] = entities.paths[0]

    if intent == Intent.EXPLAIN_SYMBOL:
        if "symbol" in slots:
            slots["symbol_or_path"] = slots["symbol"]
        elif "path" in slots:
            slots["symbol_or_path"] = slots["path"]

    return slots


def missing_slots(intent: str, slots: dict) -> tuple[str, ...]:
    required = REQUIRED_SLOTS.get(intent, ())
    return tuple(name for name in required if not slots.get(name))


_COMMIT_VERBS = (
    "commit",
    "make",
    "create",
    "do",
    "perform",
    "a",
    "the",
    "changes",
    "change",
    "work",
    "staged",
    "please",
)


def _commit_message_from(text: str) -> str:
    words = [word for word in text.split() if word.lower() not in _COMMIT_VERBS]
    message = " ".join(words).strip(" .,:;")
    return message or "Update files"


def _strip_intent_words(text: str) -> str:
    words = [
        word
        for word in text.split()
        if word.lower()
        not in {
            "find",
            "search",
            "locate",
            "grep",
            "where",
            "is",
            "are",
            "the",
            "for",
            "in",
            "look",
            "which",
            "file",
            "does",
            "do",
            "we",
            "use",
            "uses",
            "a",
            "an",
            "of",
            "to",
            "and",
            "on",
            "at",
        }
    ]
    return " ".join(words).strip() or text.strip()


def detect_entities(text: str) -> Entities:
    return extract_entities(text)
