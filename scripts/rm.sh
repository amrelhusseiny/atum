#!/usr/bin/env bash
#
# rm.sh - destroy an instance and everything it owns.
#
#   ./scripts/rm.sh demo
#
# A wrapper around `atum destroy`: the console deletes the deployment, the
# services, the ingresses, the hosts, the secrets, the volumes and the ssh key.
# Deleting the deployment by hand, as this script used to, left the rest behind.
#
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
OC="${SCRIPT_DIR}/../atum"

NAME=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    -h|--help)
      echo "Usage: $(basename "$0") <name>"
      echo
      echo "Destroy an instance and all of its state."
      exit 0 ;;
    -*)
      echo "error: unknown option '$1'" >&2; exit 2 ;;
    *)
      NAME="$1"; shift ;;
  esac
done

[[ -n "${NAME}" ]] || { echo "error: an instance name is required" >&2; exit 2; }

exec "${OC}" destroy "${NAME}"
