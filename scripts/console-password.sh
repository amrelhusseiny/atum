#!/usr/bin/env bash
#
# console-password.sh - set or rotate the console password.
#
#   ./scripts/console-password.sh                # show the current one
#   ./scripts/console-password.sh <password>    # set a new one
#   ./scripts/console-password.sh --random       # generate one
#
# The console is behind HTTP basic auth. The password is stored in a
# Kubernetes Secret, and the pod is rolled so the new one takes effect.
#
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
source "${SCRIPT_DIR}/lib.sh"

load_config
require_kubectl

if ! kubectl -n "${NAMESPACE}" get deployment "${CONSOLE_NAME}" >/dev/null 2>&1; then
  die "the console is not deployed yet - run ./scripts/deploy.sh first"
fi

show() {
  local pw user
  pw="$(kubectl -n "${NAMESPACE}" get secret "${CONSOLE_NAME}-auth" -o jsonpath='{.data.password}' | base64 -d)"
  user="$(kubectl -n "${NAMESPACE}" get secret "${CONSOLE_NAME}-auth" -o jsonpath='{.data.username}' | base64 -d)"
  : "${user:=${CONSOLE_USER:-opencode}}"
  cat <<EOF

  Console:  http://${CONSOLE_NAME}.${BASE_DOMAIN}
  Login:    ${user} / ${pw}

EOF
}

case "${1:-}" in
  ""|--show)
    show
    ;;
  --random)
    NEW="$(random_password)"
    "${SCRIPT_DIR}/deploy.sh" --console-password "${NEW}" >/dev/null
    log "new password set"
    show
    ;;
  -*)
    echo "error: unknown option '$1'" >&2
    exit 2
    ;;
  *)
    "${SCRIPT_DIR}/deploy.sh" --console-password "$1" >/dev/null
    log "password set"
    show
    ;;
esac
