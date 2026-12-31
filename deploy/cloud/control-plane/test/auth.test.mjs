import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createAuth, createPkcePair } from "../auth.mjs";

const OIDC_ENV = {
  PUBLIC_URL: "https://canvas.example.com",
  OIDC_ISSUER: "https://id.example.com",
  OIDC_CLIENT_ID: "client",
  OIDC_CLIENT_SECRET: "secret",
};

const DISCOVERY = {
  authorization_endpoint: "https://id.example.com/authorize",
  token_endpoint: "https://id.example.com/token",
  userinfo_endpoint: "https://id.example.com/userinfo",
};

function stubFetch(calls) {
  return async (url, init = {}) => {
    const href = String(url);
    calls.push({ url: href, init });
    if (href.endsWith("/.well-known/openid-configuration")) {
      return new Response(JSON.stringify(DISCOVERY), { status: 200 });
    }
    if (href.endsWith("/token")) {
      return new Response(JSON.stringify({ access_token: "token" }), {
        status: 200,
      });
    }
    return new Response(JSON.stringify({ sub: "1" }), { status: 200 });
  };
}

const discoveryCalls = (calls) =>
  calls.filter((call) => call.url.endsWith("/.well-known/openid-configuration"))
    .length;

describe("OIDC auth", () => {
  it("reuses discovery for an hour, then refetches so rotated keys apply", async () => {
    const calls = [];
    let clock = 0;
    const auth = createAuth({
      env: OIDC_ENV,
      fetchImpl: stubFetch(calls),
      now: () => clock,
    });

    await auth.authorizeUrl("state-1");
    await auth.authorizeUrl("state-2");
    assert.equal(discoveryCalls(calls), 1);

    clock += 61 * 60 * 1000;
    await auth.authorizeUrl("state-3");
    assert.equal(discoveryCalls(calls), 2);
  });

  it("sends an S256 challenge with the authorization request", async () => {
    const auth = createAuth({
      env: OIDC_ENV,
      fetchImpl: stubFetch([]),
      now: () => 0,
    });
    const { verifier, challenge } = createPkcePair();
    assert.notEqual(verifier, challenge);

    const url = new URL(
      await auth.authorizeUrl("state", { codeChallenge: challenge }),
    );
    assert.equal(url.searchParams.get("code_challenge"), challenge);
    assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  });

  it("sends the verifier with the token exchange", async () => {
    const calls = [];
    const auth = createAuth({
      env: OIDC_ENV,
      fetchImpl: stubFetch(calls),
      now: () => 0,
    });

    await auth.exchange("code", { codeVerifier: "verifier-123" });

    const tokenCall = calls.find((call) => call.url.endsWith("/token"));
    assert.ok(tokenCall);
    assert.equal(tokenCall.init.body.get("code_verifier"), "verifier-123");
  });
});
