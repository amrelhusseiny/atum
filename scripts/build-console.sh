#!/usr/bin/env bash
#
# build-console.sh - build the console frontend and publish it to the cluster.
#
# The console ships as a single self contained HTML file inside a ConfigMap,
# so the pod runs a stock public image and needs no build on the target
# cluster. The built artifact is committed to the folder, so a redeploy does
# not need node at all.
#
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=lib.sh
source "${SCRIPT_DIR}/lib.sh"

load_config
require_kubectl

# A staged payload holds the console's code, base64ed, inside the repository.
# Whatever happens - including a failed kubectl - none may survive the run.
# shellcheck disable=SC2064
trap 'find "${REPO_ROOT}" -maxdepth 1 -name ".payload.*" \( -type d -o -type f \) -exec rm -rf {} + 2>/dev/null' EXIT

BUILD=1
FORCE=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --no-build) BUILD=0; shift ;;
    --force)    FORCE=1; shift ;;
    -h|--help)  echo "usage: $(basename "$0") [--no-build] [--force]"; exit 0 ;;
    *) echo "error: unknown option '$1'" >&2; exit 2 ;;
  esac
done

CONSOLE_DIR="${REPO_ROOT}/console"

if [[ "${BUILD}" -eq 1 ]]; then
  command -v npm >/dev/null 2>&1 || die "npm is not available - install node, or re-run with --no-build"
  if [[ ! -d "${CONSOLE_DIR}/node_modules" ]]; then
    log "installing the frontend dependencies"
    (cd "${CONSOLE_DIR}" && npm install --no-fund --no-audit) >/dev/null 2>&1 || \
      (cd "${CONSOLE_DIR}" && npm install --no-fund --no-audit) || true
    (cd "${CONSOLE_DIR}" && npm rebuild esbuild >/dev/null 2>&1) || true
  fi
  log "building the console"
  (cd "${CONSOLE_DIR}" && npm run build) 2>&1 | tail -3
fi

DIST="${CONSOLE_DIR}/dist/index.html"
[[ -f "${DIST}" ]] || die "the built console is missing at ${DIST} - run without --no-build"

ensure_namespace "${NAMESPACE}"

# Write a ConfigMap only when its content changed. The body is built the same
# way either way (kubectl does the YAML); the hash decides whether it is sent.
#
# Usage: apply_if_changed <name> <hash>
apply_if_changed() {
  local name="$1" hash="$2"
  local live
  live="$(kubectl -n "${NAMESPACE}" get configmap "${name}" \
    -o jsonpath='{.metadata.annotations.opencode\.dev/payload-hash}' 2>/dev/null || true)"
  if [[ "${live}" == "${hash}" && "${FORCE}" -eq 0 ]]; then
    ok "${name} unchanged (${hash:0:8}) - not sent"
    return 0
  fi
  return 1
}

# The console's own code, published as plain text - the container runs it
# directly, so it must not be encoded.
#
# Usage: publish_payload <name> <key>=<file> [<key>=<file> ...]
publish_payload() {
  local name="$1" hash="$2"; shift 2
  if apply_if_changed "${name}" "${hash}"; then return 0; fi
  local args=()
  local pair key file
  for pair in "$@"; do
    key="${pair%%=*}"
    file="${pair#*=}"
    args+=(--from-file="${key}=${file}")
  done
  kubectl -n "${NAMESPACE}" create configmap "${name}" "${args[@]}" \
    --dry-run=client -o yaml \
    | kubectl annotate --local -f - --dry-run=client \
        "atum.dev/payload-hash=${hash}" -o yaml \
    | kubectl apply --server-side --force-conflicts -f - >/dev/null
}

# The static assets, published gzipped and base64 encoded. That keeps them
# out of YAML's way (a bundle contains raw control bytes, which YAML rejects)
# and makes them three times smaller, so the whole UI fits in one ConfigMap.
#
# kubectl does the YAML, so the content never passes through the shell.
# Server side apply, because a client side apply would store the whole file
# in the last-applied annotation, which is capped at 256 KB.
#
# Usage: publish_assets <name> <key>=<file> [<key>=<file> ...]
publish_assets() {
  local name="$1" hash="$2"; shift 2
  if apply_if_changed "${name}" "${hash}"; then return 0; fi
  local args=()
  local pair key file
  local stage
  stage="$(mktemp -d "${REPO_ROOT}/.payload.XXXXXX")"
  for pair in "$@"; do
    key="${pair%%=*}"
    file="${pair#*=}"
    # -n keeps the timestamp out of the header, so the same input always
  # produces the same ConfigMap and a redeploy does not churn it.
  gzip -9 -n -c "${file}" | base64 -w0 > "${stage}/${key}.gz.b64"
    args+=(--from-file="${key}.gz.b64=${stage}/${key}.gz.b64")
  done
  kubectl -n "${NAMESPACE}" create configmap "${name}" "${args[@]}" \
    --dry-run=client -o yaml \
    | kubectl annotate --local -f - --dry-run=client \
        "atum.dev/payload-hash=${hash}" -o yaml \
    | kubectl apply --server-side --force-conflicts -f - >/dev/null
  rm -rf "${stage}"
}

