import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { AuthConfigError, createAuth } from "./auth.mjs";
import { PostgresStore } from "./postgres-store.mjs";
import { hashToken, MemoryStore } from "./store.mjs";

const SESSION_COOKIE = "fh_session";
const STATE_COOKIE = "fh_oauth_state";
const DEFAULT_SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;
const MAX_BODY_BYTES = 1024 * 1024;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function parseCookies(header = "") {
  const cookies = {};
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    const name = part.slice(0, index).trim();
    if (!name) continue;
    try {
      cookies[name] = decodeURIComponent(part.slice(index + 1).trim());
    } catch {
      // A malformed cookie is simply not a valid session.
    }
  }
  return cookies;
}

function cookie(name, value, { maxAge, secure, path = "/" }) {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    `Path=${path}`,
    "HttpOnly",
    "SameSite=Lax",
  ];
  if (maxAge !== undefined) parts.push(`Max-Age=${maxAge}`);
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new HttpError(413, "Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        const value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (!value || typeof value !== "object" || Array.isArray(value)) {
          reject(new HttpError(400, "JSON body must be an object"));
          return;
        }
        resolve(value);
      } catch {
        reject(new HttpError(400, "Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, status, body, headers = {}) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
    "cache-control": "no-store",
    ...headers,
  });
  res.end(payload);
}

function redirect(res, location, headers = {}) {
  res.writeHead(302, { location, "cache-control": "no-store", ...headers });
  res.end();
}

function textField(value, name, maxLength) {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw new HttpError(400, `${name} must be a string`);
  if (value.length > maxLength) {
    throw new HttpError(400, `${name} must be at most ${maxLength} characters`);
  }
  return value;
}

function objectField(value, name) {
  if (value === undefined) return {};
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new HttpError(400, `${name} must be an object`);
  }
  return value;
}

function relativeReturnTo(value) {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//")) {
    return "/";
  }
  return value;
}

