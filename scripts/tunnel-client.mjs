/**
 * MARS port-forward tunnel client (MARSOHS-1427).
 *
 * Runs directly inside Canvas's Electron main process and plays the same
 * role `doctl agents port-forward` plays at the terminal today: given a
 * session id and a remote port inside that session's sandbox, it dials
 * MARS's port-forward WebSocket tunnel and exposes the result as an
 * ordinary local TCP listener that pipes bytes bidirectionally. Anything
 * that connects to that local port gets a plain, single-hop connection to
 * whatever is listening on the guest port.
 *
 * v1 implementation: plain JS, no subprocess. Node's `net` module provides
 * the local TCP listener (the same tool `doctl`'s Go implementation and an
 * earlier Python port both used their own language's equivalent of); the
 * `ws` package provides the WebSocket client. Node's *built-in* `WebSocket`
 * global is not usable here — it deliberately mirrors the browser spec,
 * which does not allow attaching custom headers to a WebSocket handshake,
 * and this tunnel needs to attach `Authorization: Bearer <token>`. `ws`
 * isn't spec-constrained that way and supports it directly.
 *
 * This replaced an earlier prototype that ran the same logic as a spawned
 * Python subprocess (`uv run tools/mars_tunnel.py`). That version worked,
 * but running the tunnel logic in-process here removes an entire layer
 * that existed only to bridge two different languages: no subprocess to
 * spawn and supervise, no hand-rolled stdout readiness protocol, no
 * dependency on `uv` resolving a package at startup. See git history for
 * the Python version if it's ever useful for comparison.
 *
 * Multi-session note: this module starts one local listener per call, for
 * one (session, remote port) pair. Building a `session_id -> tunnel`
 * registry on top of this (port allocation, reuse, targeted teardown,
 * reconnect detection) is a separate, follow-on ticket — out of scope here.
 */

import { createServer } from "node:net";
import WebSocket from "ws";

import {
  DEFAULT_MARS_API_BASE_URL,
  SESSIONS_PATH,
  buildMarsUrl,
  encodeMarsId,
} from "./mars-api.mjs";

const REJECTION_BODY_MAX = 300;
/** A dial that never completes must not hold the local socket open forever. */
export const TUNNEL_CONNECT_TIMEOUT_MS = 15_000;

/**
 * Keep an idle upstream socket warm so intermediaries between here and
 * harness-api do not reap it.
 */
export const TUNNEL_PING_INTERVAL_MS = 30_000;

/**
 * Application close codes harness-api uses on the port-forward socket.
 * 4001 is terminal (the session is gone or the caller may not reach it);
 * 4002 means the sandbox woke but nothing accepted the connection on the
 * guest port; 4011 is a transient upstream failure.
 */
export const TUNNEL_CLOSE_SESSION_UNAVAILABLE = 4001;
export const TUNNEL_CLOSE_GUEST_DIAL_FAILED = 4002;
export const TUNNEL_CLOSE_UPSTREAM_ERROR = 4011;

/**
 * Opt-in multiplexing protocol. A server that echoes this subprotocol receives
 * every local connection as a stream on one WebSocket instead of one WebSocket
 * per TCP connection. Servers that do not echo it keep the original
 * one-socket-per-connection behavior.
 */
export const TUNNEL_MUX_PROTOCOL = "mars-port-forward-mux.v1";

const MUX_FRAME_OPEN = 1;
const MUX_FRAME_DATA = 2;
const MUX_FRAME_CLOSE = 3;
const MUX_FRAME_ERROR = 4;
const MUX_FRAME_HELLO = 5;
const MUX_HEADER_BYTES = 5;
const MUX_HELLO_PAYLOAD = Buffer.from("mars-mux/1");
const MUX_HANDSHAKE_TIMEOUT_MS = 1_500;

const RECORDED_CLOSE_CODES = new Set([
  TUNNEL_CLOSE_SESSION_UNAVAILABLE,
  TUNNEL_CLOSE_GUEST_DIAL_FAILED,
  TUNNEL_CLOSE_UPSTREAM_ERROR,
]);

