import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useWebSocket } from "./use-websocket";

class FakeWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: FakeWebSocket[] = [];

  readyState = FakeWebSocket.CONNECTING;
  sent: string[] = [];
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;

  constructor(readonly url: string) {
    FakeWebSocket.instances.push(this);
  }

  send(data: string) {
    this.sent.push(data);
  }

  close() {
    this.readyState = FakeWebSocket.CLOSED;
  }

  open() {
    this.readyState = FakeWebSocket.OPEN;
    this.onopen?.(new Event("open"));
  }
}

describe("useWebSocket authentication", () => {
  beforeEach(() => {
    FakeWebSocket.instances = [];
    vi.stubGlobal("WebSocket", FakeWebSocket);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("authenticates a socket that opened before the session key arrived", () => {
    const { rerender } = renderHook(
      ({ sessionApiKey }: { sessionApiKey?: string }) =>
        useWebSocket("ws://localhost/sockets/session/1", {
          sessionApiKey,
          reconnect: { enabled: false },
        }),
      { initialProps: { sessionApiKey: undefined as string | undefined } },
    );

    const socket = FakeWebSocket.instances[0];
    act(() => socket.open());
    expect(socket.sent).toEqual([]);

    rerender({ sessionApiKey: "session-key" });
    expect(socket.sent.map((frame) => JSON.parse(frame))).toEqual([
      { type: "auth", session_api_key: "session-key" },
    ]);
  });

  it("authenticates on open when the key is already known", () => {
    renderHook(() =>
      useWebSocket("ws://localhost/sockets/session/1", {
        sessionApiKey: "session-key",
        reconnect: { enabled: false },
      }),
    );

    const socket = FakeWebSocket.instances[0];
    act(() => socket.open());
    expect(socket.sent.map((frame) => JSON.parse(frame))).toEqual([
      { type: "auth", session_api_key: "session-key" },
    ]);
  });

  it("re-authenticates a reconnected socket", () => {
    const { result } = renderHook(() =>
      useWebSocket("ws://localhost/sockets/session/1", {
        sessionApiKey: "session-key",
        reconnect: { enabled: false },
      }),
    );

    act(() => FakeWebSocket.instances[0].open());
    act(() => result.current.reconnect());

    const reconnected = FakeWebSocket.instances[1];
    act(() => reconnected.open());
    expect(reconnected.sent.map((frame) => JSON.parse(frame))).toEqual([
      { type: "auth", session_api_key: "session-key" },
    ]);
  });
});
