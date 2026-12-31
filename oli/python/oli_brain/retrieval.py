"""Local retrieval: SQLite FTS5 chunks scored with BM25, plus AST symbol lookup.

Nothing here talks to a model. `search` returns the lines that matched and a
BM25 score; `symbols` walks Python's own AST (and falls back to a regex scan for
the other languages in this repo) so an explanation can quote real signatures.
"""

from __future__ import annotations

import ast
import os
import re
import sqlite3
import threading
from dataclasses import dataclass
from pathlib import Path

CHUNK_LINES = 40
MAX_CHUNK_CHARS = 4000
INDEXABLE_SUFFIXES = {
    ".py",
    ".rs",
    ".ts",
    ".tsx",
    ".js",
    ".jsx",
    ".mjs",
    ".cjs",
    ".json",
    ".toml",
    ".md",
    ".css",
    ".html",
    ".sh",
    ".yml",
    ".yaml",
    ".dart",
    ".kt",
    ".as",
}
SKIP_DIRS = {
    ".git",
    "node_modules",
    "target",
    "build",
    "dist",
    "__pycache__",
    ".venv",
    "venv",
    ".dart_tool",
    "vendor",
}

SCHEMA = """
CREATE TABLE IF NOT EXISTS files (
    path TEXT PRIMARY KEY,
    mtime REAL NOT NULL
);
CREATE VIRTUAL TABLE IF NOT EXISTS chunks USING fts5(
    path UNINDEXED,
    start_line UNINDEXED,
    end_line UNINDEXED,
    body,
    tokenize = 'unicode61'
);
"""


@dataclass(frozen=True)
class Chunk:
    path: str
    start_line: int
    end_line: int
    score: float
    preview: str


@dataclass(frozen=True)
class Symbol:
    name: str
    kind: str
    path: str
    line: int
    signature: str


def _is_indexable(path: Path) -> bool:
    return path.suffix.lower() in INDEXABLE_SUFFIXES and path.stat().st_size < 400_000


def iter_source_files(root: Path):
    for directory, dirnames, filenames in os.walk(root):
        dirnames[:] = [name for name in dirnames if name not in SKIP_DIRS]
        for filename in filenames:
            candidate = Path(directory) / filename
            try:
                if _is_indexable(candidate):
                    yield candidate
            except OSError:
                continue


def chunk_file(path: Path, root: Path) -> list[tuple[str, int, int, str]]:
    try:
        text = path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return []
    relative = str(path.relative_to(root))
    lines = text.splitlines()
    chunks: list[tuple[str, int, int, str]] = []
    for start in range(0, len(lines), CHUNK_LINES):
        window = lines[start : start + CHUNK_LINES]
        body = "\n".join(window)[:MAX_CHUNK_CHARS]
        if not body.strip():
            continue
        chunks.append((relative, start + 1, start + len(window), body))
    return chunks