function buildTunnelWsUrl(apiUrl, sessionId, remotePort) {
  const url = new URL(
    buildMarsUrl(
      apiUrl,
      `${SESSIONS_PATH}/${encodeMarsId(sessionId, "session id")}/port-forward/${remotePort}`,
    ),
  );
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`Unsupported API URL scheme: ${url.protocol}`);
  }
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.toString();
}

/**
 * Dial the MARS port-forward tunnel for one session/port pair and resolve
 * once the local listener is bound and accepting connections.
 *
 * @param {object} options
 * @param {string} options.sessionId MARS session id
 * @param {number} options.remotePort Port inside the guest sandbox
 * @param {string} [options.accessToken] Bearer token for the tunnel
 * @param {() => string | null} [options.getAccessToken] Read on every local
 *   connection instead of `accessToken`, so a rotated or revoked credential
 *   takes effect on the next dial. Returning null refuses the connection.
 * @param {string} [options.apiUrl] harness-api base URL (http(s)://...); translated to ws(s)://
 * @param {number} [options.localPort] Local port to listen on (0 lets the OS pick one)
 * @param {string} [options.address] Local bind address
 * @param {(message: string) => void} [options.log]
 * @param {number} [options.pingIntervalMs] Keepalive ping period for each upstream socket
 * @param {number} [options.connectTimeoutMs] Maximum time to establish each upstream socket
 * @param {boolean} [options.multiplex] Reuse one upstream WebSocket for all
 *   local connections when the server negotiates TUNNEL_MUX_PROTOCOL
 * @param {typeof WebSocket} [options.WebSocketImpl] Override for tests
 * @returns {Promise<{sessionId: string, remotePort: number, localPort: number, getLastUpstreamFailure: () => UpstreamFailure | null, stop: () => void}>}
 */
