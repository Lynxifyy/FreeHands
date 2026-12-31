# syntax=docker/dockerfile:1.7

# ═══════════════════════════════════════════════════════════════════════════════
# agent-canvas all-in-one Docker image
#
# Combines three services into a single image:
#   1. Agent Server  — from ghcr.io/openhands/agent-server (upstream SDK image)
#   2. Automation    — installed via pip from openhands-automation
#   3. Frontend      — agent-canvas static build served by Node.js
#
# The entrypoint starts all three services and an ingress proxy that unifies
# them behind a single port (default 8000):
#   /api/automation/*  → automation backend (:18001)
#   /api/*, /sockets   → agent server (:18000)
#   /* (default)       → static frontend + SPA fallback
# ═══════════════════════════════════════════════════════════════════════════════

# ── Build args ────────────────────────────────────────────────────────────────
# No hardcoded defaults — values are derived from config/defaults.json.
# CI passes these via --build-arg; for local builds use:
#   node scripts/docker-build.mjs          (recommended, reads JSON for you)
#   docker build --build-arg AGENT_SERVER_IMAGE=... --build-arg AUTOMATION_VERSION=... -f docker/Dockerfile .
ARG AGENT_SERVER_IMAGE
ARG AGENT_SERVER_VERSION
ARG AUTOMATION_VERSION

# ── Stage 1: Build frontend ──────────────────────────────────────────────────
FROM node:24-slim AS frontend-build

WORKDIR /build

# Cache-friendly: package files first
COPY package.json package-lock.json ./
# The client is pinned with `file:vendor/...`, so it must exist before npm ci.
COPY vendor/ ./vendor/
RUN npm ci

# Copy everything needed for the build
COPY . .

# Build the static frontend.
# VITE_POSTHOG_API_KEY is a public client key baked into the bundle. CI passes
# production for tagged releases and staging for PR/main images.
# VITE_BASE_PATH is baked into React Router/Vite so the Docker image serves
# Canvas under the Cloud subpath instead of a dedicated hostname.
ARG VITE_POSTHOG_API_KEY=""
ARG VITE_BASE_PATH="/canvas"
ENV VITE_POSTHOG_API_KEY=${VITE_POSTHOG_API_KEY}
ENV VITE_BASE_PATH=${VITE_BASE_PATH}
RUN npm run build

# ── Stage 1b: Generate shell-sourceable defaults from config/defaults.json ──
# This avoids needing jq/python at container runtime to parse the JSON.
FROM node:24-slim AS config-gen
COPY config/defaults.json /tmp/
RUN node -e " \
  const c = JSON.parse(require('fs').readFileSync('/tmp/defaults.json','utf-8')); \
  const lines = [ \
    'CONFIG_AGENT_SERVER_PORT=' + c.ports.agentServer, \
    'CONFIG_AUTOMATION_PORT=' + c.ports.automation, \
    'CONFIG_PROXY_PORT=' + c.ports.proxy, \
    'CONFIG_VSCODE_PORT=' + c.ports.vscode, \
    'CONFIG_STATE_SUBDIR=' + c.paths.stateSubdir, \
    'CONFIG_CONVERSATIONS=' + c.paths.conversations, \
    'CONFIG_BASH_EVENTS=' + c.paths.bashEvents, \
    'CONFIG_AUTOMATION_DB=' + c.paths.automationDb, \
    'CONFIG_CANVAS_BASE_PATH=' + c.paths.canvasBasePath, \
    'CONFIG_VSCODE_BASE_PATH=' + c.paths.vscodeBasePath, \
    'CONFIG_POSTHOG_API_KEY=' + c.telemetry.posthogApiKey, \
    'CONFIG_POSTHOG_HOST=' + c.telemetry.posthogHost, \
  ]; \
  require('fs').writeFileSync('/tmp/defaults.env', lines.join('\n') + '\n'); \
"

# ── Stage 2: Combined image ──────────────────────────────────────────────────
FROM ${AGENT_SERVER_IMAGE} AS final

