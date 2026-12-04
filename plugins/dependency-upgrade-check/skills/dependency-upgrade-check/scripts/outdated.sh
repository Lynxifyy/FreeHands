#!/usr/bin/env bash
# Read-only dependency freshness + vulnerability snapshot.
set -euo pipefail

cd "${1:-.}"

found=0
show() {
  local title="$1"
  shift
  local output status
  echo "## ${title}"
  if output="$("$@" 2>&1)"; then
    printf '%s\n' "$output"
  else
    status=$?
    printf '%s\n' "$output"
    echo "(exited ${status}; registry or manifest error above)" >&2
  fi
  echo
}

if [ -f package.json ] && command -v npm >/dev/null 2>&1; then
  found=1
  show "npm outdated" npm outdated --long
  show "npm audit (high and above)" npm audit --audit-level=high
fi
if [ -f pyproject.toml ] && command -v uv >/dev/null 2>&1; then
  found=1
  show "Python outdated" uv pip list --outdated
fi
if [ -f requirements.txt ]; then
  found=1
  show "Python outdated (pip)" python3 -m pip list --outdated
fi
if [ -f go.mod ] && command -v go >/dev/null 2>&1; then
  found=1
  show "Go modules with updates" go list -u -m all
fi
if [ -f Cargo.toml ] && command -v cargo >/dev/null 2>&1; then
  found=1
  if command -v cargo-outdated >/dev/null 2>&1; then
    show "Cargo outdated" cargo outdated
  else
    echo "## Cargo outdated"
    echo "cargo-outdated is not installed; install it with 'cargo install cargo-outdated'."
    echo
  fi
fi
if [ "$found" -eq 0 ]; then
  echo "No supported dependency manifest found."
fi
