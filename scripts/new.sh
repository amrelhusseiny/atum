#!/usr/bin/env bash
#
# new.sh - create an instance.
#
#   ./scripts/new.sh demo
#   ./scripts/new.sh demo --model deepseek/deepseek-v4-flash --provider commandcode
#
# A wrapper around `atum create`: the console owns creation now, so there is one
# code path, the same one the UI uses. Nothing is rendered to disk and no
# password is written anywhere but the instance's Secret.
#
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
OC="${SCRIPT_DIR}/../atum"

usage() {
  cat <<EOF
Usage: $(basename "$0") <name> [options]

  --model <model>       Default model
  --password <pw>       Basic auth password (default: generated)
  --provider <id>       The provider the model runs on
  --persistent          Keep the sessions and the workspace in volumes
  -h, --help            This help

The node ports are picked by the cluster and shown in the console.
EOF
}

NAME=""
ARGS=()

while [[ $# -gt 0 ]]; do
  case "$1" in
    --model|--password|--provider)
      ARGS+=("$1" "${2:-}"); shift 2 ;;
    --harness)
      echo "error: instances always run OpenCode now; --harness is gone" >&2
      exit 2 ;;
    --persistent)
      ARGS+=("$1"); shift ;;
    --node-port|--ssh-node-port)
      echo "error: $1 is gone - the cluster picks the ports, the console shows them" >&2
      exit 2 ;;
    --no-wait)
      shift ;; # the console waits for the rollout itself
    -h|--help)
      usage; exit 0 ;;
    -*)
      echo "error: unknown option '$1'" >&2; usage >&2; exit 2 ;;
    *)
      NAME="$1"; shift ;;
  esac
done

[[ -n "${NAME}" ]] || { echo "error: an instance name is required" >&2; usage >&2; exit 2; }

exec "${OC}" create "${NAME}" "${ARGS[@]+"${ARGS[@]}"}"