ARG AUTOMATION_VERSION
ARG AGENT_SERVER_VERSION
# SDK source installed over the agent-server base image. The defaults mirror
# config/defaults.json (`sdkSource`): the fork carrying the DeepSeek v4/DSML
# and announced-action fixes. docker.yml passes both from that config; the
# values here keep a direct `docker build` on the same fork. Pass an empty
# AGENT_SERVER_SDK_GIT_REF to keep the base image's stock SDK.
ARG AGENT_SERVER_SDK_GIT_REPO="https://github.com/Lynxifyy/software-agent-sdk-2.0"
ARG AGENT_SERVER_SDK_GIT_REF="5a30018ee1e10efa8bce09a83f469159540c7ccd"
# litellm fork installed alongside the SDK so the DeepSeek V4/V4.1 model-map
# entries FreeHands relies on are present. Mirrors config/defaults.json
# (`litellmSource`). Pass an empty LITELLM_GIT_REF to keep stock PyPI litellm.
ARG LITELLM_GIT_REPO="https://github.com/Lynxifyy/litellm-2.0"
ARG LITELLM_GIT_REF="4839f723abd9a656fcfe6c62ee4acd676a4f9544"
ARG OPENHANDS_BUILD_GIT_SHA=unknown
ARG OPENHANDS_BUILD_GIT_REF=unknown
ARG VITE_BASE_PATH="/canvas"
ARG VITE_POSTHOG_API_KEY=""

ARG AGENT_CANVAS_VERSION=dev
# OpenCode ACP provider installed on top of the base image so Complex Code works
# out of the box. Keep in lockstep with the SDK catalog (OPENCODE_VERSION).
ARG OPENCODE_VERSION=1.18.23
LABEL org.opencontainers.image.title="freehands-agent-canvas"
LABEL org.opencontainers.image.description="All-in-one FreeHands: Agent Server + Automation + Frontend + coding agents"
LABEL org.opencontainers.image.source="https://github.com/Lynxifyy/FreeHands"
LABEL org.opencontainers.image.version="${AGENT_CANVAS_VERSION}"
LABEL org.opencontainers.image.revision="${OPENHANDS_BUILD_GIT_SHA}"

ENV AGENT_CANVAS_BUILD_GIT_SHA=${OPENHANDS_BUILD_GIT_SHA}
ENV AGENT_CANVAS_BUILD_GIT_REF=${OPENHANDS_BUILD_GIT_REF}
ENV AGENT_CANVAS_BASE_PATH=${VITE_BASE_PATH}
ENV VITE_POSTHOG_API_KEY=${VITE_POSTHOG_API_KEY}

# Runtime tuning for three concurrent chats per user: unbuffered logs (so a
# crashed tool call is visible immediately), no .pyc churn on the read-mostly
# image, a bounded glibc arena count so several agent processes share memory
# instead of fragmenting it, and a thread pool large enough for parallel bash
# and file work.
ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    MALLOC_ARENA_MAX=2 \
    UV_THREADPOOL_SIZE=64 \
    FREEHANDS_MAX_ACTIVE_CHATS=3 \
    LITELLM_LOCAL_MODEL_COST_MAP=True

USER root

