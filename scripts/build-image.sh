#!/usr/bin/env bash
#
# build-image.sh - build and push the optional instance image.
#
#   ./scripts/build-image.sh ghcr.io/you/opencode-instance:1
#
# The image is node + sshd + tmux + socat, so an instance starts without
# `apk add`. It is optional: set INSTANCE_IMAGE in config.env to use it, and
# leave it empty to keep the stock node image.
#
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
cd "${REPO_ROOT}"

TAG="${1:-}"
[[ -n "${TAG}" ]] || { echo "usage: $(basename "$0") <registry/image:tag>" >&2; exit 2; }

if [[ -f config.env ]]; then
  # shellcheck disable=SC1091
  source config.env
fi
NODE_IMAGE="${NODE_IMAGE:-node:26.13.0-alpine}"

command -v docker >/dev/null 2>&1 || { echo "error: docker is not installed" >&2; exit 2; }
docker info >/dev/null 2>&1 || { echo "error: the docker daemon does not answer" >&2; exit 2; }

case "$(uname -m)" in
  x86_64|amd64)   PLATFORM=linux/amd64 ;;
  aarch64|arm64)  PLATFORM=linux/arm64 ;;
  *)              PLATFORM="" ;;
esac

ARGS=(build --pull --build-arg "NODE_IMAGE=${NODE_IMAGE}" -f opencode/Dockerfile.instance -t "${TAG}")
[[ -n "${PLATFORM}" ]] && ARGS+=(--platform "${PLATFORM}")

echo "==> building ${TAG}${PLATFORM:+ (${PLATFORM})} from ${NODE_IMAGE}"
docker "${ARGS[@]}" .

echo "==> pushing ${TAG}"
docker push "${TAG}"

cat <<MSG

  Built and pushed ${TAG}

  To use it for every new instance, add to config.env:

    INSTANCE_IMAGE=${TAG}

  then ./scripts/deploy.sh (the console picks it up; running instances keep
  the image they were made with).
MSG