function safeEqual(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Build the HTTP server. `store` is an async repository; the memory
 * implementation is used by tests, Postgres in production.
 */
export function createControlPlane({
  store,
  auth = createAuth(),
  env = process.env,
  now = () => Date.now(),
}) {
  const publicUrl = (env.PUBLIC_URL ?? auth.publicUrl ?? "http://localhost:8787").replace(/\/+$/, "");
  const secureCookies = publicUrl.startsWith("https://");
  const sessionTtlSeconds = Number(env.SESSION_TTL_SECONDS ?? DEFAULT_SESSION_TTL_SECONDS);

  function assertSameOrigin(req) {
    const origin = req.headers.origin;
    if (!origin) return;
    if (origin !== new URL(publicUrl).origin) {
      throw new HttpError(403, "Cross-origin request refused");
    }
  }

  function issueSessionHeaders(userId) {
    const token = randomBytes(32).toString("base64url");
    const tokenHash = hashToken(token);
    const expiresAt = new Date(now() + sessionTtlSeconds * 1000);
    return {
      token,
      tokenHash,
      expiresAt,
      cookie: cookie(SESSION_COOKIE, token, {
        maxAge: sessionTtlSeconds,
        secure: secureCookies,
      }),
    };
  }

  async function currentSession(req) {
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    if (!token) return null;
    const session = await store.getSession(hashToken(token));
    if (!session) return null;
    const user = await store.getUser(session.userId);
    if (!user) return null;
    return { user, tokenHash: hashToken(token) };
  }

  async function requireUser(req) {
    const session = await currentSession(req);
    if (!session) throw new HttpError(401, "Authentication required");
    return session;
  }

  async function requireOrganization(userId, organizationId) {
    if (!organizationId) return null;
    const role = await store.getMembership(userId, organizationId);
    if (!role) throw new HttpError(403, "Not a member of this organization");
    return role;
  }

  async function scopeFrom(userId, value) {
    const organizationId = textField(value, "org_id", 128) || null;
    await requireOrganization(userId, organizationId);
    return organizationId;
  }

  async function login(req, res, url) {
    assertSameOrigin(req);
    const returnTo = relativeReturnTo(url.searchParams.get("return_to"));
    if (auth.devUser) {
      const user = await store.upsertUser({
        provider: "dev",
        subject: auth.devUser,
        email: `${auth.devUser}@localhost`,
        name: auth.devUser,
      });
      const session = issueSessionHeaders(user.id);
      await store.createSession({
        userId: user.id,
        tokenHash: session.tokenHash,
        expiresAt: session.expiresAt,
      });
      redirect(res, returnTo, { "set-cookie": session.cookie });
      return;
    }

    const state = randomBytes(24).toString("base64url");
    const stateValue = `${state}:${Buffer.from(returnTo).toString("base64url")}`;
    const authorizationUrl = await auth.authorizeUrl(state);
    redirect(res, authorizationUrl, {
      "set-cookie": cookie(STATE_COOKIE, stateValue, {
        maxAge: 600,
        secure: secureCookies,
      }),
    });
  }

  async function callback(req, res, url) {
    assertSameOrigin(req);
    const stateValue = parseCookies(req.headers.cookie)[STATE_COOKIE];
    if (!stateValue) throw new HttpError(400, "Missing OAuth state cookie");
    const [expectedState, encodedReturnTo = ""] = stateValue.split(":");
    const actualState = url.searchParams.get("state") ?? "";
    if (!safeEqual(expectedState, actualState)) {
      throw new HttpError(400, "OAuth state mismatch");
    }
    const code = url.searchParams.get("code");
    if (!code) throw new HttpError(400, "Missing OAuth code");

    const profile = await auth.exchange(code);
    const user = await store.upsertUser(profile);
    const session = issueSessionHeaders(user.id);
    await store.createSession({
      userId: user.id,
      tokenHash: session.tokenHash,
      expiresAt: session.expiresAt,
    });
    const returnTo = relativeReturnTo(
      encodedReturnTo ? Buffer.from(encodedReturnTo, "base64url").toString("utf8") : "/",
    );
    redirect(res, returnTo, {
      "set-cookie": [
        session.cookie,
        cookie(STATE_COOKIE, "", { maxAge: 0, secure: secureCookies }),
      ],
    });
  }

  async function handle(req, res) {
    const url = new URL(req.url ?? "/", publicUrl);
    const path = url.pathname;
    const method = req.method ?? "GET";

    if (path === "/healthz") {
      sendJson(res, 200, { status: "ok" });
      return;
    }

    if (path === "/api/authenticate" && (method === "GET" || method === "POST")) {
      await login(req, res, url);
      return;
    }
    if (path === "/api/authenticate/callback" && method === "GET") {
      await callback(req, res, url);
      return;
    }
    if (path === "/api/authenticate/logout" && method === "POST") {
      assertSameOrigin(req);
      const session = await currentSession(req);
      if (session) await store.deleteSession(session.tokenHash);
      res.writeHead(204, {
        "set-cookie": cookie(SESSION_COOKIE, "", {
          maxAge: 0,
          secure: secureCookies,
        }),
        "cache-control": "no-store",
      });
      res.end();
      return;
    }

    const session = await requireUser(req);

    if (path === "/api/v1/me" && method === "GET") {
      const organizations = await store.listOrganizations(session.user.id);
      sendJson(res, 200, { user: session.user, organizations });
      return;
    }

    if (path === "/api/organizations") {
      if (method === "GET") {
        sendJson(res, 200, {
          organizations: await store.listOrganizations(session.user.id),
        });
        return;
      }
      if (method === "POST") {
        assertSameOrigin(req);
        const body = await readJson(req);
        const name = textField(body.name, "name", 120).trim();
        if (!name) throw new HttpError(400, "name is required");
        const organization = await store.createOrganization({
          userId: session.user.id,
          name,
        });
        sendJson(res, 201, { organization });
        return;
      }
      throw new HttpError(405, "Method not allowed");
    }

    if (path === "/api/v1/settings") {
      const organizationId = await scopeFrom(
        session.user.id,
        url.searchParams.get("org_id"),
      );
      if (method === "GET") {
        sendJson(res, 200, {
          settings: await store.getSettings(session.user.id, organizationId),
        });
        return;
      }
      if (method === "PUT" || method === "POST") {
        assertSameOrigin(req);
        const body = await readJson(req);
        const settings = objectField(body.settings ?? body, "settings");
        sendJson(res, 200, {
          settings: await store.putSettings(
            session.user.id,
            organizationId,
            settings,
          ),
        });
        return;
      }
      throw new HttpError(405, "Method not allowed");
    }

    if (path === "/api/v1/app-conversations") {
      const organizationId = await scopeFrom(
        session.user.id,
        url.searchParams.get("org_id"),
      );
      if (method === "GET") {
        sendJson(res, 200, {
          items: await store.listConversations(session.user.id, organizationId),
        });
        return;
      }
      if (method === "POST") {
        assertSameOrigin(req);
        const body = await readJson(req);
        const item = await store.createConversation({
          userId: session.user.id,
          organizationId: await scopeFrom(session.user.id, body.org_id),
          input: {
            title: textField(body.title, "title", 500),
            status: textField(body.status, "status", 80) || "created",
            data: objectField(body.data, "data"),
          },
        });
        sendJson(res, 201, item);
        return;
      }
      throw new HttpError(405, "Method not allowed");
    }

    const conversationMatch = /^\/api\/v1\/app-conversations\/([^/]+)$/.exec(path);
    if (conversationMatch && method === "DELETE") {
      assertSameOrigin(req);
      const organizationId = await scopeFrom(
        session.user.id,
        url.searchParams.get("org_id"),
      );
      const deleted = await store.deleteConversation(
        session.user.id,
        organizationId,
        decodeURIComponent(conversationMatch[1]),
      );
      if (!deleted) throw new HttpError(404, "Conversation not found");
      res.writeHead(204, { "cache-control": "no-store" });
      res.end();
      return;
    }

    if (path === "/api/v1/sandboxes") {
      const organizationId = await scopeFrom(
        session.user.id,
        url.searchParams.get("org_id"),
      );
      if (method === "GET") {
        sendJson(res, 200, {
          items: await store.listSandboxes(session.user.id, organizationId),
        });
        return;
      }
      if (method === "POST") {
        assertSameOrigin(req);
        const body = await readJson(req);
        const item = await store.createSandbox({
          userId: session.user.id,
          organizationId: await scopeFrom(session.user.id, body.org_id),
          input: {
            status: textField(body.status, "status", 80) || "created",
            data: objectField(body.data, "data"),
          },
        });
        sendJson(res, 201, item);
        return;
      }
      throw new HttpError(405, "Method not allowed");
    }

    throw new HttpError(404, "Not found");
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((error) => {
      const status =
        error instanceof HttpError
          ? error.status
          : error instanceof AuthConfigError
            ? 503
            : 500;
      if (status >= 500) console.error("[control-plane]", error);
      if (!res.headersSent) {
        sendJson(res, status, {
          error: error instanceof Error ? error.message : String(error),
        });
      } else {
        res.destroy();
      }
    });
  });

  return server;
}

export async function startControlPlane({ env = process.env } = {}) {
  if (!env.DATABASE_URL) {
    throw new Error("DATABASE_URL is required");
  }
  const { default: pg } = await import("pg");
  const pool = new pg.Pool({ connectionString: env.DATABASE_URL });
  const schema = readFileSync(new URL("./schema.sql", import.meta.url), "utf8");
  await pool.query(schema);
  const store = new PostgresStore(pool);
  const auth = createAuth({ env });
  const server = createControlPlane({ store, auth, env });
  const port = Number(env.PORT ?? 8787);
  const host = env.HOST ?? "0.0.0.0";
  await new Promise((resolve) => server.listen(port, host, resolve));
  return { server, pool };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startControlPlane()
    .then(({ server, pool }) => {
      const shutdown = () => {
        server.close(() => pool.end());
      };
      process.on("SIGTERM", shutdown);
      process.on("SIGINT", shutdown);
    })
    .catch((error) => {
      console.error("[control-plane] failed to start:", error);
      process.exit(1);
    });
}