export async function startPortForwardTunnel({
  sessionId,
  remotePort,
  accessToken,
  getAccessToken,
  apiUrl = DEFAULT_MARS_API_BASE_URL,
  localPort = 0,
  address = "127.0.0.1",
  log = (message) => console.error(`[mars-tunnel] ${message}`),
  pingIntervalMs = TUNNEL_PING_INTERVAL_MS,
  connectTimeoutMs = TUNNEL_CONNECT_TIMEOUT_MS,
  multiplex = false,
  WebSocketImpl = WebSocket,
} = {}) {
  if (!sessionId) {
    throw new Error("sessionId is required");
  }
  if (!Number.isInteger(remotePort) || remotePort <= 0 || remotePort > 65535) {
    throw new Error(`Invalid remote port: ${remotePort}`);
  }
  if (!accessToken && typeof getAccessToken !== "function") {
    throw new Error("accessToken is required");
  }
  const readToken = getAccessToken ?? (() => accessToken);

  const wsUrl = buildTunnelWsUrl(apiUrl, sessionId, remotePort);
  const activeSockets = new Set();
  /**
   * Each local connection is its own upstream dial, so a failure never
   * reaches whoever is reading the local socket — they only see it close.
   * Keeping the most recent one lets callers explain why.
   *
   * @typedef {{ closeCode: number | null, httpStatus: number | null, message: string }} UpstreamFailure
   * @type {UpstreamFailure | null}
   */
  let lastUpstreamFailure = null;

  let muxEnabled = multiplex;
  /** @type {import("ws").WebSocket | null} */
  let muxSocket = null;
  let muxConnecting = null;
  let muxKeepalive = null;
  let nextMuxStreamId = 1;
  const muxStreams = new Map();
  const pendingMuxSockets = new Set();

  function encodeMuxFrame(type, streamId, payload = Buffer.alloc(0)) {
    const header = Buffer.alloc(MUX_HEADER_BYTES);
    header.writeUInt8(type, 0);
    header.writeUInt32BE(streamId >>> 0, 1);
    return Buffer.concat([header, payload]);
  }

  function failMuxStreams(message) {
    for (const stream of muxStreams.values()) {
      stream.socket.destroy();
    }
    muxStreams.clear();
    if (message) {
      lastUpstreamFailure = {
        closeCode: null,
        httpStatus: null,
        message,
      };
    }
  }

  function sendMuxFrame(type, streamId, payload) {
    if (!muxSocket || muxSocket.readyState !== WebSocketImpl.OPEN) return false;
    muxSocket.send(encodeMuxFrame(type, streamId, payload));
    return true;
  }

  function attachMuxSocket(ws) {
    muxSocket = ws;
    muxKeepalive = setInterval(() => {
      if (ws.readyState === WebSocketImpl.OPEN) ws.ping();
    }, pingIntervalMs);

    ws.on("message", (data) => {
      const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data);
      if (buffer.length < MUX_HEADER_BYTES) return;
      const type = buffer.readUInt8(0);
      const streamId = buffer.readUInt32BE(1);
      const payload = buffer.subarray(MUX_HEADER_BYTES);
      const stream = muxStreams.get(streamId);
      if (!stream) return;
      if (type === MUX_FRAME_DATA) {
        if (!stream.socket.write(payload)) {
          ws.pause();
          stream.socket.once("drain", () => ws.resume());
        }
        return;
      }
      if (type === MUX_FRAME_CLOSE) {
        muxStreams.delete(streamId);
        stream.socket.end();
        return;
      }
      if (type === MUX_FRAME_ERROR) {
        muxStreams.delete(streamId);
        stream.socket.destroy();
      }
    });

    ws.on("close", (code, reason) => {
      clearInterval(muxKeepalive);
      muxKeepalive = null;
      muxSocket = null;
      if (RECORDED_CLOSE_CODES.has(code)) {
        lastUpstreamFailure = {
          closeCode: code,
          httpStatus: null,
          message: reason?.toString() ?? "",
        };
      }
      failMuxStreams(null);
    });
    ws.on("error", (err) => {
      log(`multiplexed tunnel error: ${err.message}`);
    });
  }

  /**
   * Resolve with the shared socket, or null when the server did not negotiate
   * multiplexing and callers should fall back to a dedicated connection.
   */
  function ensureMuxSocket() {
    if (!muxEnabled) return Promise.resolve(null);
    if (muxSocket && muxSocket.readyState === WebSocketImpl.OPEN) {
      return Promise.resolve(muxSocket);
    }
    if (muxConnecting) return muxConnecting;

    const token = readToken();
    if (!token) {
      lastUpstreamFailure = {
        closeCode: null,
        httpStatus: 401,
        message: "Not signed in to DigitalOcean.",
      };
      return Promise.resolve(null);
    }

    muxConnecting = new Promise((resolve, reject) => {
      const ws = new WebSocketImpl(wsUrl, TUNNEL_MUX_PROTOCOL, {
        headers: { Authorization: `Bearer ${token}` },
      });
      let settled = false;
      const settle = (value, error) => {
        if (settled) return;
        settled = true;
        muxConnecting = null;
        if (error) reject(error);
        else resolve(value);
      };
      const timer = setTimeout(() => {
        lastUpstreamFailure = {
          closeCode: null,
          httpStatus: null,
          message: "Tunnel connection timed out.",
        };
        ws.terminate();
        settle(null);
      }, connectTimeoutMs);

      ws.on("unexpected-response", (_req, res) => {
        clearTimeout(timer);
        let body = "";
        res.on("data", (chunk) => {
          body += chunk.toString();
        });
        res.on("end", () => {
          const message = body.trim().slice(0, REJECTION_BODY_MAX);
          lastUpstreamFailure = {
            closeCode: null,
            httpStatus: res.statusCode ?? null,
            message,
          };
          log(
            `server rejected multiplexed tunnel (${res.statusCode} ${res.statusMessage}): ${message}`,
          );
          // 400/426 mean "I do not speak that subprotocol"; fall back. Any
          // other status is an authentication or routing failure that a
          // per-connection dial would hit too.
          if (res.statusCode === 400 || res.statusCode === 426) {
            muxEnabled = false;
            settle(null);
          } else {
            settle(null, new Error(message || "tunnel rejected"));
          }
        });
      });

      let handshakeTimer = null;
      const failHandshake = () => {
        if (settled) return;
        log("multiplex handshake timed out; falling back");
        clearTimeout(handshakeTimer);
        muxEnabled = false;
        ws.close();
        settle(null);
      };
      const onHandshakeMessage = (data) => {
        const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data);
        if (buffer.length < MUX_HEADER_BYTES) return;
        if (buffer.readUInt8(0) !== MUX_FRAME_HELLO) return;
        if (!buffer.subarray(MUX_HEADER_BYTES).equals(MUX_HELLO_PAYLOAD)) {
          failHandshake();
          return;
        }
        ws.off("message", onHandshakeMessage);
        clearTimeout(handshakeTimer);
        attachMuxSocket(ws);
        settle(ws);
      };

      ws.on("open", () => {
        clearTimeout(timer);
        if (ws.protocol !== TUNNEL_MUX_PROTOCOL) {
          log(
            `multiplex protocol not negotiated (${ws.protocol || "none"}); falling back`,
          );
          muxEnabled = false;
          ws.close();
          settle(null);
          return;
        }
        ws.send(encodeMuxFrame(MUX_FRAME_HELLO, 0, MUX_HELLO_PAYLOAD));
        ws.on("message", onHandshakeMessage);
        handshakeTimer = setTimeout(failHandshake, MUX_HANDSHAKE_TIMEOUT_MS);
      });
      ws.on("close", () => {
        clearTimeout(timer);
        clearTimeout(handshakeTimer);
        settle(null);
      });
      ws.on("error", (err) => {
        clearTimeout(timer);
        settle(null, err);
      });
    });
    return muxConnecting;
  }

  function bridgeMuxConnection(localSocket) {
    localSocket.pause();
    pendingMuxSockets.add(localSocket);

    ensureMuxSocket()
      .then((ws) => {
        pendingMuxSockets.delete(localSocket);
        if (!ws) {
          log("multiplex unavailable; using a dedicated connection");
          // Multiplexing unavailable: use the original one-socket-per-
          // connection path so behavior is unchanged.
          bridgeLegacy(localSocket);
          return;
        }
        if (localSocket.destroyed) return;

        const streamId = nextMuxStreamId;
        nextMuxStreamId =
          nextMuxStreamId >= 0xffffffff ? 1 : nextMuxStreamId + 1;
        muxStreams.set(streamId, { socket: localSocket });
        sendMuxFrame(MUX_FRAME_OPEN, streamId);

        localSocket.on("data", (chunk) => {
          localSocket.pause();
          if (!muxSocket || muxSocket.readyState !== WebSocketImpl.OPEN) {
            localSocket.destroy();
            return;
          }
          muxSocket.send(
            encodeMuxFrame(MUX_FRAME_DATA, streamId, chunk),
            (err) => {
              if (err) {
                log(`multiplexed local->ws send failed: ${err.message}`);
                localSocket.destroy();
                return;
              }
              localSocket.resume();
            },
          );
        });
        localSocket.on("close", () => {
          muxStreams.delete(streamId);
          sendMuxFrame(MUX_FRAME_CLOSE, streamId);
        });
        localSocket.on("error", () => {
          muxStreams.delete(streamId);
          sendMuxFrame(MUX_FRAME_CLOSE, streamId);
        });
        localSocket.resume();
      })
      .catch((err) => {
        pendingMuxSockets.delete(localSocket);
        log(`multiplexed tunnel dial failed: ${err.message}`);
        localSocket.destroy();
      });
  }

  function bridgeConnection(localSocket) {
    activeSockets.add(localSocket);
    localSocket.once("close", () => activeSockets.delete(localSocket));
    if (muxEnabled) {
      bridgeMuxConnection(localSocket);
      return;
    }
    bridgeLegacy(localSocket);
  }

  function bridgeLegacy(localSocket) {
    // Hold the local stream until the upstream handshake finishes; otherwise
    // a client that writes immediately would emit data before the handler is
    // attached and lose those bytes.
    localSocket.pause();
    const token = readToken();
    if (!token) {
      lastUpstreamFailure = {
        closeCode: null,
        httpStatus: 401,
        message: "Not signed in to DigitalOcean.",
      };
      localSocket.end();
      return;
    }

    const ws = new WebSocketImpl(wsUrl, {
      headers: { Authorization: `Bearer ${token}` },
    });
    let rejected = false;
    const connectTimer = setTimeout(() => {
      if (ws.readyState !== WebSocketImpl.CONNECTING) return;
      lastUpstreamFailure = {
        closeCode: null,
        httpStatus: null,
        message: "Tunnel connection timed out.",
      };
      log("tunnel dial timed out");
      ws.terminate();
      localSocket.end();
    }, connectTimeoutMs);

    // Fires when the server answers the handshake with a non-101 status
    // (e.g. a rejected/invalid token) — doctl's equivalent is
    // serverRejection() reading the same kind of response.
    ws.on("unexpected-response", (_req, res) => {
      rejected = true;
      let body = "";
      res.on("data", (chunk) => {
        body += chunk.toString();
      });
      res.on("end", () => {
        const message = body.trim().slice(0, REJECTION_BODY_MAX);
        lastUpstreamFailure = {
          closeCode: null,
          httpStatus: res.statusCode ?? null,
          message,
        };
        log(
          `server rejected tunnel (${res.statusCode} ${res.statusMessage}): ${message}`,
        );
        localSocket.end();
      });
    });

    // Flow control: one in-flight chunk at a time per direction (pause the
    // source until the sink reports it drained), so a fast producer and a
    // slow consumer on either side can't make this process buffer an
    // unbounded amount of the stream in memory.
    let keepalive = null;
    ws.on("open", () => {
      clearTimeout(connectTimer);
      lastUpstreamFailure = null;
      keepalive = setInterval(() => {
        if (ws.readyState === WebSocketImpl.OPEN) ws.ping();
      }, pingIntervalMs);
      localSocket.on("data", (chunk) => {
        localSocket.pause();
        ws.send(chunk, (err) => {
          if (err) {
            log(`local->ws send failed: ${err.message}`);
          }
          // Always resume: returning on error left the local socket paused
          // forever, deadlocking the tunnel.
          localSocket.resume();
        });
      });

      ws.on("message", (data) => {
        if (!localSocket.write(data)) {
          ws.pause();
          localSocket.once("drain", () => ws.resume());
        }
      });
      localSocket.resume();
    });

    ws.on("close", (code, reason) => {
      clearTimeout(connectTimer);
      clearInterval(keepalive);
      if (RECORDED_CLOSE_CODES.has(code)) {
        lastUpstreamFailure = {
          closeCode: code,
          httpStatus: null,
          message: reason?.toString() ?? "",
        };
      }
      localSocket.end();
    });
    ws.on("error", (err) => {
      // 'unexpected-response' already logged the rejection and its message;
      // 'ws' also emits a generic error for the same failure, which would
      // otherwise be a duplicate, less useful log line.
      if (!rejected) {
        log(`tunnel dial failed: ${err.message}`);
      }
    });

    localSocket.on("close", () => {
      if (
        ws.readyState === WebSocketImpl.OPEN ||
        ws.readyState === WebSocketImpl.CONNECTING
      ) {
        ws.close();
      }
    });
    localSocket.on("error", () => ws.close());
  }

  // allowHalfOpen: true — without it, Node auto-closes this socket's writable
  // side the instant the local client's FIN arrives, silently dropping any
  // response still in flight from the tunnel (e.g. a client that writes a
  // request and immediately half-closes while awaiting a reply). Closing is
  // instead driven explicitly by the ws "close" handler below.
  const server = createServer({ allowHalfOpen: true }, bridgeConnection);

  return new Promise((resolve, reject) => {
    function onListenError(err) {
      reject(err);
    }
    server.once("error", onListenError);
    server.listen(localPort, address, () => {
      server.off("error", onListenError);
      // Post-startup errors (e.g. a client resetting a connection mid-accept)
      // still need a handler or Node treats them as uncaught.
      server.on("error", (err) => log(`listener error: ${err.message}`));
      const boundPort = server.address().port;
      log(
        `forwarding ${address}:${boundPort} -> port ${remotePort} in session ${sessionId}`,
      );
      resolve({
        sessionId,
        remotePort,
        localPort: boundPort,
        getLastUpstreamFailure: () => lastUpstreamFailure,
        stop() {
          for (const socket of pendingMuxSockets) {
            socket.destroy();
          }
          pendingMuxSockets.clear();
          for (const stream of muxStreams.values()) {
            stream.socket.destroy();
          }
          muxStreams.clear();
          clearInterval(muxKeepalive);
          muxKeepalive = null;
          if (muxSocket) {
            muxSocket.close();
            muxSocket = null;
          }
          for (const socket of activeSockets) {
            socket.destroy();
          }
          server.close();
        },
      });
    });
  });
}
