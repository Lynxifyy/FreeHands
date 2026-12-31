# Oli skills

A skill is a directory with a `skill.toml`. The manifest is the source of truth
for identity, permissions, triggers and tools; `[scripts]` names the AngelScript
entry point and `[[tools]]` declares a step chain that runs with or without a VM.

```
skills/repo-triage/
├── skill.toml     # required
└── triage.as      # optional AngelScript entry (see "Scripting status")
```

## Manifest

```toml
[skill]
id = "repo-triage"          # letters, digits, - and _
name = "Repository triage"
version = "0.1.0"           # MAJOR.MINOR
description = "One line for the UI"
triggers = ["triage", "who owns"]   # lowercase substrings of the request
permissions = ["fs:read"]   # fs:read | fs:write | git:read | git:write | shell:exec

[scripts]
entry = "triage.as"         # must end in .as
hot_reload = true           # re-read the manifest when its mtime moves
hooks = ["on_load", "on_turn"]

[[tools]]
name = "locate"
steps = [
  { tool = "search_text", args = { query = "${query}", limit = 5 } },
  { tool = "read_file", args = { path = "${steps.search_text.paths.0}" } },
]
```

### Interpolation

`"${name}"` is replaced by the whole value (numbers and arrays stay typed).
Available names:

- the turn's arguments: `query`, `path`, `symbol`, `ref`, `message`, `instruction`
- earlier results: `steps.<tool>.<field>` and `steps.<index>.<field>`

A missing name is an error, never an empty string, so a broken step fails loudly
instead of running with a literal `${...}` argument.

## Permissions

A skill can only use what the session granted. `oli` starts with
`fs:read`, `fs:write`, `git:read`, `git:write`, `shell:exec`; `--read-only`
removes the write and shell scopes, and no manifest can add them back.

## Scripting

`scripts.entry` is where logic lives that a step chain cannot express. The engine
is compiled into `oli-as-host` (AngelScript 2.38.0), so an entry point really
runs: `skills.list` reports `angelscript 2.38.0 (embedded)`, and a script that
fails to compile fails the invocation instead of falling back silently.

### Contract

```angelscript
string on_tool(const string &in tool, const string &in args_json)
```

The host passes the tool name and the caller's arguments as JSON, and expects the
result as a string; anything that parses as JSON is returned to the caller as
JSON, otherwise as a string. Logs the script emits come back next to the value
under `script_logs`.

### Bound globals

| Function | Use |
|---|---|
| `string invoke_tool(tool, args_json)` | Run a declared tool. The permission gate is asked first; a refusal comes back as an error string the script can inspect. |
| `void log(level, message)` | Attach a line to `script_logs` (`info`, `warn`, `error`). |
| `string get_ctx(key)` | Read `skill`, `tool`, `entry` or `directory`. |
| `string json_escape(text)` | Escape a value before building a JSON argument. |
| `string json_field(json, key)` | Read a flat string field out of the arguments. |

### Budgets

Every run is bounded by `ScriptBudget` (line count and wall clock), enforced from
the engine's line callback, so a `while (true)` is aborted with
`script exceeded its line budget` instead of hanging the host.

Declarative `[[tools]]` chains are the fallback: they run when a skill has no
`scripts.entry`, when the entry file is missing, or when the host was built
without an engine.
