"""Persona and response templates.

Every answer is assembled from what the tools actually returned: file paths,
line numbers, signatures and command output. When there is nothing to quote the
template says so instead of inventing an explanation.
"""

from __future__ import annotations

from .intents import Intent
from .retrieval import Chunk, Symbol

MAX_QUOTED_LINES = 12


def _cite(chunk: Chunk) -> str:
    return f"`{chunk.path}:{chunk.start_line}-{chunk.end_line}`"


def _quote(chunk: Chunk) -> str:
    lines = chunk.preview.splitlines()[:MAX_QUOTED_LINES]
    body = "\n".join(lines)
    return f"```\n{body}\n```"


def _variants(options: list[str], turn: int) -> str:
    """Rotate phrasing so repeated answers do not read like a template."""
    return options[turn % len(options)]


def render_search(
    query: str, chunks: list[Chunk], turn: int
) -> str:
    if not chunks:
        return (
            f"No matches for `{query}` in the index. Try `/index` to rebuild it, "
            "or name a directory to narrow the search."
        )
    header = _variants(
        [
            f"Found {len(chunks)} place(s) that mention `{query}`:",
            f"`{query}` shows up in {len(chunks)} chunk(s):",
        ],
        turn,
    )
    lines = [header, ""]
    for chunk in chunks[:5]:
        lines.append(f"- {_cite(chunk)} — score {chunk.score}")
    lines.append("")
    lines.append(_quote(chunks[0]))
    return "\n".join(lines)


def render_read(path: str, content: str, start: int, end: int) -> str:
    if not content:
        return f"`{path}` is empty or could not be read."
    span = f"{path}:{start}-{end}" if end >= start else path
    return f"`{span}`\n```\n{content.rstrip()}\n```"


def render_symbol(name: str, symbols: list[Symbol], chunks: list[Chunk]) -> str:
    if not symbols:
        return (
            f"I could not find a declaration for `{name}`. "
            "Search matched nothing either, so I will not guess at its behaviour."
        )
    lines = [f"`{name}` is declared here:", ""]
    for symbol in symbols[:4]:
        lines.append(f"- `{symbol.path}:{symbol.line}` — {symbol.signature}")
    if chunks:
        lines.extend(["", "Call sites that shape what it does:", ""])
        for chunk in chunks[:3]:
            lines.append(f"- {_cite(chunk)}")
        lines.append("")
        lines.append(_quote(chunks[0]))
    return "\n".join(lines)


def render_git_status(output: str) -> str:
    return "Working tree snapshot:\n```\n" + output.rstrip() + "\n```"


def render_git_diff(diff: str) -> str:
    if not diff.strip():
        return "The working tree is clean; there is nothing to diff."
    added = sum(
        1
        for line in diff.splitlines()
        if line.startswith("+") and not line.startswith("+++")
    )
    removed = sum(
        1
        for line in diff.splitlines()
        if line.startswith("-") and not line.startswith("---")
    )
    return (
        f"{added} line(s) added, {removed} line(s) removed:\n"
        "```diff\n" + diff.rstrip()[:6000] + "\n```"
    )


def render_tests(command: str, passed: bool, output: str) -> str:
    verdict = "passed" if passed else "failed"
    tail = "\n".join(output.splitlines()[-12:])
    return (
        f"`{command}` {verdict}.\n```\n{tail}\n```"
    )


def render_patch_preview(patch_id: str, path: str, diff: str) -> str:
    return (
        f"Here is the patch for `{path}` (patch id `{patch_id}`). Nothing is "
        "written until you apply it.\n"
        "```diff\n" + diff.rstrip()[:6000] + "\n```"
    )


def render_clarification(question: str, options: list[str]) -> str:
    lines = [question]
    for index, option in enumerate(options, start=1):
        lines.append(f"{index}. `{option}`")
    lines.append("")
    lines.append("Reply with a number, the name, or `cancel`.")
    return "\n".join(lines)


def render_help() -> str:
    return "\n".join(
        [
            "I am Oli, a local coding agent. No model is involved: I classify the",
            "request, search an on-disk index, then ask the Rust core to run tools.",
            "",
            "Commands: `/status`, `/diff`, `/index`, `/skills`, `/memory`, `/clear`.",
            "Things I do well: search, symbol lookup, diffs, status, tests, patches.",
            "Things I will not do: invent an algorithm, or write without showing you",
            "the patch first.",
        ]
    )


def render_status(
    *,
    indexed_files: int,
    indexed_chunks: int,
    branch: str | None,
    skills: list[str],
) -> str:
    lines = [
        "Session status",
        f"- indexed chunks: {indexed_chunks} across {indexed_files} file(s)",
    ]
    if branch:
        lines.append(f"- branch: `{branch}`")
    lines.append(
        "- skills: " + (", ".join(f"`{skill}`" for skill in skills) if skills else "none loaded")
    )
    return "\n".join(lines)


def render_memory(files: list[str], symbols: list[str], last_intent: str | None) -> str:
    if not files and not symbols:
        return "I have not touched anything yet this session."
    lines = ["What I am holding for this session:"]
    if files:
        lines.append("- files: " + ", ".join(f"`{path}`" for path in files[-6:]))
    if symbols:
        lines.append("- symbols: " + ", ".join(f"`{name}`" for name in symbols[-6:]))
    if last_intent:
        lines.append(f"- last intent: `{last_intent}`")
    return "\n".join(lines)


def render_unknown(text: str) -> str:
    return (
        f"I could not map \"{text.strip()[:80]}\" onto an action I can take. "
        "I can search, read, explain a symbol, diff, commit, run tests or propose a "
        "patch — say which one, or run `/help`."
    )


INTENT_GREETING = {
    Intent.GREET: "Ready. What should I look at?",
    Intent.SMALLTALK: "Glad it helped. Next?",
    Intent.CANCEL: "Stopped. Nothing was written.",
}
