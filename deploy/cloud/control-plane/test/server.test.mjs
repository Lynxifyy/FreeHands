import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { AuthConfigError } from "../auth.mjs";
import { createControlPlane } from "../server.mjs";
import { MemoryStore } from "../store.mjs";

/** The configured PUBLIC_URL origin; every same-origin request carries it. */
const PUBLIC_ORIGIN = "http://127.0.0.1";

const devAuth = {
  publicUrl: PUBLIC_ORIGIN,
  devUser: "alice",
  provider: "dev",
  authorizeUrl: async (state) => `https://id.example/authorize?state=${state}`,
  exchange: async () => ({
    provider: "github",
    subject: "42",
    email: "bob@example.com",
    name: "Bob",
  }),
};

function cookieValue(response, name) {
  const cookies = response.headers.getSetCookie?.() ?? [];
  const match = cookies.find((value) => value.startsWith(`${name}=`));
  if (!match) return null;
  return match.slice(name.length + 1).split(";")[0];
}

describe("control plane", () => {
  const store = new MemoryStore();
  let server;
  let baseUrl;

  before(async () => {
    server = createControlPlane({
      store,
      auth: devAuth,
      env: { PUBLIC_URL: PUBLIC_ORIGIN, NODE_ENV: "test" },
      // Login throttling has its own suite below; this one logs in often.
      authRateLimit: 1000,
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  async function request(path, { cookie, ...options } = {}) {
    return fetch(`${baseUrl}${path}`, {
      redirect: "manual",
      ...options,
      headers: {
        // A browser sends Origin on every state-changing request.
        origin: PUBLIC_ORIGIN,
        ...(cookie ? { cookie } : {}),
        ...(options.headers ?? {}),
      },
    });
  }

  async function loginDev() {
    const response = await request("/api/authenticate?return_to=/canvas");
    assert.equal(response.status, 302);
    assert.equal(response.headers.get("location"), "/canvas");
    const cookie = cookieValue(response, "fh_session");
    assert.ok(cookie);
    return `fh_session=${cookie}`;
  }

  it("reports health without authentication", async () => {
    const response = await request("/healthz");
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: "ok" });
  });

  it("rejects unauthenticated state requests", async () => {
    const response = await request("/api/v1/me");
    assert.equal(response.status, 401);
  });

  it("creates a session from the development identity", async () => {
    const cookie = await loginDev();
    const response = await request("/api/v1/me", { cookie });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.user.provider, "dev");
    assert.equal(body.user.name, "alice");
  });

  it("isolates organizations, settings and conversations per user", async () => {
    const aliceCookie = await loginDev();

    const createdOrg = await request("/api/organizations", {
      method: "POST",
      cookie: aliceCookie,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Alice Org" }),
    });
    assert.equal(createdOrg.status, 201);
    const { organization } = await createdOrg.json();

    const settings = await request(
      `/api/v1/settings?org_id=${organization.id}`,
      {
        method: "PUT",
        cookie: aliceCookie,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ settings: { theme: "dark" } }),
      },
    );
    assert.equal(settings.status, 200);

    const conversation = await request("/api/v1/app-conversations", {
      method: "POST",
      cookie: aliceCookie,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "Private", org_id: organization.id }),
    });
    assert.equal(conversation.status, 201);

    // Bob is a different provider subject, so he gets a separate user.
    const bob = await store.upsertUser({
      provider: "dev",
      subject: "bob",
      name: "bob",
    });
    // The fixture's dev login always signs in alice; issue Bob's session directly.
    const { randomBytes } = await import("node:crypto");
    const { hashToken } = await import("../store.mjs");
    const token = randomBytes(16).toString("base64url");
    await store.createSession({
      userId: bob.id,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + 60_000),
    });
    const bobCookie = `fh_session=${token}`;

    const bobSettings = await request(
      `/api/v1/settings?org_id=${organization.id}`,
      { cookie: bobCookie },
    );
    assert.equal(bobSettings.status, 403);

    const bobConversations = await request("/api/v1/app-conversations", {
      cookie: bobCookie,
    });
    assert.equal(bobConversations.status, 200);
    assert.deepEqual((await bobConversations.json()).items, []);

    const aliceConversations = await request(
      `/api/v1/app-conversations?org_id=${organization.id}`,
      { cookie: aliceCookie },
    );
    assert.equal(aliceConversations.status, 200);
    assert.equal((await aliceConversations.json()).items.length, 1);
  });

  it("logs out by invalidating the session cookie", async () => {
    const cookie = await loginDev();
    const logout = await request("/api/authenticate/logout", {
      method: "POST",
      cookie,
    });
    assert.equal(logout.status, 204);
    const me = await request("/api/v1/me", { cookie });
    assert.equal(me.status, 401);
  });

  it("refuses cross-origin mutations", async () => {
    const cookie = await loginDev();
    const response = await request("/api/organizations", {
      method: "POST",
      cookie,
      headers: {
        "content-type": "application/json",
        origin: "https://evil.example",
      },
      body: JSON.stringify({ name: "Nope" }),
    });
    assert.equal(response.status, 403);
  });

  it("rejects an OAuth callback with a mismatched state", async () => {
    const auth = {
      publicUrl: PUBLIC_ORIGIN,
      devUser: null,
      provider: "github",
      authorizeUrl: async (state) => `https://id.example/authorize?state=${state}`,
      exchange: async () => ({ provider: "github", subject: "1" }),
    };
    const oauthServer = createControlPlane({
      store: new MemoryStore(),
      auth,
      env: { PUBLIC_URL: PUBLIC_ORIGIN },
      authRateLimit: 1000,
    });
    await new Promise((resolve) => oauthServer.listen(0, "127.0.0.1", resolve));
    const oauthBase = `http://127.0.0.1:${oauthServer.address().port}`;
    try {
      const login = await fetch(`${oauthBase}/api/authenticate`, {
        redirect: "manual",
      });
      assert.equal(login.status, 302);
      const stateCookie = cookieValue(login, "fh_oauth_state");
      assert.ok(stateCookie);
      const callback = await fetch(
        `${oauthBase}/api/authenticate/callback?code=abc&state=wrong`,
        {
          redirect: "manual",
          headers: { cookie: `fh_oauth_state=${stateCookie}` },
        },
      );
      assert.equal(callback.status, 400);
    } finally {
      await new Promise((resolve) => oauthServer.close(resolve));
    }
  });

  it("keeps an off-origin return_to on this origin", async () => {
    for (const returnTo of ["//evil.example/x", "/\\evil.example", "/a\r\nSet-Cookie: x=1"]) {
      const response = await request(
        `/api/authenticate?return_to=${encodeURIComponent(returnTo)}`,
      );
      assert.equal(response.status, 302);
      assert.equal(response.headers.get("location"), "/");
    }

    const allowed = await request("/api/authenticate?return_to=%2Fcanvas%3Ftab%3Dchat");
    assert.equal(allowed.headers.get("location"), "/canvas?tab=chat");
  });

  it("refuses a cookie-authenticated mutation with no Origin or Referer", async () => {
    const cookie = await loginDev();
    const response = await fetch(`${baseUrl}/api/organizations`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ name: "No Origin" }),
    });
    assert.equal(response.status, 403);
  });

  it("accepts a same-origin Referer when Origin is absent", async () => {
    const cookie = await loginDev();
    const response = await fetch(`${baseUrl}/api/organizations`, {
      method: "POST",
      headers: {
        cookie,
        "content-type": "application/json",
        referer: `${PUBLIC_ORIGIN}/canvas`,
      },
      body: JSON.stringify({ name: "Referer Org" }),
    });
    assert.equal(response.status, 201);
  });

  it("refuses a cross-site login navigation", async () => {
    const response = await request("/api/authenticate?return_to=/canvas", {
      headers: { "sec-fetch-site": "cross-site" },
    });
    assert.equal(response.status, 403);
  });

  it("rejects a malformed conversation id with a client error", async () => {
    const cookie = await loginDev();
    const response = await request("/api/v1/app-conversations/%E0%A4%A", {
      method: "DELETE",
      cookie,
    });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error, "Invalid conversation id encoding");
  });

  it("refuses an invalid SESSION_TTL_SECONDS instead of issuing a NaN session", () => {
    for (const value of ["30d", "0", "-5", "abc"]) {
      assert.throws(
        () =>
          createControlPlane({
            store: new MemoryStore(),
            auth: devAuth,
            env: { PUBLIC_URL: PUBLIC_ORIGIN, SESSION_TTL_SECONDS: value },
          }),
        (error) =>
          error instanceof AuthConfigError &&
          /SESSION_TTL_SECONDS/.test(error.message),
        `expected ${JSON.stringify(value)} to be rejected`,
      );
    }
  });

  it("falls back to the default session lifetime when SESSION_TTL_SECONDS is empty", async () => {
    const emptyTtlServer = createControlPlane({
      store: new MemoryStore(),
      auth: devAuth,
      env: { PUBLIC_URL: PUBLIC_ORIGIN, SESSION_TTL_SECONDS: "" },
      authRateLimit: 1000,
    });
    await new Promise((resolve) => emptyTtlServer.listen(0, "127.0.0.1", resolve));
    const emptyTtlBase = `http://127.0.0.1:${emptyTtlServer.address().port}`;
    try {
      const response = await fetch(`${emptyTtlBase}/api/authenticate`, {
        redirect: "manual",
      });
      assert.equal(response.status, 302);
      const cookie = response.headers
        .getSetCookie()
        .find((value) => value.startsWith("fh_session="));
      assert.match(cookie, /Max-Age=2592000/);
    } finally {
      await new Promise((resolve) => emptyTtlServer.close(resolve));
    }
  });

  it("hides internal error details from 5xx responses", async (t) => {
    t.mock.method(console, "error", () => {});
    const failingStore = Object.create(store);
    failingStore.listConversations = async () => {
      throw new Error("connect ECONNREFUSED 10.1.2.3:5432 user=postgres");
    };
    const failingServer = createControlPlane({
      store: failingStore,
      auth: devAuth,
      env: { PUBLIC_URL: PUBLIC_ORIGIN, NODE_ENV: "test" },
    });
    await new Promise((resolve) => failingServer.listen(0, "127.0.0.1", resolve));
    const failingBase = `http://127.0.0.1:${failingServer.address().port}`;
    try {
      const cookie = await loginDev();
      const response = await fetch(`${failingBase}/api/v1/app-conversations`, {
        headers: { cookie, origin: PUBLIC_ORIGIN },
      });
      assert.equal(response.status, 500);
      assert.deepEqual(await response.json(), {
        error: "Internal server error",
      });
    } finally {
      await new Promise((resolve) => failingServer.close(resolve));
    }
  });
});

