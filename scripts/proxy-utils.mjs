import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { createProxyServer } from "httpxy";

import { createLogger } from "./console-logger.mjs";

/** Generic proxy helpers log under "proxy"; routers take the caller's label. */
const log = createLogger("proxy");

const DEFAULT_PROXY_TIMEOUT_MS = 120_000;
const SERVER_INFO_PATH = "/server_info";
const BENIGN_SOCKET_ERRORS = new Set([
  "ECONNRESET",
  "EPIPE",
  "ECONNABORTED",
  "ERR_STREAM_PREMATURE_CLOSE",
]);

const FORWARDED_HEADER = /^(?:forwarded|x-forwarded-)/i;

function sanitizeForwardedHeaders(headers, backend) {
  const sanitized = {};
  for (const [name, value] of Object.entries(headers)) {
    if (!FORWARDED_HEADER.test(name)) sanitized[name] = value;
  }
  sanitized.host = `${backend.hostname}:${backend.port}`;
  return sanitized;
}

export function matchesPathPrefix(url, prefix) {
  return (
    url === prefix ||
    url.startsWith(prefix + "/") ||
    url.startsWith(prefix + "?")
  );
}

export function createRouter(routes, defaultBackend = null) {
  const sortedRoutes = Object.entries(routes).sort(
    ([a], [b]) => b.length - a.length,
  );

  return function route(url) {
    for (const [prefix, backend] of sortedRoutes) {
      if (matchesPathPrefix(url, prefix)) {
        return backend;
      }
    }
    return defaultBackend;
  };
}

export function isBenignSocketError(err) {
  return Boolean(err && BENIGN_SOCKET_ERRORS.has(err.code));
}

function parseBackendUrl(backendUrl) {
  const url = new URL(backendUrl);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Invalid backend URL");
  }
  return {
    hostname: url.hostname,
    port:
      Number.parseInt(url.port, 10) || (url.protocol === "https:" ? 443 : 80),
    protocol: url.protocol,
  };
}

/** One-line rendering of a thrown value for logs. */
function formatError(err) {
  return err instanceof Error ? (err.stack ?? err.message) : String(err);
}

function writeInvalidBackendUrlResponse(req, res) {
  const message = "Invalid backend URL";
  log.error(`Proxy error for ${req.url}: ${message}`);
  if (!res.headersSent) {
    res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
    res.end(`Bad Gateway: ${message}`);
  } else {
    res.destroy();
  }
}

export function isServerInfoRequest(req) {
  const pathname = new URL(req.url ?? "/", "http://localhost").pathname;
  return pathname === SERVER_INFO_PATH;
}

