# FreeHands Cloud control plane

A small, dependency-light Node service that gives the self-hosted stack a
sovereign identity and state layer instead of one shared `SESSION_API_KEY`:

- GitHub OAuth or any OpenID Connect provider.
- Opaque, database-backed sessions in an HttpOnly, SameSite=Lax cookie.
- Per-user settings, organizations, app conversations and sandboxes.
- Organization membership checks on every scoped read and write.

It deliberately does **not** run agent sandboxes. Those remain on the Agent
Server; this service is the account, org and metadata boundary in front of it.

## Routes

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/healthz` | Liveness |
| `GET/POST` | `/api/authenticate` | Start login (`?return_to=/canvas`) |
| `GET` | `/api/authenticate/callback` | OAuth/OIDC callback |
| `POST` | `/api/authenticate/logout` | Delete the session |
| `GET` | `/api/v1/me` | Current user and organizations |
| `GET/POST` | `/api/organizations` | List or create organizations |
| `GET/PUT` | `/api/v1/settings?org_id=` | Personal or organization settings |
| `GET/POST` | `/api/v1/app-conversations?org_id=` | Conversation metadata |
| `DELETE` | `/api/v1/app-conversations/:id?org_id=` | Delete conversation metadata |
| `GET/POST` | `/api/v1/sandboxes?org_id=` | Sandbox metadata |

All state routes require a session. A request for an organization the user does
not belong to gets `403`; a missing session gets `401`.

## Configuration

| Variable | Required | Meaning |
|---|---|---|
| `DATABASE_URL` | yes | PostgreSQL connection string |
| `PUBLIC_URL` | yes | Public origin, e.g. `https://api.example.com` |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | one provider | GitHub OAuth app |
| `OIDC_ISSUER` / `OIDC_CLIENT_ID` / `OIDC_CLIENT_SECRET` | one provider | Any OIDC provider; wins over GitHub |
| `SESSION_TTL_SECONDS` | no | Session lifetime, default 30 days |
| `PORT` / `HOST` | no | Listen address, default `0.0.0.0:8787` |
| `FREEHANDS_DEV_USER` | dev only | Development identity; ignored when `NODE_ENV=production` |

The OAuth app's callback URL must be `${PUBLIC_URL}/api/authenticate/callback`.

## Run

```bash
npm ci
DATABASE_URL=postgres://... PUBLIC_URL=http://localhost:8787 \
FREEHANDS_DEV_USER=dev npm start
```

The schema is applied on startup (`schema.sql`), so a fresh database needs no
separate migration step.

## Test

```bash
npm test
```

Tests use the in-memory store and a fake OAuth provider; no PostgreSQL is
required.
