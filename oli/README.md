# Oli

A standalone, offline coding agent. No cloud, no API key, no model download:
the "intelligence" is a local NLP pipeline (tokeniser, hybrid intent classifier,
finite state dialogue manager, BM25 retrieval) plus a deterministic tool layer.
It runs as a CLI, as a 60 fps terminal UI, and as the engine behind the `/oli`
page in the web UI.

```
        ┌──────────────────────────────┐
        │ oli-tui      ratatui, 60 fps │
        │ oli-core     tools + gate    │
        │ oli_brain    intent + index  │
        └──────────────────────────────┘
```

## Layout

| Path | Language | Job |
|---|---|---|
| `crates/oli-ipc` | Rust | JSON-RPC 2.0 framing, shared by every layer |
| `crates/oli-core` | Rust | permission gate, tools, phase machine, brain supervisor, WebSocket bridge |
| `crates/oli-as-host` | Rust | `skill.toml` manifests, hot reload, declarative step chains, AngelScript probe |
| `crates/oli-tui` | Rust | terminal UI rendering and animation clock |
| `python/oli_brain` | Python | tokenising, intent classification, slots, dialogue FSM, SQLite FTS5 retrieval, templates |
| `skills/` | TOML + AngelScript | example skills |
| `docs/ipc.md` | | the wire contract |

Dependency direction is one-way: TUI → core → ipc, and core → brain over IPC.
The brain never touches the filesystem; every action it wants becomes a
`tool.invoke` the core may refuse.

## Run it

```bash
# once
python3 -m venv .venv && . .venv/bin/activate   # optional
pip install -r python/requirements.txt          # standard library only

# build (Rust 1.75+)
cargo build --release

# one question
./target/release/oli "where is the sidebar oli link"

# interactive
./target/release/oli

# the bridge the web UI talks to
./target/release/oli --serve-ws 127.0.0.1:4173
```

`--read-only` drops the write, commit and shell scopes. `--json` emits machine
readable event lines. `--skills <dir>` points at a different skill directory.

## What it actually does

| Request | Path |
|---|---|
| "where is X" | classify → slot fill → BM25 over the chunk index → cite file and lines |
| "read src/x.ts" | `read_file` through the jail, windowed to 400 lines |
| "explain deriveOliStatus" | AST/regex symbol lookup, then call sites |
| "git status" / "show the diff" | `git_status` / `git_diff` |
| "run the tests" | detects cargo / npm / pytest, runs it with a timeout |
| "fix the sidebar link" | proposes a patch, dry-run first, applies only on `yes` |
| "commit these changes" | shows the plan, commits only on `yes` |
| `/status` `/diff` `/index` `/memory` `/help` | direct commands |

Answers quote the lines they came from. When retrieval finds nothing, Oli says so
instead of inventing an explanation.

## Limits, stated plainly

- **It is not a language model.** It maps phrasing onto a fixed set of intents.
  Novel requests are reported as unrecognised rather than answered with a guess.
- **Patch generation is literal.** `patch_file` takes an exact `find`/`replace`
  pair or a unified diff. It will not synthesise a semantic edit from prose.
- **AngelScript is not linked in this build.** Manifests, hot reload, hooks and
  declarative `[[tools]]` chains all work; `scripts.entry` is reported as
  unavailable and never silently skipped. See `skills/README.md`.
- **Retrieval is lexical.** BM25 over 40-line chunks with a substring fallback;
  there are no embeddings.

## Tests

```bash
cargo test                     # 55 unit + 2 integration (spawns the real brain)
python3 -m unittest discover -s python/tests -t python
```

The integration tests in `crates/oli-core/tests/brain_e2e.rs` drive the real
Python process over the real framing, including a refusal from the permission
gate.