export function proxyServerInfoRequest(
  req,
  res,
  backendUrl,
  runtimeServicesInfo,
) {
  let backend;
  try {
    backend = parseBackendUrl(backendUrl);
  } catch {
    writeInvalidBackendUrlResponse(req, res);
    return;
  }

  const request = backend.protocol === "https:" ? httpsRequest : httpRequest;
  const proxyReq = request(
    {
      hostname: backend.hostname,
      port: backend.port,
      path: req.url,
      method: req.method,
      headers: sanitizeForwardedHeaders(req.headers, backend),
    },
    (proxyRes) => {
      const chunks = [];

      proxyRes.on("data", (chunk) => {
        chunks.push(Buffer.from(chunk));
      });

      proxyRes.on("error", (err) => {
        if (!isBenignSocketError(err)) {
          log.error(`Upstream response error for ${req.url}: ${err.message}`);
        }
        if (!res.headersSent) {
          res.writeHead(502);
          res.end("Bad Gateway");
        } else {
          res.destroy();
        }
      });

      proxyRes.on("end", () => {
        const statusCode = proxyRes.statusCode ?? 502;
        const headers = { ...proxyRes.headers };
        const originalBody = Buffer.concat(chunks);

        if (statusCode < 200 || statusCode >= 300 || req.method === "HEAD") {
          res.writeHead(statusCode, headers);
          res.end(req.method === "HEAD" ? "" : originalBody);
          return;
        }

        try {
          const serverInfo = JSON.parse(originalBody.toString("utf8"));
          const runtimeServices =
            typeof runtimeServicesInfo === "string"
              ? JSON.parse(runtimeServicesInfo)
              : runtimeServicesInfo;
          const body = Buffer.from(
            JSON.stringify({
              ...serverInfo,
              runtime_services: runtimeServices,
            }),
            "utf8",
          );

          delete headers["content-length"];
          delete headers["transfer-encoding"];
          headers["content-type"] = "application/json; charset=utf-8";
          headers["cache-control"] = "no-store";
          res.writeHead(statusCode, headers);
          res.end(body);
        } catch (err) {
          log.warn(
            `Could not append runtime_services to ${SERVER_INFO_PATH}: ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
          res.writeHead(statusCode, headers);
          res.end(originalBody);
        }
      });
    },
  );

  proxyReq.on("error", (err) => {
    if (!isBenignSocketError(err)) {
      log.error(`Proxy error for ${req.url}: ${err.message}`);
    }
    if (!res.headersSent) {
      res.writeHead(502);
      res.end("Bad Gateway");
    } else {
      res.destroy();
    }
  });

  req.on("error", (err) => {
    if (!isBenignSocketError(err)) {
      log.error(`Client request error for ${req.url}: ${err.message}`);
    }
    proxyReq.destroy();
  });

  res.on("error", (err) => {
    if (!isBenignSocketError(err)) {
      log.error(`Client response error for ${req.url}: ${err.message}`);
    }
    proxyReq.destroy();
  });

  req.pipe(proxyReq, { end: true });
}

/**
 * An `onResponse` for createProxyHandlers' proxyHttp that rewrites a JSON
 * body through `transform` — buffered, re-serialized, and sent with a fixed
 * Content-Length, as proxyServerInfoRequest does. Any other response, an
 * encoded one, and a JSON body past `limit` bytes stream through untouched
 * (what was buffered first, then the rest), never truncated into broken
 * JSON.
 *
 * @param {(body: unknown) => unknown} transform
 * @param {{ limit: number }} options
 */
export function rewriteJsonResponse(transform, { limit }) {
  return (proxyRes, req, res) => {
    const status = proxyRes.statusCode ?? 502;
    const headers = { ...proxyRes.headers };
    // An upstream that dies mid-body emits 'error'; without a listener that
    // is an uncaught exception that takes down the whole ingress process.
    proxyRes.on("error", (err) => {
      if (res.writableEnded) return;
      if (!res.headersSent) {
        res.writeHead(502, { "content-type": "text/plain; charset=utf-8" });
      }
      res.end("Bad Gateway");
    });
    const encoding = headers["content-encoding"];
    const isJson = /\bapplication\/json\b/i.test(headers["content-type"] ?? "");
    if (
      !isJson ||
      req.method === "HEAD" ||
      (encoding && encoding !== "identity")
    ) {
      res.writeHead(status, headers);
      proxyRes.pipe(res);
      return;
    }
    const chunks = [];
    let size = 0;
    let streaming = false;
    proxyRes.on("data", (chunk) => {
      if (streaming) return;
      size += chunk.length;
      if (size <= limit) {
        chunks.push(chunk);
        return;
      }
      streaming = true;
      res.writeHead(status, headers);
      for (const buffered of chunks.splice(0)) res.write(buffered);
      res.write(chunk);
      proxyRes.pipe(res);
    });
    proxyRes.on("end", () => {
      if (streaming) return;
      let body = Buffer.concat(chunks);
      try {
        body = Buffer.from(
          JSON.stringify(transform(JSON.parse(body.toString("utf8")))),
        );
      } catch {
        // Not JSON after all; pass it through as received.
      }
      delete headers["transfer-encoding"];
      headers["content-length"] = String(body.length);
      res.writeHead(status, headers);
      res.end(body);
    });
  };
}

/**
 * Build an `onResponse` that injects an inline script into an HTML document.
 * Non-HTML, encoded, HEAD, and oversized bodies stream through unchanged.
 */
export function injectHtmlScript(script, { limit = 2 * 1024 * 1024 } = {}) {
  const tag = `<script>${script}</script>`;
  return (proxyRes, req, res) => {
    const status = proxyRes.statusCode ?? 502;
    const headers = { ...proxyRes.headers };
    const isHtml = /\btext\/html\b/i.test(headers["content-type"] ?? "");
    const encoding = headers["content-encoding"];
    if (
      !isHtml ||
      req.method === "HEAD" ||
      (encoding && encoding !== "identity")
    ) {
      res.writeHead(status, headers);
      proxyRes.pipe(res);
      return;
    }
    const chunks = [];
    let size = 0;
    let streaming = false;
    proxyRes.on("error", (err) => {
      if (!res.headersSent) {
        res.writeHead(502, { "content-type": "text/plain; charset=utf-8" });
      }
      res.end("Bad Gateway");
    });
    proxyRes.on("data", (chunk) => {
      if (streaming) return;
      size += chunk.length;
      if (size <= limit) {
        chunks.push(chunk);
        return;
      }
      streaming = true;
      res.writeHead(status, headers);
      for (const buffered of chunks.splice(0)) res.write(buffered);
      res.write(chunk);
      proxyRes.pipe(res);
    });
    proxyRes.on("end", () => {
      if (streaming) return;
      const body = Buffer.concat(chunks).toString("utf8");
      const injected = /<head(\s[^>]*)?>/i.test(body)
        ? body.replace(/<head(\s[^>]*)?>/i, (head) => `${head}${tag}`)
        : `${tag}${body}`;
      const output = Buffer.from(injected, "utf8");
      delete headers["transfer-encoding"];
      delete headers["content-encoding"];
      headers["content-length"] = String(output.length);
      res.writeHead(status, headers);
      res.end(output);
    });
  };
}

export function serializeInlineScriptValue(value) {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

function once(fn) {
  let called = false;
  return (...args) => {
    if (called) return;
    called = true;
    fn(...args);
  };
}

function textErrorBody(message) {
  return {
    contentType: "text/plain; charset=utf-8",
    body: `Bad Gateway: ${message}`,
  };
}

function writeProxyError(res, message, errorBody) {
  if (res.destroyed) return;
  if (!res.headersSent) {
    const { contentType, body } = errorBody(message);
    res.writeHead(502, { "Content-Type": contentType });
    res.end(body);
    return;
  }
  res.destroy();
}

/**
 * Aggregate readiness for the static server, agent-server and automation
 * backend. A service that is not routed is reported as `not-configured`
 * rather than failing the whole check.
 */
export async function probeHealthz(
  route,
  { fetchImpl = globalThis.fetch, timeoutMs = 2_000 } = {},
) {
  async function probe(path) {
    const backend = route(path);
    if (!backend) return { ok: null, status: "not-configured" };
    try {
      const response = await fetchImpl(new URL(path, backend), {
        signal: AbortSignal.timeout(timeoutMs),
      });
      return { ok: response.ok, status: response.status };
    } catch (error) {
      return {
        ok: false,
        status: "unreachable",
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  const [agentServer, automation] = await Promise.all([
    probe("/health"),
    probe("/api/automation/health"),
  ]);
  const services = {
    static: { ok: true, status: "serving" },
    agentServer,
    automation,
  };
  const ok = Object.values(services).every(
    (service) => service.ok === true || service.ok === null,
  );
  return { ok, services };
}

export function writeHealthzResponse(res, health) {
  const payload = JSON.stringify({
    status: health.ok ? "ok" : "degraded",
    ...health,
  });
  res.writeHead(health.ok ? 200 : 503, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
    "Cache-Control": "no-store",
  });
  res.end(payload);
}

/**
 * @param {object} [options]
 * @param {string} [options.label] Prefix for log lines and metrics
 * @param {number} [options.timeout] Client socket idle timeout in ms; 0 = none
 * @param {number} [options.proxyTimeout] Upstream response timeout in ms; 0 = none
 * @param {boolean} [options.xfwd] Add X-Forwarded-* headers upstream
 * @param {boolean} [options.changeOrigin] Rewrite the upstream Host header
 * @param {(message: string) => { contentType: string, body: string }} [options.errorBody]
 *   The 502 written when the upstream fails before a response started
 * @param {(proxySocket: import("node:net").Socket) => void} [options.onProxySocket]
 *   Called with each upstream socket of an established WebSocket proxy
 */
export function createProxyHandlers({
  label = "proxy",
  timeout = DEFAULT_PROXY_TIMEOUT_MS,
  proxyTimeout = DEFAULT_PROXY_TIMEOUT_MS,
  xfwd = true,
  changeOrigin = true,
  errorBody = textErrorBody,
  onProxySocket,
} = {}) {
  // Every router logs under its own label so a stack with several backends
  // says which one failed.
  const log = createLogger(label);
  const proxy = createProxyServer({
    ws: true,
    changeOrigin,
    xfwd,
    timeout,
    proxyTimeout,
  });
  if (onProxySocket) proxy.on("proxySocket", onProxySocket);
  const metrics = {
    activeHttpRequests: 0,
    activeWebSockets: 0,
    totalHttpRequests: 0,
    totalWebSockets: 0,
    totalErrors: 0,
  };

  /** Per-request `onResponse` handlers; see proxyHttp. */
  const responseHandlers = new WeakMap();
  proxy.on("proxyRes", (proxyRes, req, res) => {
    responseHandlers.get(req)?.(proxyRes, req, res);
  });

  proxy.on("error", (err, _req, resOrSocket, target) => {
    metrics.totalErrors += 1;
    const targetText = target ? ` -> ${target}` : "";
    if (!isBenignSocketError(err)) {
      log.error(`Proxy error${targetText}: ${err.message}`);
    }
    if (resOrSocket && typeof resOrSocket.writeHead === "function") {
      writeProxyError(resOrSocket, err.message, errorBody);
    } else if (resOrSocket && typeof resOrSocket.destroy === "function") {
      resOrSocket.destroy();
    }
  });

  /**
   * @param {import("node:http").IncomingMessage} req
   * @param {import("node:http").ServerResponse} res
   * @param {string} target
   * @param {object} [options]
   * @param {Record<string, string>} [options.headers] Set on the upstream request
   * @param {(proxyRes: import("node:http").IncomingMessage, req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) => void} [options.onResponse]
   *   Writes the response itself instead of it being piped through (e.g.
   *   rewriteJsonResponse).
   */
  function proxyHttp(req, res, target, { headers, onResponse } = {}) {
    metrics.activeHttpRequests += 1;
    metrics.totalHttpRequests += 1;
    const finish = once(() => {
      metrics.activeHttpRequests = Math.max(0, metrics.activeHttpRequests - 1);
    });
    res.on("close", finish);
    res.on("finish", finish);
    res.on("error", finish);

    const handleProxyError = (err) => {
      metrics.totalErrors += 1;
      if (!isBenignSocketError(err)) {
        log.error(
          `Proxy error for ${req.url} -> ${target}: ${formatError(err)}`,
        );
      }
      writeProxyError(
        res,
        err instanceof Error ? err.message : String(err),
        errorBody,
      );
      finish();
    };

    const options = { target, headers };
    if (onResponse) {
      responseHandlers.set(req, onResponse);
      options.selfHandleResponse = true;
    }
    try {
      proxy.web(req, res, options).catch(handleProxyError);
    } catch (err) {
      handleProxyError(err);
    }
  }

  function proxyWebSocket(req, socket, head, target) {
    metrics.activeWebSockets += 1;
    metrics.totalWebSockets += 1;
    const finish = once(() => {
      metrics.activeWebSockets = Math.max(0, metrics.activeWebSockets - 1);
    });
    socket.on("close", finish);
    socket.on("error", finish);

    try {
      proxy.ws(req, socket, { target }, head).catch((err) => {
        metrics.totalErrors += 1;
        if (!isBenignSocketError(err)) {
          log.error(
            `WebSocket proxy error for ${req.url} -> ${target}: ${formatError(err)}`,
          );
        }
        socket.destroy();
        finish();
      });
    } catch (err) {
      metrics.totalErrors += 1;
      if (!isBenignSocketError(err)) {
        log.error(
          `WebSocket proxy error for ${req.url} -> ${target}: ${formatError(err)}`,
        );
      }
      socket.destroy();
      finish();
    }
  }

  function dumpMetrics() {
    log.info(
      `active_http=${metrics.activeHttpRequests} ` +
        `active_ws=${metrics.activeWebSockets} ` +
        `total_http=${metrics.totalHttpRequests} ` +
        `total_ws=${metrics.totalWebSockets} ` +
        `total_errors=${metrics.totalErrors}`,
    );
  }

  function installDiagnostics(signal = "SIGUSR1") {
    process.on(signal, dumpMetrics);
    return () => {
      process.off(signal, dumpMetrics);
    };
  }

  return {
    proxyHttp,
    proxyWebSocket,
    dumpMetrics,
    installDiagnostics,
    metrics,
  };
}