class CodeIndex:
    """SQLite-backed chunk index. Rebuilds only files whose mtime changed."""

    def __init__(self, database_path: str | Path) -> None:
        self.path = str(database_path)
        Path(self.path).parent.mkdir(parents=True, exist_ok=True)
        # The daemon serves one turn at a time but may be driven from a worker
        # thread, so the connection is shared behind a lock instead of being
        # bound to the thread that opened it.
        self._connection = sqlite3.connect(self.path, check_same_thread=False)
        self._lock = threading.Lock()
        self._connection.executescript(SCHEMA)
        self._connection.commit()

    def close(self) -> None:
        self._connection.close()

    def __enter__(self) -> "CodeIndex":
        return self

    def __exit__(self, *_exc: object) -> None:
        self.close()

    def build(self, root: str | Path) -> dict[str, int]:
        with self._lock:
            return self._build_locked(Path(root).resolve())

    def _build_locked(self, root_path: Path) -> dict[str, int]:
        known = {
            path: mtime
            for path, mtime in self._connection.execute("SELECT path, mtime FROM files")
        }
        indexed = 0
        skipped = 0
        removed = 0
        seen: set[str] = set()

        for file_path in iter_source_files(root_path):
            relative = str(file_path.relative_to(root_path))
            seen.add(relative)
            try:
                mtime = file_path.stat().st_mtime
            except OSError:
                continue
            if known.get(relative) == mtime:
                skipped += 1
                continue
            self._delete_file(relative)
            chunks = chunk_file(file_path, root_path)
            if chunks:
                self._connection.executemany(
                    "INSERT INTO chunks (path, start_line, end_line, body)"
                    " VALUES (?, ?, ?, ?)",
                    chunks,
                )
            self._connection.execute(
                "INSERT OR REPLACE INTO files (path, mtime) VALUES (?, ?)",
                (relative, mtime),
            )
            indexed += 1

        for stale in set(known) - seen:
            self._delete_file(stale)
            self._connection.execute("DELETE FROM files WHERE path = ?", (stale,))
            removed += 1

        self._connection.commit()
        return {"indexed": indexed, "skipped": skipped, "removed": removed}

    def _delete_file(self, relative: str) -> None:
        self._connection.execute("DELETE FROM chunks WHERE path = ?", (relative,))

    def search(self, query: str, limit: int = 8) -> list[Chunk]:
        terms = [term for term in re.findall(r"\w+", query) if len(term) > 1]
        if not terms:
            return []
        match = " OR ".join(f'"{term}"' for term in terms)
        try:
            with self._lock:
                rows = self._connection.execute(
                    """
                    SELECT path, start_line, end_line, body, bm25(chunks) AS score
                    FROM chunks
                    WHERE chunks MATCH ?
                    ORDER BY score
                    LIMIT ?
                    """,
                    (match, limit),
                ).fetchall()
        except sqlite3.OperationalError:
            return []

        if not rows:
            # FTS5 matches whole tokens, so `sidebar oli link` misses
            # `sidebarOliLink`. Fall back to a substring scan over the chunks.
            patterns = [f"%{term.lower()}%" for term in terms]
            clause = " OR ".join(
                ["lower(body) LIKE ?"] * len(patterns)
                + ["lower(path) LIKE ?"] * len(patterns)
            )
            with self._lock:
                rows = self._connection.execute(
                    f"""
                    SELECT path, start_line, end_line, body, 0.0 AS score
                    FROM chunks
                    WHERE {clause}
                    LIMIT ?
                    """,
                    (*patterns, *patterns, limit),
                ).fetchall()

        results: list[Chunk] = []
        for path, start, end, body, score in rows:
            boost = 0.0
            lowered = query.lower()
            if lowered in path.lower():
                boost += 1.5
            if any(term.lower() in path.lower() for term in terms):
                boost += 0.4
            # SQLite's bm25() is ~0 when a term appears in every document, which
            # is common in small repos, so term overlap keeps the ranking sane.
            lowered_body = body.lower()
            overlap = sum(1 for term in terms if term.lower() in lowered_body)
            boost += 0.25 * overlap
            preview = "\n".join(body.splitlines()[:4])
            results.append(
                Chunk(
                    path=path,
                    start_line=int(start),
                    end_line=int(end),
                    # bm25() is negative-is-better; flip so higher is better.
                    score=round(-float(score) + boost, 4),
                    preview=preview,
                )
            )
        results.sort(key=lambda chunk: chunk.score, reverse=True)
        return results

    def count(self) -> int:
        with self._lock:
            row = self._connection.execute("SELECT COUNT(*) FROM chunks").fetchone()
        return int(row[0]) if row else 0

    def file_count(self) -> int:
        with self._lock:
            row = self._connection.execute("SELECT COUNT(*) FROM files").fetchone()
        return int(row[0]) if row else 0


PYTHON_DEF = re.compile(
    r"^(?P<indent>\s*)(?:async\s+)?def\s+(?P<name>\w+)\s*\((?P<args>[^)]*)\)",
    re.MULTILINE,
)
PYTHON_CLASS = re.compile(r"^(?P<indent>\s*)class\s+(?P<name>\w+)", re.MULTILINE)
GENERIC_SYMBOL = re.compile(
    r"\b(?:function|class|interface|type|const|let|fn|pub fn|def|struct|enum|impl)"
    r"\s+(?P<name>[A-Za-z_]\w*)"
)


def symbols_in_file(path: Path, root: Path | None = None) -> list[Symbol]:
    """Python goes through `ast`; everything else through a signature regex."""
    try:
        source = path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return []
    display = str(path.relative_to(root)) if root else str(path)

    if path.suffix == ".py":
        try:
            tree = ast.parse(source)
        except SyntaxError:
            tree = None
        if tree is not None:
            found: list[Symbol] = []
            for node in ast.walk(tree):
                if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    arguments = ", ".join(
                        argument.arg for argument in node.args.args
                    )
                    found.append(
                        Symbol(
                            name=node.name,
                            kind="function",
                            path=display,
                            line=node.lineno,
                            signature=f"def {node.name}({arguments})",
                        )
                    )
                elif isinstance(node, ast.ClassDef):
                    found.append(
                        Symbol(
                            name=node.name,
                            kind="class",
                            path=display,
                            line=node.lineno,
                            signature=f"class {node.name}",
                        )
                    )
            return sorted(found, key=lambda symbol: symbol.line)

    found = []
    for match in GENERIC_SYMBOL.finditer(source):
        line = source.count("\n", 0, match.start()) + 1
        found.append(
            Symbol(
                name=match.group("name"),
                kind="declaration",
                path=display,
                line=line,
                signature=match.group(0).strip(),
            )
        )
    return found


def find_symbol(name: str, root: str | Path, limit: int = 5) -> list[Symbol]:
    root_path = Path(root)
    matches: list[Symbol] = []
    for file_path in iter_source_files(root_path):
        for symbol in symbols_in_file(file_path, root_path):
            if symbol.name == name:
                matches.append(symbol)
                if len(matches) >= limit:
                    return matches
    return matches
