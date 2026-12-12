#!/usr/bin/env bash
#
# mcp.sh - run the console's MCP server with a token it mints and revokes.
#
#   ./scripts/mcp.sh
#
# Point an MCP client at this command (stdio). It reads the console's address
# and password from ~/.ocrc or the environment, mints a short-lived token named
# after this machine, runs the server, and revokes the token when it exits.
#
#   {"command":"./scripts/mcp.sh"}   in the client's mcp config
#
# A client that cannot run a command can use the console itself: POST /mcp
# speaks the same tools over Streamable HTTP. See "An MCP server" in README.
#
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
CONFIG_FILE="${OC_CONFIG:-${HOME}/.ocrc}"
if [[ -f "${CONFIG_FILE}" ]]; then
  # shellcheck disable=SC1090
  source "${CONFIG_FILE}"
fi
: "${OC_CONSOLE:=}"
: "${OC_USER:=opencode}"
: "${OC_PASSWORD:=}"
# The console's CA, when it is on https with one of its own. curl needs it
# named; Node's fetch does not read the system store, so NODE_EXTRA_CA_CERTS
# gives the MCP server the same trust without touching the host.
: "${OC_CA:=${CONSOLE_CA_FILE:-${HOME}/.opencode-sandbox-ca.crt}}"

[[ -n "${OC_CONSOLE}" ]] || { echo "set OC_CONSOLE (or write it to ${CONFIG_FILE})" >&2; exit 2; }
[[ -n "${OC_PASSWORD}" ]] || { echo "set OC_PASSWORD (or write it to ${CONFIG_FILE})" >&2; exit 2; }

CURL_CA=()
if [[ -n "${OC_CA}" && -f "${OC_CA}" ]]; then
  CURL_CA=(--cacert "${OC_CA}")
  export NODE_EXTRA_CA_CERTS="${OC_CA}"
fi

HOST="$(hostname -s 2>/dev/null | tr -cd 'a-z0-9-' | cut -c1-20)"
PREFIX="mcp-${HOST}-"
NAME="${PREFIX}$$"
NAME="${NAME:0:40}"

# A client that is reloaded or killed can leave its old token behind: the
# EXIT trap never runs for SIGKILL. Before minting, drop same-host tokens whose
# process is gone. The token's TTL is a second backstop.
cleanup_stale() {
  local list name pid
  list="$(curl -sS -m 10 "${CURL_CA[@]}" -u "${OC_USER}:${OC_PASSWORD}" \
    "${OC_CONSOLE}/api/v1/tokens" 2>/dev/null || true)"
  for name in $(printf '%s' "${list}" | PREFIX="${PREFIX}" python3 -c '
import json, os, sys
prefix = os.environ["PREFIX"]
try:
    tokens = json.load(sys.stdin)
except Exception:
    sys.exit(0)
for token in tokens:
    name = token.get("name", "")
    if name.startswith(prefix):
        print(name)
' 2>/dev/null || true); do
    pid="${name##*-}"
    [[ "${pid}" =~ ^[0-9]+$ ]] || continue
    kill -0 "${pid}" 2>/dev/null && continue
    curl -sS -m 10 "${CURL_CA[@]}" -u "${OC_USER}:${OC_PASSWORD}" -X DELETE \
      "${OC_CONSOLE}/api/v1/tokens/${name}" >/dev/null 2>&1 || true
  done
}
cleanup_stale

TOKEN="$(curl -sS -m 20 "${CURL_CA[@]}" -u "${OC_USER}:${OC_PASSWORD}" -X POST \
  -H 'content-type: application/json' \
  -d "{\"name\":\"${NAME}\",\"scopes\":[\"read\",\"write\"],\"ttlSeconds\":86400}" \
  "${OC_CONSOLE}/api/v1/tokens" \
  | python3 -c 'import json,sys; print(json.load(sys.stdin).get("token",""))' 2>/dev/null)"
[[ -n "${TOKEN}" ]] || { echo "the console did not issue a token" >&2; exit 2; }

revoke() {
  curl -sS -m 10 "${CURL_CA[@]}" -u "${OC_USER}:${OC_PASSWORD}" -X DELETE \
    "${OC_CONSOLE}/api/v1/tokens/${NAME}" >/dev/null 2>&1 || true
}

# Do not exec: that would replace this shell and discard the EXIT trap, which
# is exactly how 28 mcp-* tokens were left behind. Run node as a child and
# keep the shell alive until it exits.
cleanup() {
  if [[ -n "${child:-}" ]]; then
    kill "${child}" 2>/dev/null || true
    wait "${child}" 2>/dev/null || true
  fi
  revoke
}
trap cleanup EXIT INT TERM

OC_CONSOLE="${OC_CONSOLE}" OC_TOKEN="${TOKEN}" node "${REPO_ROOT}/mcp/console-mcp.mjs" <&0 &
child=$!
wait "${child}" || true
