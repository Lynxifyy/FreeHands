#!/usr/bin/env bash
# Minimal Mobilebox REST helper. Requires MOBILESANDBOX_API_KEY in the env.
# Never prints the key.
set -euo pipefail

api="https://mobilebox.dev/v1"
key="${MOBILESANDBOX_API_KEY:-}"

if [ -z "$key" ]; then
  echo "MOBILESANDBOX_API_KEY is not set" >&2
  exit 1
fi

auth=(-H "Authorization: Bearer ${key}")

require_id() {
  local id="${1:-}"
  if [[ ! "$id" =~ ^[A-Za-z0-9_-]+$ ]]; then
    echo "invalid phone id: expected letters, digits, _ or -" >&2
    exit 2
  fi
  printf '%s' "$id"
}

usage() {
  cat <<'USAGE'
Usage:
  phone.sh create [name]   create an Android phone and print its id + viewer URL
  phone.sh observe <id>    print the current screen
  phone.sh shot <id> <out> save a screenshot PNG to <out>
  phone.sh act <id> <json> run a JSON array of actions
  phone.sh park <id>       park the phone (free, keeps state)
  phone.sh delete <id>     delete the phone
USAGE
}

cmd="${1:-}"
case "$cmd" in
  create)
    name="${2:-freehands-review}"
    body="$(jq -nc --arg name "$name" '{name: $name}')"
    curl -fsS -X POST "${api}/phones?wait=ready" "${auth[@]}" \
      -H 'content-type: application/json' -d "$body"
    ;;
  observe)
    id="$(require_id "${2:-}")"
    curl -fsS "${api}/phones/${id}/observe" "${auth[@]}"
    ;;
  shot)
    id="$(require_id "${2:-}")"
    out="${3:?output path required}"
    mkdir -p "$(dirname "$out")"
    curl -fsS "${api}/phones/${id}/screenshot" "${auth[@]}" -o "$out"
    if ! file --brief --mime-type "$out" | grep -q '^image/png$'; then
      echo "screenshot response was not a PNG" >&2
      rm -f "$out"
      exit 1
    fi
    echo "saved ${out}"
    ;;
  act)
    id="$(require_id "${2:-}")"
    payload="${3:?actions JSON required}"
    jq -e 'type == "array"' >/dev/null <<<"$payload"
    curl -fsS -X POST "${api}/phones/${id}/actions" "${auth[@]}" \
      -H 'content-type: application/json' \
      -d "$(jq -nc --argjson actions "$payload" '{actions: $actions}')"
    ;;
  park)
    id="$(require_id "${2:-}")"
    curl -fsS -X POST "${api}/phones/${id}/park" "${auth[@]}"
    ;;
  delete)
    id="$(require_id "${2:-}")"
    curl -fsS -X DELETE "${api}/phones/${id}" "${auth[@]}"
    ;;
  *)
    usage
    exit 2
    ;;
esac