log "publishing the console payload"
CODE_HASH="$(cat "${CONSOLE_DIR}/server.js" "${CONSOLE_DIR}/sshkeygen.mjs" "${CONSOLE_DIR}"/lib/*.js | sha256sum | cut -c1-32)"
UI_HASH="$(cat "${DIST}" "${CONSOLE_DIR}"/dist/*.js "${CONSOLE_DIR}"/dist/*.css "${CONSOLE_DIR}"/public/* | sha256sum | cut -c1-32)"

# The service worker is cache-first: a returning browser keeps serving the
# first shell it ever cached until a NEW worker takes over, and a new worker
# only exists when sw.js bytes change. Publishing the file as written froze
# every visitor on the shell they arrived with, deploys be damned - the worker
# re-fetched, saw identical bytes, and answered from its cache forever. So the
# cache name is stamped with the UI hash: any change to the shell (the hash
# covers exactly what the worker caches) ships a new worker, skipWaiting makes
# it take over at once, and the page's controllerchange banner offers the
# reload. A server-only change leaves the hash alone, so no reload is demanded
# for a shell that did not move.
SW_RENDERED="$(mktemp "${REPO_ROOT}/.payload.sw.XXXXXX")"
sed "s|^const CACHE = .*|const CACHE = \"atum-console-${UI_HASH}\";|" \
  "${CONSOLE_DIR}/public/sw.js" > "${SW_RENDERED}"
# Fail loudly rather than publish an unstamped worker: a CACHE line that moved
# is exactly the silent regression that froze browsers the first time.
grep -q "const CACHE = \"atum-console-${UI_HASH}\";" "${SW_RENDERED}" \
  || die "the service worker did not take the stamp - sw.js's CACHE line has moved"
# The modules are published flat beside the server - a ConfigMap key cannot
# contain a slash - and imported as ./name.js. Adding one is another line here.
# Every module under console/lib is published automatically. Listing them by
# hand is how login.js shipped without its own file and crashed the pod.
MODULE_ARGS=()
while IFS= read -r module; do
  MODULE_ARGS+=("$(basename "${module}")=${module}")
done < <(find "${CONSOLE_DIR}/lib" -maxdepth 1 -type f -name '*.js' | sort)

publish_payload "${CONSOLE_NAME}-payload" "${CODE_HASH}" \
  "server.js=${CONSOLE_DIR}/server.js" \
  "sshkeygen.mjs=${CONSOLE_DIR}/sshkeygen.mjs" \
  "${MODULE_ARGS[@]}"
ASSET_ARGS=()
while IFS= read -r asset; do
  ASSET_ARGS+=("$(basename "${asset}")=${asset}")
done < <(find "${CONSOLE_DIR}/dist" -maxdepth 1 -type f \( -name '*.js' -o -name '*.css' \) ! -name 'sw.js' | sort)

publish_assets "${CONSOLE_NAME}-web" "${UI_HASH}" \
  "index.html=${DIST}" \
  "${ASSET_ARGS[@]}" \
  "manifest.webmanifest=${CONSOLE_DIR}/public/manifest.webmanifest" \
  "sw.js=${SW_RENDERED}" \
  "mark-light.png=${CONSOLE_DIR}/public/mark-light.png" \
  "mark-dark.png=${CONSOLE_DIR}/public/mark-dark.png" \
  "favicon-16.png=${CONSOLE_DIR}/public/favicon-16.png" \
  "favicon-32.png=${CONSOLE_DIR}/public/favicon-32.png" \
  "favicon-16-dark.png=${CONSOLE_DIR}/public/favicon-16-dark.png" \
  "favicon-32-dark.png=${CONSOLE_DIR}/public/favicon-32-dark.png" \
  "icon-192.png=${CONSOLE_DIR}/public/icon-192.png" \
  "icon-512.png=${CONSOLE_DIR}/public/icon-512.png" \
  "icon-maskable-512.png=${CONSOLE_DIR}/public/icon-maskable-512.png" \
  "apple-touch-icon.png=${CONSOLE_DIR}/public/apple-touch-icon.png"

size="$(wc -c < "${DIST}" | tr -d ' ')"
ok "console payload published (${size} bytes of UI)"
