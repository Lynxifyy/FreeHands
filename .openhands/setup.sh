#!/usr/bin/env bash

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
ENV_FILE="$REPO_ROOT/.env"

cd "$REPO_ROOT" || exit 1

# Install uv if not present (required for running agent-server via uvx).
# Pinned and checksum-verified: never pipe a remote installer into a shell.
UV_VERSION="0.13.12"
install_uv() {
  local arch checksum target tmp
  arch="$(uname -m)"
  case "$arch" in
    x86_64) target="x86_64-unknown-linux-gnu"; checksum="0bc2e0afabc7791518b20545e54bc5dec8c401b4063ce4b5060133a73210f8ee" ;;
    aarch64|arm64) target="aarch64-unknown-linux-gnu"; checksum="33566e9a9736a658745e843cae59e9d749c46b370ec1a96394a1bbae4cfc64bc" ;;
    *) echo "Unsupported architecture for pinned uv: $arch" >&2; return 1 ;;
  esac
  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' RETURN
  curl -fsSL "https://github.com/astral-sh/uv/releases/download/${UV_VERSION}/uv-${target}.tar.gz" -o "$tmp/uv.tar.gz"
  echo "${checksum}  $tmp/uv.tar.gz" | sha256sum -c -
  tar -xzf "$tmp/uv.tar.gz" -C "$tmp"
  mkdir -p "$HOME/.local/bin"
  install -m 0755 "$tmp/uv-${target}/uv" "$tmp/uv-${target}/uvx" "$HOME/.local/bin/"
}

if ! command -v uvx &> /dev/null; then
  echo "Installing uv ${UV_VERSION}..."
  install_uv
  export PATH="$HOME/.local/bin:$PATH"

  if ! command -v uvx &> /dev/null; then
    echo "Warning: uv installed but uvx not found in PATH."
    echo "You may need to add ~/.local/bin to your PATH:"
    echo '  export PATH="$HOME/.local/bin:$PATH"'
  fi
fi

# Always run npm ci to ensure dependencies are installed and up-to-date.
# This is idempotent and ensures hooks (like on_stop.sh) have access to
# npm scripts like lint and test.
npm ci

if [ ! -f "$ENV_FILE" ]; then
  cp .env.sample "$ENV_FILE"
fi

if ! grep -Eq '^[[:space:]]*VITE_WORKING_DIR=' "$ENV_FILE"; then
  printf '\nVITE_WORKING_DIR="%s"\n' "$REPO_ROOT" >> "$ENV_FILE"
fi

if [ ! -f src/i18n/declaration.ts ]; then
  npm run make-i18n
fi
