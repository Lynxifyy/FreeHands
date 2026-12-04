#!/usr/bin/env bash
# Read-only repository health snapshot. Prints facts; it never edits files.
set -euo pipefail

root="${1:-.}"
cd "$root"

echo "## Repository"
git rev-parse --show-toplevel 2>/dev/null || echo "(not a git repository)"
echo "branch: $(git branch --show-current 2>/dev/null || echo '-')"
echo "head:   $(git rev-parse --short HEAD 2>/dev/null || echo '-')"
echo

echo "## Working tree"
git status --short 2>/dev/null | head -40 || true
echo

echo "## Recent commits"
git log --oneline -20 2>/dev/null || true
echo

echo "## TODO / FIXME / HACK"
grep -rInE 'TODO|FIXME|HACK' \
  --exclude-dir=.git --exclude-dir=node_modules --exclude-dir=dist \
  --exclude-dir=build --exclude-dir=.venv --exclude-dir=venv \
  . 2>/dev/null | cut -d: -f1 | sort | uniq -c | sort -rn | head -30 || true
echo

echo "## Project commands"
if [ -f package.json ] && command -v node >/dev/null 2>&1; then
  node -e 'try { const s=require("./package.json").scripts||{}; for (const [k,v] of Object.entries(s)) console.log(`${k}: ${v}`) } catch (e) { console.error("invalid package.json") }'
fi
if [ -f Makefile ]; then
  echo "--- Makefile targets ---"
  grep -E '^[A-Za-z0-9_.-]+:' Makefile | cut -d: -f1 | sort -u | head -40
fi
if [ -f pyproject.toml ]; then
  echo "--- pyproject ---"
  grep -nE '^\[(project|tool\.(poetry|pdm|hatch|pytest|ruff|mypy))' pyproject.toml | head -20 || true
fi
echo

echo "## Dependency freshness"
found_manifest=0
if [ -f package-lock.json ] && command -v npm >/dev/null 2>&1; then
  found_manifest=1
  npm outdated --long 2>&1 | head -40 || true
fi
if [ -f pyproject.toml ] && command -v uv >/dev/null 2>&1; then
  found_manifest=1
  uv pip list --outdated 2>&1 | head -40 || true
fi
if [ -f go.mod ] && command -v go >/dev/null 2>&1; then
  found_manifest=1
  go list -u -m all 2>&1 | head -40 || true
fi
if [ -f Cargo.toml ]; then
  found_manifest=1
  if command -v cargo >/dev/null 2>&1; then
    cargo outdated 2>&1 | head -40 || true
  else
    echo "(Cargo.toml found but cargo is not installed)"
  fi
fi
if [ "$found_manifest" -eq 0 ]; then
  echo "(no recognised lockfile)"
fi
