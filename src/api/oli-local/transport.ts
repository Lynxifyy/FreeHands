import {
  OLI_RPC_METHODS,
  parseOliFrame,
  type JsonRpcRequest,
  type OliServerEvent,
} from "./protocol";

export type OliConnectionStatus = "connecting" | "connected" | "disconnected";

export interface OliTransportHandlers {
  onEvent: (event: OliServerEvent) => void;
  onStatus: (status: OliConnectionStatus) => void;
}

/**
 * Everything the /oli page needs from a brain. The WebSocket implementation
 * talks to `oli-core --serve-ws`; the demo engine in `use-oli-session`
 * implements the same interface so the page is usable with no daemon.
 */
export interface OliTransport {
  start: (handlers: OliTransportHandlers) => void;
  sendTurn: (text: string) => void;
  confirm: (patchId: string) => void;
  cancel: () => void;
  reloadSkills: () => void;
  close: () => void;
}

export interface OliWebSocketOptions {
  endpoint: string;
  /** Bearer token printed by the daemon; browsers cannot set WS headers. */
  token?: string;
  sessionId: string;
}

export const OLI_SESSION_ID = "sess_web";

function withToken(endpoint: string, token?: string): string {
  if (!token) return endpoint;
  const url = new URL(endpoint);
  url.searchParams.set("token", token);
  return url.toString();
}

/**
 * JSON-RPC 2.0 over WebSocket, the same messages the CLI speaks over its Unix
 * socket. Notifications carry no `id`; replies are matched by `id` and ignored
 * here because every interesting state change arrives as a notification.
 */
export function createWebSocketTransport({
  endpoint,
  token,
  sessionId,
}: OliWebSocketOptions): OliTransport {
  let socket: WebSocket | null = null;
  let nextId = 1;
  let handlers: OliTransportHandlers | null = null;

  const send = (method: string, params: unknown) => {
    if (socket?.readyState !== WebSocket.OPEN) return;
    const request: JsonRpcRequest<unknown> = {
      jsonrpc: "2.0",
      id: nextId,
      method,
      params,
    };
    nextId += 1;
    socket.send(JSON.stringify(request));
  };

  return {
    start(nextHandlers) {
      handlers = nextHandlers;
      handlers.onStatus("connecting");
      socket = new WebSocket(withToken(endpoint, token));
      socket.onopen = () => {
        handlers?.onStatus("connected");
        send(OLI_RPC_METHODS.listSkills, { session_id: sessionId });
      };
      socket.onmessage = (message: MessageEvent) => {
        if (typeof message.data !== "string") return;
        let decoded: unknown;
        try {
          decoded = JSON.parse(message.data);
        } catch {
          return;
        }
        const event = parseOliFrame(decoded);
        if (event) handlers?.onEvent(event);
      };
      socket.onerror = () => handlers?.onStatus("disconnected");
      socket.onclose = () => handlers?.onStatus("disconnected");
    },
    sendTurn(text) {
      send(OLI_RPC_METHODS.handleTurn, { session_id: sessionId, text });
    },
    confirm(patchId) {
      send(OLI_RPC_METHODS.confirm, {
        session_id: sessionId,
        patch_id: patchId,
      });
    },
    cancel() {
      send(OLI_RPC_METHODS.cancel, { session_id: sessionId });
    },
    reloadSkills() {
      send(OLI_RPC_METHODS.reloadSkills, { session_id: sessionId });
    },
    close() {
      socket?.close();
      socket = null;
    },
  };
}