describe("login throttling", () => {
  let server;
  let baseUrl;
  let clock = 0;

  before(async () => {
    server = createControlPlane({
      store: new MemoryStore(),
      auth: devAuth,
      env: { PUBLIC_URL: PUBLIC_ORIGIN, NODE_ENV: "test" },
      now: () => clock,
      authRateLimit: 2,
      authRateWindowMs: 60_000,
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  const login = (headers = {}) =>
    fetch(`${baseUrl}/api/authenticate`, {
      redirect: "manual",
      headers: { origin: PUBLIC_ORIGIN, ...headers },
    });

  it("answers 429 with Retry-After once a client exceeds the window", async () => {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      assert.equal((await login()).status, 302);
    }

    const limited = await login();
    assert.equal(limited.status, 429);
    assert.equal((await limited.json()).error, "Too many authentication attempts");
    assert.equal(limited.headers.get("retry-after"), "60");
  });

  it("throttles the callback alongside the login route", async () => {
    const throttled = await fetch(
      `${baseUrl}/api/authenticate/callback?code=abc&state=wrong`,
      { redirect: "manual" },
    );

    assert.equal(throttled.status, 429);
  });

  it("tracks clients separately", async () => {
    const other = await login({ "x-forwarded-for": "203.0.113.7" });

    assert.equal(other.status, 302);
  });

  it("forgets the window once it elapses", async () => {
    clock += 60_000;

    assert.equal((await login()).status, 302);
  });
});
