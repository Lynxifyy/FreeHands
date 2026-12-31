/**
 * Security headers for the static app shell.
 *
 * The policy is deliberately permissive in two places, both for reasons the
 * source cannot drop on its own:
 *
 * - `script-src 'unsafe-inline'`: the React Router SPA build emits inline
 *   scripts (hydration context, stream setup, theme bootstrap) and the
 *   launcher injects the runtime config inline. Removing the allowance needs a
 *   build that emits external modules plus nonce support for the injected
 *   config.
 * - `connect-src http: https: ws: wss:`: the app talks to whichever agent
 *   server, runtime and cloud origin the user configures.
 *
 * Everything else is tight: no `'unsafe-eval'`, no third-party script origins,
 * no plugins, no `<base>` rewriting, no external form posts, and workers and
 * frames limited to what previews and the Monaco editor need.
 */
export function contentSecurityPolicy() {
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "form-action 'self'",
    "frame-ancestors 'self'",
    // `wasm-unsafe-eval` permits WebAssembly compilation only — the Flutter
    // build's CanvasKit renderer will not start without it. It is not `eval`.
    "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    "media-src 'self' data: blob:",
    // Monaco spawns its language workers from blob: URLs.
    "worker-src 'self' blob:",
    // The preview and files tabs frame blob:/data: documents and arbitrary
    // http(s) preview origins.
    "frame-src 'self' blob: data: https: http:",
    "connect-src 'self' http: https: ws: wss:",
    "manifest-src 'self'",
  ].join("; ");
}

/** Headers for every response served from the built app directory. */
export function applySecurityHeaders(res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Content-Security-Policy", contentSecurityPolicy());
}
