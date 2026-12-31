/**
 * Wire protocol shared with the standalone `oli-core` daemon.
 *
 * The CLI, the Python brain and this page all speak the same JSON-RPC 2.0
 * messages, so a phase or trace rendered here is the exact frame the terminal
 * renders. `oli/docs/ipc.md` is the normative copy of this file; keep them in
 * step.
 */

/** Visible thinking phases. `idle` is the resting state, never a running one. */
export const OLI_PHASES = [
  "idle",
  "parsing",
  "retrieving",
  "planning",
  "executing",
  "responding",
  "awaiting_confirmation",
  "error",
] as const;

export type OliPhase = (typeof OLI_PHASES)[number];

/** Phases that mean "work is in flight right now". */
export const OLI_ACTIVE_PHASES: readonly OliPhase[] = [
  "parsing",
  "retrieving",
  "planning",
  "executing",
  "responding",
];

export type OliTraceStatus = "running" | "ok" | "error" | "denied";

export interface OliTrace {
  traceId: string;
  tool: string;
  status: OliTraceStatus;
  durationMs: number;
  summary: string;
  outputPreview?: string;
}

export interface OliDiff {
  patchId: string;
  path: string;
  diff: string;
  added: number;
  removed: number;
}

export interface OliSkillSummary {
  id: string;
  name: string;
  version: string;
  triggers: string[];
  enabled: boolean;
}

export type OliMessageRole = "user" | "assistant" | "system";

export type OliServerEvent =
  | { kind: "phase"; phase: OliPhase; label: string; progress?: number }
  | { kind: "trace"; trace: OliTrace }
  | { kind: "message"; role: OliMessageRole; text: string }
  | { kind: "diff"; diff: OliDiff }
  | { kind: "skills"; skills: OliSkillSummary[] }
  | { kind: "error"; message: string };

/** Notification methods the daemon sends unprompted. */
export const OLI_NOTIFICATIONS = {
  phase: "agent.phase",
  trace: "trace.event",
  message: "agent.message",
  diff: "agent.diff",
  skills: "skills.list.result",
  error: "agent.error",
} as const;

/** Request methods this page may call. */
export const OLI_RPC_METHODS = {
  handleTurn: "brain.handle_turn",
  confirm: "session.confirm",
  cancel: "session.cancel",
  listSkills: "skills.list",
  reloadSkills: "skills.reload",
  buildIndex: "index.build",
} as const;

export interface JsonRpcRequest<TParams> {
  jsonrpc: "2.0";
  id: number;
  method: string;
  params: TParams;
}

export interface JsonRpcNotification<TParams> {
  jsonrpc: "2.0";
  method: string;
  params: TParams;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: number;
  result?: unknown;
  error?: { code: number; message: string };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const asString = (value: unknown): string | null =>
  typeof value === "string" ? value : null;

const asNumber = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

const isPhase = (value: unknown): value is OliPhase =>
  typeof value === "string" &&
  (OLI_PHASES as readonly string[]).includes(value);

const isTraceStatus = (value: unknown): value is OliTraceStatus =>
  value === "running" ||
  value === "ok" ||
  value === "error" ||
  value === "denied";

function parseTrace(params: Record<string, unknown>): OliTrace | null {
  const traceId = asString(params.trace_id);
  const tool = asString(params.tool);
  const status = params.status;
  if (!traceId || !tool || !isTraceStatus(status)) return null;
  return {
    traceId,
    tool,
    status,
    durationMs: asNumber(params.duration_ms) ?? 0,
    summary: asString(params.summary) ?? "",
    outputPreview: asString(params.output_preview) ?? undefined,
  };
}

function parseDiff(params: Record<string, unknown>): OliDiff | null {
  const patchId = asString(params.patch_id);
  const path = asString(params.path);
  const diff = asString(params.diff);
  if (!patchId || !path || diff === null) return null;
  return {
    patchId,
    path,
    diff,
    added: asNumber(params.added) ?? 0,
    removed: asNumber(params.removed) ?? 0,
  };
}

function parseSkills(
  params: Record<string, unknown>,
): OliSkillSummary[] | null {
  const raw = params.skills;
  if (!Array.isArray(raw)) return null;
  const skills: OliSkillSummary[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    const id = asString(entry.id);
    if (!id) continue;
    const triggers = Array.isArray(entry.triggers)
      ? entry.triggers.filter(
          (trigger): trigger is string => typeof trigger === "string",
        )
      : [];
    skills.push({
      id,
      name: asString(entry.name) ?? id,
      version: asString(entry.version) ?? "",
      triggers,
      enabled: entry.enabled !== false,
    });
  }
  return skills;
}

/**
 * Turn one decoded frame into a typed event, or `null` for anything that does
 * not match the schema. Unknown methods are ignored on purpose: the daemon may
 * add notifications this page does not render yet.
 */
export function parseOliFrame(raw: unknown): OliServerEvent | null {
  if (!isRecord(raw)) return null;
  const method = asString(raw.method);
  const params = raw.params;
  if (!method || !isRecord(params)) return null;

  switch (method) {
    case OLI_NOTIFICATIONS.phase: {
      const phase = params.phase;
      if (!isPhase(phase)) return null;
      return {
        kind: "phase",
        phase,
        label: asString(params.label) ?? "",
        progress: asNumber(params.progress) ?? undefined,
      };
    }
    case OLI_NOTIFICATIONS.trace: {
      const trace = parseTrace(params);
      return trace ? { kind: "trace", trace } : null;
    }
    case OLI_NOTIFICATIONS.message: {
      const text = asString(params.text);
      const role = params.role;
      if (text === null) return null;
      if (role !== "user" && role !== "assistant" && role !== "system") {
        return null;
      }
      return { kind: "message", role, text };
    }
    case OLI_NOTIFICATIONS.diff: {
      const diff = parseDiff(params);
      return diff ? { kind: "diff", diff } : null;
    }
    case OLI_NOTIFICATIONS.skills: {
      const skills = parseSkills(params);
      return skills ? { kind: "skills", skills } : null;
    }
    case OLI_NOTIFICATIONS.error:
      return {
        kind: "error",
        message: asString(params.message) ?? "",
      };
    default:
      return null;
  }
}
