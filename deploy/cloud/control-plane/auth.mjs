import { createHash, randomBytes } from "node:crypto";

const GITHUB_AUTHORIZE_URL = "https://github.com/login/oauth/authorize";
const GITHUB_TOKEN_URL = "https://github.com/login/oauth/access_token";
const GITHUB_USER_URL = "https://api.github.com/user";
const GITHUB_EMAILS_URL = "https://api.github.com/user/emails";

/**
 * How long an OIDC discovery document is reused. IdPs rotate keys and
 * endpoints, so a process-lifetime cache breaks logins until a restart.
 */
const DISCOVERY_TTL_MS = 60 * 60 * 1000;

export class AuthConfigError extends Error {}

/**
 * S256 PKCE pair for one authorization request. GitHub OAuth apps do not
 * support PKCE, so callers only use this for OIDC.
 */
export function createPkcePair() {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

/**
 * OAuth/OIDC login. OIDC wins when an issuer is configured; otherwise GitHub
 * OAuth. A development identity is only allowed when NODE_ENV is not
 * production, so a misconfigured deployment fails closed instead of logging
 * every visitor in as the same user.
 */
export function createAuth({
  env = process.env,
  fetchImpl = globalThis.fetch,
  now = () => Date.now(),
} = {}) {
  const publicUrl = (env.PUBLIC_URL ?? "http://localhost:8787").replace(/\/+$/, "");
  const redirectUri = `${publicUrl}/api/authenticate/callback`;
  const oidcIssuer = env.OIDC_ISSUER?.replace(/\/+$/, "");
  const githubClientId = env.GITHUB_CLIENT_ID;
  const githubClientSecret = env.GITHUB_CLIENT_SECRET;
  const oidcClientId = env.OIDC_CLIENT_ID;
  const oidcClientSecret = env.OIDC_CLIENT_SECRET;
  const devUser = env.NODE_ENV === "production" ? undefined : env.FREEHANDS_DEV_USER;
  let discovery = null;
  let discoveryExpiresAt = 0;
  let discoveryInFlight = null;

  async function oidcMetadata() {
    if (!oidcIssuer) throw new AuthConfigError("OIDC_ISSUER is not set");
    if (discovery && now() < discoveryExpiresAt) {
      return discovery;
    }
    // Single-flight: concurrent logins share one refresh instead of each
    // fetching discovery for themselves.
    discoveryInFlight ??= (async () => {
      const response = await fetchImpl(
        `${oidcIssuer}/.well-known/openid-configuration`,
      );
      if (!response.ok) {
        throw new AuthConfigError(
          `OIDC discovery failed with HTTP ${response.status}`,
        );
      }
      const metadata = await response.json();
      discovery = metadata;
      discoveryExpiresAt = now() + DISCOVERY_TTL_MS;
      return metadata;
    })().finally(() => {
      discoveryInFlight = null;
    });
    return discoveryInFlight;
  }

  return {
    publicUrl,
    redirectUri,
    devUser,
    provider: oidcIssuer ? "oidc" : githubClientId ? "github" : devUser ? "dev" : null,

    async authorizeUrl(state, { codeChallenge } = {}) {
      if (oidcIssuer) {
        const metadata = await oidcMetadata();
        const url = new URL(metadata.authorization_endpoint);
        url.searchParams.set("response_type", "code");
        url.searchParams.set("client_id", oidcClientId ?? "");
        url.searchParams.set("redirect_uri", redirectUri);
        url.searchParams.set("scope", "openid email profile");
        url.searchParams.set("state", state);
        if (codeChallenge) {
          url.searchParams.set("code_challenge", codeChallenge);
          url.searchParams.set("code_challenge_method", "S256");
        }
        return url.toString();
      }
      if (githubClientId) {
        const url = new URL(GITHUB_AUTHORIZE_URL);
        url.searchParams.set("client_id", githubClientId);
        url.searchParams.set("redirect_uri", redirectUri);
        url.searchParams.set("scope", "read:user user:email");
        url.searchParams.set("state", state);
        return url.toString();
      }
      throw new AuthConfigError(
        "No OAuth/OIDC provider configured (set GITHUB_CLIENT_ID/SECRET or OIDC_ISSUER/CLIENT_ID/SECRET)",
      );
    },

    async exchange(code, { codeVerifier } = {}) {
      if (oidcIssuer) {
        const metadata = await oidcMetadata();
        const body = new URLSearchParams({
          grant_type: "authorization_code",
          code,
          redirect_uri: redirectUri,
          client_id: oidcClientId ?? "",
          client_secret: oidcClientSecret ?? "",
        });
        if (codeVerifier) {
          body.set("code_verifier", codeVerifier);
        }
        const tokenResponse = await fetchImpl(metadata.token_endpoint, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body,
        });
        if (!tokenResponse.ok) {
          throw new AuthConfigError(
            `OIDC token exchange failed with HTTP ${tokenResponse.status}`,
          );
        }
        const tokens = await tokenResponse.json();
        const userResponse = await fetchImpl(metadata.userinfo_endpoint, {
          headers: { authorization: `Bearer ${tokens.access_token}` },
        });
        if (!userResponse.ok) {
          throw new AuthConfigError(
            `OIDC userinfo failed with HTTP ${userResponse.status}`,
          );
        }
        const profile = await userResponse.json();
        return {
          provider: "oidc",
          subject: String(profile.sub),
          email: profile.email ?? "",
          name: profile.name ?? profile.preferred_username ?? "",
        };
      }

      if (!githubClientId || !githubClientSecret) {
        throw new AuthConfigError("GitHub OAuth is not configured");
      }
      const tokenResponse = await fetchImpl(GITHUB_TOKEN_URL, {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          client_id: githubClientId,
          client_secret: githubClientSecret,
          code,
          redirect_uri: redirectUri,
        }),
      });
      if (!tokenResponse.ok) {
        throw new AuthConfigError(
          `GitHub token exchange failed with HTTP ${tokenResponse.status}`,
        );
      }
      const tokens = await tokenResponse.json();
      if (!tokens.access_token) {
        throw new AuthConfigError("GitHub did not return an access token");
      }
      const headers = {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${tokens.access_token}`,
        "user-agent": "freehands-control-plane",
      };
      const userResponse = await fetchImpl(GITHUB_USER_URL, { headers });
      if (!userResponse.ok) {
        throw new AuthConfigError(
          `GitHub user lookup failed with HTTP ${userResponse.status}`,
        );
      }
      const profile = await userResponse.json();
      let email = profile.email ?? "";
      if (!email) {
        const emailsResponse = await fetchImpl(GITHUB_EMAILS_URL, { headers });
        if (emailsResponse.ok) {
          const emails = await emailsResponse.json();
          email =
            emails.find((item) => item.primary && item.verified)?.email ??
            emails.find((item) => item.verified)?.email ??
            "";
        }
      }
      return {
        provider: "github",
        subject: String(profile.id),
        email,
        name: profile.name ?? profile.login ?? "",
      };
    },
  };
}
