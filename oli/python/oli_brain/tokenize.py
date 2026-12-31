"""Normalisation and entity extraction for Oli's no-LLM brain.

Everything downstream (intent classification, slot filling, retrieval) works on
the output of this module, so it is deliberately deterministic: same text in,
same tokens and entities out, with no randomness and no network.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

TOKEN_RE = re.compile(r"[A-Za-z_][A-Za-z0-9_]*|\d+(?:\.\d+)?")
PATH_RE = re.compile(r"(?:[\w.@-]+/)+[\w.@-]+\.[A-Za-z0-9]+")
FILE_REF_RE = re.compile(r"\b[\w.@-]+\.[A-Za-z0-9]{1,5}\b")
LINE_RANGE_RE = re.compile(
    r"(?P<path>[\w./@-]+\.[A-Za-z0-9]{1,5}):(?P<start>\d+)(?:-(?P<end>\d+))?"
)
SYMBOL_RE = re.compile(
    r"\b(?:[a-z][a-z0-9]*(?:_[a-z0-9]+)+"  # snake_case
    r"|[a-z][a-z0-9]*(?:[A-Z][a-z0-9]*)+"  # camelCase
    r"|[A-Z][a-z0-9]*(?:[A-Z][a-z0-9]*)+"  # CamelCase
    r"|[A-Z][A-Z0-9]{2,}(?:_[A-Z0-9]+)*)\b"  # CONSTANT_CASE
)
GIT_REF_RE = re.compile(r"\b(?:HEAD~?\d*|[0-9a-f]{7,40})\b")
QUOTED_RE = re.compile(r'"([^"\n]+)"|\'([^\'\n]+)\'|`([^`\n]+)`')

STOPWORDS = frozenset(
    """
    a an and are as at be but by can could did do does for from has have how i
    if in into is it its me my of on or our please should so that the their
    them then there these they this to us was we were what when where which
    who why will with would you your
    """.split()
)

# Words that carry intent on their own but would drown retrieval scoring.
INTENT_WORDS = frozenset(
    """
    find search locate grep show tell explain read open run test tests status
    diff commit branch fix patch edit change rename refactor index reindex
    memory remember help
    """.split()
)


@dataclass(frozen=True)
class LineRange:
    path: str
    start: int
    end: int


@dataclass
class Entities:
    paths: list[str] = field(default_factory=list)
    file_refs: list[str] = field(default_factory=list)
    line_ranges: list[LineRange] = field(default_factory=list)
    symbols: list[str] = field(default_factory=list)
    git_refs: list[str] = field(default_factory=list)
    quoted: list[str] = field(default_factory=list)

    def is_empty(self) -> bool:
        return not (
            self.paths
            or self.file_refs
            or self.line_ranges
            or self.symbols
            or self.git_refs
            or self.quoted
        )


def tokenize(text: str) -> list[str]:
    """Lower-case word tokens. Quoted spans are kept whole as one token."""
    tokens: list[str] = []
    for match in QUOTED_RE.finditer(text):
        quoted = next(group for group in match.groups() if group)
        tokens.extend(TOKEN_RE.findall(quoted.lower()))
    tokens.extend(token.lower() for token in TOKEN_RE.findall(text))
    return tokens


def content_tokens(text: str) -> list[str]:
    """Tokens worth scoring: stopwords, intent verbs and punctuation dropped."""
    return [
        token
        for token in tokenize(text)
        if token not in STOPWORDS and token not in INTENT_WORDS and len(token) > 1
    ]


def _unique(values: list[str]) -> list[str]:
    seen: set[str] = set()
    ordered: list[str] = []
    for value in values:
        if value not in seen:
            seen.add(value)
            ordered.append(value)
    return ordered


def extract_entities(text: str) -> Entities:
    """Pull paths, `file:line` spans, symbols, git refs and quoted literals."""
    line_ranges = [
        LineRange(
            path=match.group("path"),
            start=int(match.group("start")),
            end=int(match.group("end") or match.group("start")),
        )
        for match in LINE_RANGE_RE.finditer(text)
    ]
    quoted = [
        next(group for group in match.groups() if group)
        for match in QUOTED_RE.finditer(text)
    ]
    paths = _unique(
        PATH_RE.findall(text)
        + [span.path for span in line_ranges if "/" in span.path]
    )
    file_refs = _unique(
        [
            ref
            for ref in FILE_REF_RE.findall(text)
            if "." in ref and not ref.replace(".", "").isdigit()
        ]
        + [span.path for span in line_ranges if "/" not in span.path]
    )
    path_basenames = {path.rsplit("/", 1)[-1] for path in paths}
    file_refs = [
        ref
        for ref in file_refs
        if ref not in paths and ref not in path_basenames
    ]

    quoted_spans = [match.span() for match in QUOTED_RE.finditer(text)]
    symbols = [
        match.group(0)
        for match in SYMBOL_RE.finditer(text)
        if not any(start <= match.start() < end for start, end in quoted_spans)
    ]

    return Entities(
        paths=paths,
        file_refs=file_refs,
        line_ranges=line_ranges,
        symbols=_unique(symbols),
        git_refs=_unique(GIT_REF_RE.findall(text)),
        quoted=quoted,
    )


def summarize_entities(entities: Entities) -> str:
    """Short, deterministic description used in clarification prompts."""
    parts: list[str] = []
    if entities.paths:
        parts.append("path " + ", ".join(entities.paths[:3]))
    if entities.file_refs:
        parts.append("file " + ", ".join(entities.file_refs[:3]))
    if entities.symbols:
        parts.append("symbol " + ", ".join(entities.symbols[:3]))
    if entities.git_refs:
        parts.append("ref " + ", ".join(entities.git_refs[:3]))
    return "; ".join(parts)
