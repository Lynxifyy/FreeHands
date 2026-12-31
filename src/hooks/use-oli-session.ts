import React from "react";
import { useTranslation } from "react-i18next";
import {
  OLI_DEFAULT_ENDPOINT,
  OLI_ENDPOINT_STORAGE_KEY,
  OLI_HISTORY_LIMIT,
  OLI_MODE_STORAGE_KEY,
  OLI_TOKEN_STORAGE_KEY,
  type OliMode,
} from "#/constants/oli-local";
import { I18nKey } from "#/i18n/declaration";
import { buildDemoTimeline } from "#/api/oli-local/demo-engine";
import {
  OLI_ACTIVE_PHASES,
  type OliDiff,
  type OliMessageRole,
  type OliPhase,
  type OliServerEvent,
  type OliSkillSummary,
  type OliTrace,
} from "#/api/oli-local/protocol";
import {
  OLI_SESSION_ID,
  createWebSocketTransport,
  type OliConnectionStatus,
  type OliTransport,
} from "#/api/oli-local/transport";

export type OliDiffStatus = "pending" | "applied" | "discarded";

export type OliTimelineItem =
  | { id: string; kind: "message"; role: OliMessageRole; text: string }
  | { id: string; kind: "trace"; trace: OliTrace }
  | { id: string; kind: "diff"; diff: OliDiff; status: OliDiffStatus };

export interface OliSessionState {
  timeline: OliTimelineItem[];
  phase: OliPhase;
  phaseLabel: string;
  progress: number | null;
  connection: OliConnectionStatus;
  skills: OliSkillSummary[];
  mode: OliMode;
  history: string[];
  /** Set when the daemon reported a failure; cleared by the next turn. */
  error: string | null;
  /** Wall clock of the turn start, so the status strip can count elapsed time. */
  startedAt: number | null;
}

type Action =
  | { type: "submitted"; text: string }
  | { type: "event"; event: OliServerEvent }
  | { type: "connection"; status: OliConnectionStatus }
  | { type: "mode"; mode: OliMode }
  | { type: "diff"; patchId: string; status: OliDiffStatus }
  | { type: "clear" };

const IDLE_STATE: Omit<OliSessionState, "mode" | "history"> = {
  timeline: [],
  phase: "idle",
  phaseLabel: "",
  progress: null,
  connection: "disconnected",
  skills: [],
  error: null,
  startedAt: null,
};

let itemSequence = 0;
const nextId = (prefix: string) => {
  itemSequence += 1;
  return `${prefix}_${itemSequence}`;
};

const isActive = (phase: OliPhase) => OLI_ACTIVE_PHASES.includes(phase);

function appendEvent(
  state: OliSessionState,
  event: OliServerEvent,
): OliSessionState {
  switch (event.kind) {
    case "phase":
      return {
        ...state,
        phase: event.phase,
        phaseLabel: event.label,
        progress: event.progress ?? null,
        error: event.phase === "error" ? state.error : null,
        startedAt: event.phase === "idle" ? null : state.startedAt,
      };
    case "message":
      return {
        ...state,
        timeline: [
          ...state.timeline,
          {
            id: nextId("msg"),
            kind: "message",
            role: event.role,
            text: event.text,
          },
        ],
      };
    case "trace": {
      const existing = state.timeline.findIndex(
        (item) =>
          item.kind === "trace" && item.trace.traceId === event.trace.traceId,
      );
      if (existing >= 0) {
        const timeline = [...state.timeline];
        timeline[existing] = {
          id: timeline[existing].id,
          kind: "trace",
          trace: event.trace,
        };
        return { ...state, timeline };
      }
      return {
        ...state,
        timeline: [
          ...state.timeline,
          { id: nextId("trace"), kind: "trace", trace: event.trace },
        ],
      };
    }
    case "diff":
      return {
        ...state,
        timeline: [
          ...state.timeline,
          {
            id: nextId("diff"),
            kind: "diff",
            diff: event.diff,
            status: "pending",
          },
        ],
      };
    case "skills":
      return { ...state, skills: event.skills };
    case "error":
      return { ...state, error: event.message, phase: "error" };
    default:
      return state;
  }
}

function reducer(state: OliSessionState, action: Action): OliSessionState {
  switch (action.type) {
    case "submitted": {
      const text = action.text.trim();
      if (!text) return state;
      const history = [...state.history, text].slice(-OLI_HISTORY_LIMIT);
      return {
        ...state,
        history,
        error: null,
        phase: "parsing",
        phaseLabel: "",
        progress: null,
        startedAt: Date.now(),
        timeline: [
          ...state.timeline,
          { id: nextId("msg"), kind: "message", role: "user", text },
        ],
      };
    }
    case "event":
      return appendEvent(state, action.event);
    case "connection":
      return { ...state, connection: action.status };
    case "mode":
      return {
        ...state,
        mode: action.mode,
        connection: action.mode === "local" ? "connecting" : "disconnected",
        phase: "idle",
        phaseLabel: "",
        progress: null,
        startedAt: null,
      };
    case "diff":
      return {
        ...state,
        timeline: state.timeline.map((item) =>
          item.kind === "diff" && item.diff.patchId === action.patchId
            ? { ...item, status: action.status }
            : item,
        ),
      };
    case "clear":
      return {
        ...state,
        timeline: [],
        phase: "idle",
        phaseLabel: "",
        progress: null,
        error: null,
        startedAt: null,
      };
    default:
      return state;
  }
}

