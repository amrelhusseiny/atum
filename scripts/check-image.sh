#!/usr/bin/env bash
#
# check-image.sh - build the optional instance image and smoke it.
#
# This catches a broken base image, a missing Alpine package, or a runtime
# that does not actually start. It does not push anything.
#
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
cd "${REPO_ROOT}"

if [[ -f config.env ]]; then
  # shellcheck disable=SC1091
  source config.env
fi
NODE_IMAGE="${NODE_IMAGE:-node:26.13.0-alpine}"
EXPECTED_NODE_MAJOR="${EXPECTED_NODE_MAJOR:-26}"
TAG="${1:-opencode-instance:ci}"

command -v docker >/dev/null 2>&1 || { echo "error: docker is not installed" >&2; exit 2; }
docker info >/dev/null 2>&1 || { echo "error: the docker daemon does not answer" >&2; exit 2; }

echo "==> building ${TAG} from ${NODE_IMAGE}"
docker build --pull \
  --build-arg NODE_IMAGE="${NODE_IMAGE}" \
  -f opencode/Dockerfile.instance \
  -t "${TAG}" .

echo "==> checking the runtime and instance tools"
docker run --rm -e EXPECTED_NODE_MAJOR="${EXPECTED_NODE_MAJOR}" "${TAG}" sh -c '
  set -eu
  node --version
  major="$(node -p "process.versions.node.split(\".\")[0]")"
  [ "${major}" = "${EXPECTED_NODE_MAJOR}" ] || {
    echo "expected node ${EXPECTED_NODE_MAJOR}, got ${major}" >&2
    exit 1
  }
  npm --version >/dev/null
  for cmd in sshd tmux socat git; do
    command -v "${cmd}" >/dev/null 2>&1 || { echo "missing ${cmd}" >&2; exit 1; }
  done
'

echo "==> ok"