# Refresh inherited packages so the final image includes available security
# fixes. asyncpg publishes wheels for the supported Python and architectures
# and implements the PostgreSQL protocol directly, so no libpq package is needed.
ARG DEBIAN_SNAPSHOT=20260930T000000Z
RUN if command -v apt-get >/dev/null 2>&1; then \
      printf '%s\n' \
        'Types: deb' \
        "URIs: http://snapshot.debian.org/archive/debian/${DEBIAN_SNAPSHOT}/" \
        'Suites: trixie' \
        'Components: main' \
        'Signed-By: /usr/share/keyrings/debian-archive-keyring.gpg' \
        'Check-Valid-Until: no' \
        '' \
        'Types: deb' \
        "URIs: http://snapshot.debian.org/archive/debian-security/${DEBIAN_SNAPSHOT}/" \
        'Suites: trixie-security' \
        'Components: main' \
        'Signed-By: /usr/share/keyrings/debian-archive-keyring.gpg' \
        'Check-Valid-Until: no' \
        > /etc/apt/sources.list.d/debian.sources && \
      apt-get update && \
      apt-get upgrade -y --no-install-recommends && \
      apt-get install -y --no-install-recommends curl && \
      rm -rf /var/lib/apt/lists/*; \
    fi

# Install automation server and the tool models its SDK clients deserialize.
# Match openhands-tools to the SDK already provided by the agent-server image,
# just as the local Canvas launcher does.
RUN uv pip install --system "openhands-automation==${AUTOMATION_VERSION}" "openhands-tools==${AGENT_SERVER_VERSION}" 2>/dev/null \
    || pip install --no-cache-dir "openhands-automation==${AUTOMATION_VERSION}" "openhands-tools==${AGENT_SERVER_VERSION}"

RUN if [ -n "${AGENT_SERVER_SDK_GIT_REF}" ]; then \
      BASE_GIT_URL="git+${AGENT_SERVER_SDK_GIT_REPO}@${AGENT_SERVER_SDK_GIT_REF}" && \
      { uv pip install --system --force-reinstall \
          "${BASE_GIT_URL}#subdirectory=openhands-sdk" \
          "${BASE_GIT_URL}#subdirectory=openhands-tools" \
          "${BASE_GIT_URL}#subdirectory=openhands-workspace" \
        || pip install --force-reinstall \
          "${BASE_GIT_URL}#subdirectory=openhands-sdk" \
          "${BASE_GIT_URL}#subdirectory=openhands-tools" \
          "${BASE_GIT_URL}#subdirectory=openhands-workspace"; }; \
    fi

# The SDK reads litellm's model map to advertise model capabilities, so install
# the litellm fork (the DeepSeek V4/V4.1 entries upstream still lacks) on top
# of the agent-server base image's stock litellm.
RUN if [ -n "${LITELLM_GIT_REF}" ]; then \
      { uv pip install --system --force-reinstall \
          "git+${LITELLM_GIT_REPO}@${LITELLM_GIT_REF}" \
        || pip install --force-reinstall \
          "git+${LITELLM_GIT_REPO}@${LITELLM_GIT_REF}"; }; \
    fi

# FastAPI 0.165 calls `opentelemetry._logs.get_logger()` with positional
# version and provider arguments. opentelemetry-api 1.46 made them keyword-only,
# which turns every request into a TypeError. Keep the coherent 1.45 line until
# FastAPI accepts the 1.46 signature.
RUN uv pip install --system \
      "opentelemetry-api==1.45.0" \
      "opentelemetry-sdk==1.45.0" \
      "opentelemetry-proto==1.45.0" \
      "opentelemetry-semantic-conventions==0.66b0" \
      "opentelemetry-instrumentation==0.66b0" \
      "opentelemetry-instrumentation-threading==0.66b0" \
      "opentelemetry-exporter-otlp-proto-common==1.45.0" \
      "opentelemetry-exporter-otlp-proto-grpc==1.45.0" \
      "opentelemetry-exporter-otlp-proto-http==1.45.0" \
      "opentelemetry-exporter-otlp-common==0.66b0" \
      "opentelemetry-exporter-http-transport==0.66b0"

# ── ACP coding agents ────────────────────────────────────────────────────────
# The upstream agent-server base image preinstalls claude-code, codex and
# gemini-cli but not OpenCode. Complex Code runs OpenCode, so install it here
# and leave the npm cache warm: the SDK launches it with
# `npx -y --prefer-offline opencode-ai@<version> acp`, which then resolves
# without a network round-trip. The wrapper also makes `opencode` available on
# PATH for the ACP provider detection.
RUN if [ -x /acp-node/bin/npm ]; then \
      PATH="/acp-node/bin:$PATH" /acp-node/bin/npm install --global \
        "opencode-ai@${OPENCODE_VERSION}" && \
      printf '#!/bin/sh\nPATH="/acp-node/bin:$PATH" exec "/acp-node/bin/opencode" "$@"\n' \
        > /usr/local/bin/opencode && \
      chmod +x /usr/local/bin/opencode && \
      /usr/local/bin/opencode --version; \
    else \
      echo "Warning: /acp-node is unavailable; OpenCode was not installed" >&2; \
    fi

# Copy the frontend build output.
# react-router.config.ts unpacks build/client/ into build/ for non-Vercel builds.
COPY --from=frontend-build /build/build /opt/agent-canvas/frontend

# The marketing site ships with the image and is served at /canvas/site/.
COPY website /opt/agent-canvas/frontend/site
# Checkout modes vary; the runtime user must be able to read every asset.
RUN chmod -R a+rX /opt/agent-canvas/frontend/site

# Copy the static-server scripts and their production runtime deps.
COPY scripts/static-server.mjs /opt/agent-canvas/static-server.mjs
COPY scripts/bind-host.mjs /opt/agent-canvas/bind-host.mjs
COPY scripts/console-logger.mjs /opt/agent-canvas/console-logger.mjs
COPY scripts/security-headers.mjs /opt/agent-canvas/security-headers.mjs
COPY scripts/proxy-utils.mjs /opt/agent-canvas/proxy-utils.mjs
# static-server.mjs mounts the MARS web bridge, which pulls in these modules.
COPY scripts/http-body.mjs /opt/agent-canvas/http-body.mjs
COPY scripts/mars-web-bridge.mjs /opt/agent-canvas/mars-web-bridge.mjs
COPY scripts/mars-tunnel-bridge.mjs /opt/agent-canvas/mars-tunnel-bridge.mjs
COPY scripts/mars-api.mjs /opt/agent-canvas/mars-api.mjs
COPY scripts/mars-credentials.mjs /opt/agent-canvas/mars-credentials.mjs
COPY scripts/mars-oauth.mjs /opt/agent-canvas/mars-oauth.mjs
COPY scripts/mars-session.mjs /opt/agent-canvas/mars-session.mjs
COPY scripts/tunnel-client.mjs /opt/agent-canvas/tunnel-client.mjs
COPY scripts/tunnel-registry.mjs /opt/agent-canvas/tunnel-registry.mjs
COPY --from=frontend-build /build/node_modules/ws /opt/agent-canvas/node_modules/ws
COPY --from=frontend-build /build/node_modules/httpxy /opt/agent-canvas/node_modules/httpxy
COPY --from=frontend-build /build/node_modules/sirv /opt/agent-canvas/node_modules/sirv
COPY --from=frontend-build /build/node_modules/@polka /opt/agent-canvas/node_modules/@polka
COPY --from=frontend-build /build/node_modules/mrmime /opt/agent-canvas/node_modules/mrmime
COPY --from=frontend-build /build/node_modules/totalist /opt/agent-canvas/node_modules/totalist

# Copy the runtime-services-info builder (entrypoint.sh runs it as a CLI to
# emit the agent's <RUNTIME_SERVICES> block; same builder the dev stack uses).
COPY scripts/runtime-services-info.mjs /opt/agent-canvas/runtime-services-info.mjs

# Persisted conversations created before the client_tools migration still
# import canvas_ui_tool by qualname. Keep the compatibility module available;
# new conversations define canvas_ui_control through a JSON client tool.
COPY tools/ /opt/agent-canvas/tools/

# Copy generated defaults.env (from config/defaults.json via config-gen stage)
COPY --from=config-gen /tmp/defaults.env /opt/agent-canvas/defaults.env

# Copy the entrypoint
COPY docker/entrypoint.sh /opt/agent-canvas/entrypoint.sh
RUN chmod 0755 /opt/agent-canvas/entrypoint.sh

# Pre-create persistence directories with correct ownership so the
# openhands user can write to them even when Docker creates anonymous
# volumes (which default to root).
RUN mkdir -p /home/openhands/.openhands/agent-canvas/conversations \
             /home/openhands/.openhands/agent-canvas/bash_events \
             /home/openhands/.openhands/automation \
             /projects && \
    chown -R openhands:openhands /home/openhands/.openhands /projects

USER openhands

# Persistence volumes:
#   /home/openhands/.openhands — settings, secrets, conversations, automation DB
#   /projects                  — user code the agent can read/edit
# Bind-mount these for data to survive container restarts:
#   docker run -v ~/.openhands:/home/openhands/.openhands -v ~/projects:/projects ...
VOLUME ["/home/openhands/.openhands", "/projects"]

# The entrypoint starts all services and the ingress proxy.
# Port 8000 is the unified entry point.
EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=120s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8000/health || exit 1

ENTRYPOINT ["tini", "--", "/opt/agent-canvas/entrypoint.sh"]