function readStoredMode(): OliMode {
  if (typeof window === "undefined") return "demo";
  const stored = window.localStorage.getItem(OLI_MODE_STORAGE_KEY);
  return stored === "local" || stored === "backend" || stored === "demo"
    ? stored
    : "demo";
}

function readStoredEndpoint(): string {
  if (typeof window === "undefined") return OLI_DEFAULT_ENDPOINT;
  return (
    window.localStorage.getItem(OLI_ENDPOINT_STORAGE_KEY) ??
    OLI_DEFAULT_ENDPOINT
  );
}

function readStoredToken(): string | undefined {
  if (typeof window === "undefined") return undefined;
  return window.localStorage.getItem(OLI_TOKEN_STORAGE_KEY) ?? undefined;
}

export interface UseOliSessionResult {
  state: OliSessionState;
  submit: (text: string) => void;
  cancel: () => void;
  confirmPatch: (patchId: string) => void;
  discardPatch: (patchId: string) => void;
  reloadSkills: () => void;
  setMode: (mode: OliMode) => void;
  setEndpoint: (endpoint: string) => void;
  clear: () => void;
  endpoint: string;
  busy: boolean;
}

/**
 * Owns the /oli conversation: transcript, phase machine, skills and the
 * transport. The daemon drives the phase machine over the wire; the demo engine
 * replays the same events locally, so both render identically.
 */
export function useOliSession(): UseOliSessionResult {
  const { t } = useTranslation("openhands");
  const [state, dispatch] = React.useReducer(reducer, undefined, () => {
    const mode = readStoredMode();
    return {
      ...IDLE_STATE,
      mode,
      history: [],
      connection:
        mode === "local" ? ("connecting" as const) : ("disconnected" as const),
    };
  });
  const [endpoint, setEndpointState] = React.useState(readStoredEndpoint);
  const transportRef = React.useRef<OliTransport | null>(null);
  const demoTimersRef = React.useRef<ReturnType<typeof setTimeout>[]>([]);

  const clearDemoTimers = React.useCallback(() => {
    demoTimersRef.current.forEach(clearTimeout);
    demoTimersRef.current = [];
  }, []);

  React.useEffect(() => {
    if (state.mode !== "local") {
      transportRef.current?.close();
      transportRef.current = null;
      return undefined;
    }
    const transport = createWebSocketTransport({
      endpoint,
      token: readStoredToken(),
      sessionId: OLI_SESSION_ID,
    });
    transportRef.current = transport;
    transport.start({
      onEvent: (event) => dispatch({ type: "event", event }),
      onStatus: (status) => dispatch({ type: "connection", status }),
    });
    return () => {
      transport.close();
      transportRef.current = null;
    };
  }, [state.mode, endpoint]);

  React.useEffect(() => () => clearDemoTimers(), [clearDemoTimers]);

  const runDemo = React.useCallback(
    (text: string) => {
      clearDemoTimers();
      let elapsed = 0;
      const steps = buildDemoTimeline(text, (key, vars) =>
        t(key, vars as Record<string, string | number>),
      );
      for (const step of steps) {
        elapsed += step.delayMs;
        const timer = setTimeout(() => {
          dispatch({ type: "event", event: step.event });
        }, elapsed);
        demoTimersRef.current.push(timer);
      }
    },
    [clearDemoTimers, t],
  );

  const submit = React.useCallback(
    (text: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      dispatch({ type: "submitted", text: trimmed });
      if (state.mode === "demo") {
        runDemo(trimmed);
      } else if (state.mode === "local") {
        transportRef.current?.sendTurn(trimmed);
      }
    },
    [runDemo, state.mode],
  );

  const cancel = React.useCallback(() => {
    clearDemoTimers();
    transportRef.current?.cancel();
    dispatch({
      type: "event",
      event: { kind: "phase", phase: "idle", label: "" },
    });
  }, [clearDemoTimers]);

  const confirmPatch = React.useCallback((patchId: string) => {
    transportRef.current?.confirm(patchId);
    dispatch({ type: "diff", patchId, status: "applied" });
  }, []);

  const discardPatch = React.useCallback((patchId: string) => {
    dispatch({ type: "diff", patchId, status: "discarded" });
  }, []);

  const reloadSkills = React.useCallback(() => {
    if (state.mode === "local") {
      transportRef.current?.reloadSkills();
      return;
    }
    dispatch({
      type: "event",
      event: {
        kind: "message",
        role: "system",
        text: t(I18nKey.OLI$SKILLS_DEMO_ONLY),
      },
    });
  }, [state.mode, t]);

  const setMode = React.useCallback((mode: OliMode) => {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(OLI_MODE_STORAGE_KEY, mode);
    }
    dispatch({ type: "mode", mode });
  }, []);

  const setEndpoint = React.useCallback((next: string) => {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(OLI_ENDPOINT_STORAGE_KEY, next);
    }
    setEndpointState(next);
  }, []);

  const clear = React.useCallback(() => {
    clearDemoTimers();
    dispatch({ type: "clear" });
  }, [clearDemoTimers]);

  return {
    state,
    submit,
    cancel,
    confirmPatch,
    discardPatch,
    reloadSkills,
    setMode,
    setEndpoint,
    clear,
    endpoint,
    busy: isActive(state.phase) || state.phase === "awaiting_confirmation",
  };
}
