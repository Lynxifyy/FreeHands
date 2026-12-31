import React from "react";
import { sendWebSocketAuth } from "#/utils/websocket-auth";
import { startHandshakeWatchdog } from "#/utils/websocket-handshake";

export interface WebSocketHookOptions {
  /**
   * Query params for the socket URL. Pass a function when a value must be
   * read at connect time rather than at render time — a resume cursor that
   * advances on every frame would otherwise re-render the owner per event.
   */
  queryParams?:
    | Record<string, string | boolean>
    | (() => Record<string, string | boolean>);
  sessionApiKey?: string | null;
  onOpen?: (event: Event) => void;
  onClose?: (event: CloseEvent) => void;
  onMessage?: (event: MessageEvent) => void;
  onError?: (event: Event) => void;
  reconnect?: {
    enabled?: boolean;
    maxAttempts?: number;
  };
}

// Reconnect backoff bounds: 1s, 2s, 4s, … capped at 30s.
const RECONNECT_BASE_DELAY_MS = 1_000;
const RECONNECT_MAX_DELAY_MS = 30_000;

export const useWebSocket = (url: string, options?: WebSocketHookOptions) => {
  const [isConnected, setIsConnected] = React.useState(false);
  const [error, setError] = React.useState<Error | null>(null);
  const [isReconnecting, setIsReconnecting] = React.useState(false);
  const [attemptCount, setAttemptCount] = React.useState(0);
  const wsRef = React.useRef<WebSocket | null>(null);
  const attemptCountRef = React.useRef(0);
  const reconnectTimeoutRef = React.useRef<NodeJS.Timeout | null>(null);
  const shouldReconnectRef = React.useRef(true); // Only set to false by disconnect()
  // Track which WebSocket instances are allowed to reconnect using a WeakSet
  const allowedToReconnectRef = React.useRef<WeakSet<WebSocket>>(new WeakSet());
  // A failing socket fires `error` and then `close`; remember which ones
  // already reported so consumers only see one onError per failure.
  const erroredRef = React.useRef<WeakSet<WebSocket>>(new WeakSet());

  // The session key often resolves a tick after the socket opens (the
  // conversation detail arrives after the route does). The server accepts the
  // handshake before authenticating, so an open-but-unauthenticated socket
  // silently drops every frame the client sends. Authenticate an already-open
  // socket as soon as the key appears; re-sending is harmless because the
  // server ignores auth control frames once authenticated.
  const authenticatedRef = React.useRef<{
    socket: WebSocket;
    key: string;
  } | null>(null);
  const authenticate = React.useCallback(
    (ws: WebSocket, key?: string | null) => {
      if (!key) return;
      const current = authenticatedRef.current;
      if (current?.socket === ws && current.key === key) return;
      try {
        sendWebSocketAuth(ws, key);
      } catch {
        // The socket started closing between the open event and this frame.
        // Leave it unauthenticated: the replacement socket authenticates on
        // its own open rather than being remembered as authenticated for a key
        // it never received.
        return;
      }
      authenticatedRef.current = { socket: ws, key };
    },
    [],
  );

  // Cancels the current socket's handshake watchdog. Held in a ref so teardown
  // (unmount, disconnect, replacement) can cancel it even when the socket never
  // opens or closes.
  const cancelHandshakeWatchdogRef = React.useRef<(() => void) | null>(null);
  const cancelPendingHandshakeWatchdog = React.useCallback(() => {
    cancelHandshakeWatchdogRef.current?.();
    cancelHandshakeWatchdogRef.current = null;
  }, []);
  React.useEffect(() => {
    const ws = wsRef.current;
    if (ws?.readyState !== WebSocket.OPEN) return;
    authenticate(ws, options?.sessionApiKey);
  }, [options?.sessionApiKey, isConnected, authenticate]);

  // Store options in a ref to avoid reconnecting when callbacks change
  const optionsRef = React.useRef(options);
  React.useEffect(() => {
    optionsRef.current = options;
  }, [options]);

  const connectWebSocket = React.useCallback(() => {
    // Build URL with query parameters if provided
    let wsUrl = url;
    const { queryParams } = optionsRef.current ?? {};
    if (queryParams) {
      const resolved =
        typeof queryParams === "function" ? queryParams() : queryParams;
      const stringParams = Object.entries(resolved).reduce(
        (acc, [key, value]) => {
          if (value !== undefined && value !== null) acc[key] = String(value);
          return acc;
        },
        {} as Record<string, string>,
      );
      const params = new URLSearchParams(stringParams);
      const separator = url.includes("?") ? "&" : "?";
      wsUrl = `${url}${separator}${params.toString()}`;
    }

    let ws: WebSocket;
    try {
      ws = new WebSocket(wsUrl);
    } catch (cause) {
      // `new WebSocket()` throws a SyntaxError for a malformed URL (a
      // conversation whose runtime URL is not known yet, for instance).
      // Retrying the same URL cannot succeed, and an uncaught throw here would
      // escape the reconnect timer, so report it and stop retrying.
      const failure = cause instanceof Error ? cause : new Error(String(cause));
      setError(failure);
      setIsConnected(false);
      setIsReconnecting(false);
      shouldReconnectRef.current = false;
      optionsRef.current?.onError?.(
        typeof ErrorEvent === "function"
          ? new ErrorEvent("error", {
              message: failure.message,
              error: failure,
            })
          : new Event("error"),
      );
      return;
    }
    wsRef.current = ws;
    // Mark this WebSocket instance as allowed to reconnect
    allowedToReconnectRef.current.add(ws);

    // Abort a socket stuck in CONNECTING so it can't hold Chrome's per-host
    // handshake lock indefinitely; its close flows into the reconnect path
    // below.
    const cancelWatchdog = startHandshakeWatchdog(ws);
    cancelHandshakeWatchdogRef.current = cancelWatchdog;
    const settleWatchdog = () => {
      cancelWatchdog();
      if (cancelHandshakeWatchdogRef.current === cancelWatchdog) {
        cancelHandshakeWatchdogRef.current = null;
      }
    };

    ws.onopen = (event) => {
      settleWatchdog();
      authenticate(ws, optionsRef.current?.sessionApiKey);
      setIsConnected(true);
      setError(null); // Clear any previous errors
      setIsReconnecting(false);
      attemptCountRef.current = 0; // Reset attempt count on successful connection
      setAttemptCount(0);
      optionsRef.current?.onOpen?.(event);
    };

    ws.onmessage = (event) => {
      // Deliberately no `lastMessage` state here: nothing reads it, and a
      // React state write per frame re-renders this hook's owner on every
      // streamed token. Consumers subscribe via `onMessage`.
      optionsRef.current?.onMessage?.(event);
    };

    ws.onclose = (event) => {
      settleWatchdog();
      // A replaced socket's close event arrives after the new socket is
      // already connecting/open. Ignore it completely: it must not reset the
      // live connection's state, schedule a reconnect, or notify consumers.
      const wasReplaced = wsRef.current !== null && wsRef.current !== ws;
      if (wasReplaced) {
        return;
      }
      // Check if this specific WebSocket instance is allowed to reconnect
      const canReconnect = allowedToReconnectRef.current.has(ws);
      setIsConnected(false);
      // 1000 is a normal closure; anything else is a connection failure.
      // Deliberate teardown removes the socket from the allowed set, so its
      // close code must not raise an error banner either.
      if (event.code !== 1000 && canReconnect) {
        setError(
          new Error(
            `WebSocket closed with code ${event.code}: ${event.reason || "Connection closed unexpectedly"}`,
          ),
        );
        // Deliberate teardown (disconnect/unmount/replacement) removes the
        // socket from the allowed set first; it must not raise an onError
        // banner. `error` also fires just before `close`, so only report once.
        if (canReconnect && !erroredRef.current.has(ws)) {
          optionsRef.current?.onError?.(event);
        }
      }
      optionsRef.current?.onClose?.(event);

      // Attempt reconnection if enabled and allowed
      // IMPORTANT: Only reconnect if this specific instance is allowed to reconnect
      const reconnectEnabled = optionsRef.current?.reconnect?.enabled ?? false;
      const maxAttempts =
        optionsRef.current?.reconnect?.maxAttempts ?? Infinity;

      if (
        reconnectEnabled &&
        canReconnect &&
        shouldReconnectRef.current &&
        attemptCountRef.current < maxAttempts
      ) {
        setIsReconnecting(true);
        attemptCountRef.current += 1;
        setAttemptCount(attemptCountRef.current);

        // Exponential backoff with up to 30% random jitter so parallel
        // sockets (main + planning) don't retry in lockstep and hammer an
        // already-struggling server every few seconds forever.
        const baseDelay = Math.min(
          RECONNECT_BASE_DELAY_MS * 2 ** (attemptCountRef.current - 1),
          RECONNECT_MAX_DELAY_MS,
        );
        const delay = baseDelay + Math.random() * baseDelay * 0.3;

        reconnectTimeoutRef.current = setTimeout(() => {
          connectWebSocket();
        }, delay);
      } else {
        setIsReconnecting(false);
      }
    };

    ws.onerror = (event) => {
      // Ignore errors from sockets we've deliberately replaced or closed —
      // aborting a mid-handshake socket fires `error`, and it must not
      // surface as a connection failure for the replacement socket.
      if (!allowedToReconnectRef.current.has(ws)) {
        return;
      }
      erroredRef.current.add(ws);
      setIsConnected(false);
      optionsRef.current?.onError?.(event);
    };
  }, [url, authenticate]);

  React.useEffect(() => {
    // Reset shouldReconnect flag and attempt count when creating a new connection
    shouldReconnectRef.current = true;
    attemptCountRef.current = 0;
    setAttemptCount(0);

    // Only attempt connection if we have a valid URL
    if (url && url.trim() !== "") {
      connectWebSocket();
    }

    return () => {
      // Disable reconnection on unmount to prevent reconnection attempts
      // This must be set BEFORE closing the socket, so the onclose handler sees it
      shouldReconnectRef.current = false;
      // Clear any pending reconnection timeouts
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
        reconnectTimeoutRef.current = null;
      }
      // Cancel the handshake watchdog so it cannot outlive the socket it
      // watches.
      cancelPendingHandshakeWatchdog();
      // Close the WebSocket connection
      if (wsRef.current) {
        const { readyState } = wsRef.current;
        // Remove this WebSocket from the allowed list BEFORE closing
        // so its onclose handler won't try to reconnect
        allowedToReconnectRef.current.delete(wsRef.current);
        // Only close if not already closed/closing
        if (
          readyState === WebSocket.CONNECTING ||
          readyState === WebSocket.OPEN
        ) {
          wsRef.current.close();
        }
        wsRef.current = null;
      }
    };
  }, [url, connectWebSocket, cancelPendingHandshakeWatchdog]);

  /**
   * Send one frame. Returns whether it was handed to an open socket, so a
   * caller can tell a dropped frame from a delivered one instead of assuming
   * success.
   */
  const sendMessage = React.useCallback(
    (data: string | Blob | BufferSource): boolean => {
      const ws = wsRef.current;
      if (ws?.readyState !== WebSocket.OPEN) return false;
      try {
        ws.send(data);
        return true;
      } catch {
        // The socket can close between the readyState check and send().
        return false;
      }
    },
    [],
  );

  const disconnect = React.useCallback(() => {
    shouldReconnectRef.current = false;
    setIsReconnecting(false);
    cancelPendingHandshakeWatchdog();
    if (reconnectTimeoutRef.current) {
      clearTimeout(reconnectTimeoutRef.current);
      reconnectTimeoutRef.current = null;
    }
    if (wsRef.current) {
      const ws = wsRef.current;
      wsRef.current = null;
      // Remove from allowed list before closing so the resulting non-1000
      // close is not reported as a connection failure.
      allowedToReconnectRef.current.delete(ws);
      // A normal-closure code keeps the intent explicit for anything that
      // inspects the close event.
      if (ws.readyState === WebSocket.OPEN) {
        ws.close(1000);
      } else if (ws.readyState === WebSocket.CONNECTING) {
        ws.close();
      }
    }
  }, [cancelPendingHandshakeWatchdog]);

  const reconnect = React.useCallback(() => {
    shouldReconnectRef.current = true;
    attemptCountRef.current = 0;
    setAttemptCount(0);
    setIsReconnecting(true);
    setError(null);
    cancelPendingHandshakeWatchdog();

    if (reconnectTimeoutRef.current) {
      clearTimeout(reconnectTimeoutRef.current);
      reconnectTimeoutRef.current = null;
    }

    if (wsRef.current) {
      const ws = wsRef.current;
      allowedToReconnectRef.current.delete(ws);
      wsRef.current = null;
      if (ws.readyState === WebSocket.OPEN) {
        ws.close(1000);
      } else if (ws.readyState === WebSocket.CONNECTING) {
        ws.close();
      }
    }

    // Match the effect's guard: `new WebSocket("?after_seq=...")` throws a
    // SyntaxError when the conversation has no runtime URL yet.
    if (url && url.trim() !== "") {
      connectWebSocket();
    } else {
      setIsReconnecting(false);
    }
  }, [connectWebSocket, url, cancelPendingHandshakeWatchdog]);

  return {
    isConnected,
    error,
    socket: wsRef.current,
    /** Live `WebSocket.readyState`; unlike React state it reflects a socket
     * the OS killed while the tab was backgrounded. */
    getReadyState: () => wsRef.current?.readyState ?? WebSocket.CLOSED,
    sendMessage,
    isReconnecting,
    attemptCount,
    disconnect,
    reconnect,
  };
};
