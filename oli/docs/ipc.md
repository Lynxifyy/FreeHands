# Oli wire protocol

One JSON object per line, UTF-8, maximum 4 MiB per frame. The same frames travel
over three transports:

| Transport | Used by | Flag |
|---|---|---|
| stdio | CLI → brain | `python3 -m oli_brain --stdio` |
| Unix socket | embedding, tests | `--socket <path>` |
| WebSocket | web UI (`src/api/oli-local/transport.ts`) | `oli --serve-ws 127.0.0.1:4173` |

## Browser → brain

```json
{"jsonrpc":"2.0","id":1,"method":"brain.handle_turn","params":{"text":"where is the sidebar link"}}
```

| Method | Params | Reply |
|---|---|---|
| `brain.handle_turn` | `{text}` | `{message, phase, awaiting_confirmation}` |
| `session.confirm` | `{patch_id}` | `{ok, output}` |
| `session.cancel` | `{}` | `{ok}` |
| `skills.list` | `{}` | `{skills: [{id, name, version, description, triggers, permissions, tools, enabled, hot_reload, scripting}]}` |
| `skills.reload` | `{}` | `{ok, skills}` |
| `index.build` | `{}` | `{indexed, skipped, removed}` |

## Brain → browser (notifications)

| Method | Params |
|---|---|
| `agent.phase` | `{phase, label, progress?}` |
| `agent.message` | `{role, text}` |
| `trace.event` | `{trace_id, tool, status, duration_ms, summary, output_preview}` |
| `agent.diff` | `{patch_id, path, diff, added, removed}` |
| `agent.error` | `{message}` |
| `agent.connected` | `{client_id, clients}` (bridge only) |

Phases, in order: `parsing → retrieving? → planning → executing → responding → idle`,
with `awaiting_confirmation` when a plan needs approval and `error` on failure.
Illegal transitions are refused by `PhaseMachine` rather than hidden.

## Brain → core (tool calls)

The brain never touches the disk. It asks the core to run a tool:

```json
{"jsonrpc":"2.0","id":1001,"method":"tool.invoke","params":{"tool":"read_file","args":{"path":"src/app.tsx"},"reason":"Read the file before proposing an edit"}}
```

The core answers `{ok, output, duration_ms, error}`. `output` is a JSON string:
`read_file` → `{path, content, start, end, total_lines}`, `search_text` →
`{matches:[{path,line,text}], paths}`, `patch_file` →
`{patch_id, path, diff, added, removed, applied}`.

A refusal (scope not granted, path outside the workspace, command not
allowlisted) is a normal reply with `ok: false`, so the brain can say why instead
of hanging.

## Errors

Standard JSON-RPC codes: `-32700` parse, `-32600` invalid request, `-32601`
unknown method, `-32602` invalid params, `-32603` internal.
