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

## Scripting status

`scripts.entry` is where logic lives that a step chain cannot express. This build
ships the manifest, the hot-reload watcher, the hook list and the declarative
executor. It does **not** link the AngelScript runtime: `skills.list` reports the
VM state (`angelscript unavailable: ...`), and an entry point is never executed
silently. To wire a runtime, set `OLI_ANGELSCRIPT_DIR` to a directory containing
`libangelscript.so`; the host probes it by loading it, and still refuses to claim
a script ran until the `angelscript` binding feature is compiled in.

Declarative `[[tools]]` chains are unaffected: they run in every build.
