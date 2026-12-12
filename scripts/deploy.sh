#!/usr/bin/env bash
#
# deploy.sh - install the shared resources (and the console) into a cluster.
#
# This is the one command that makes the whole bundle work on a new cluster:
#
#   ./scripts/detect.sh      # write config.env for this cluster
#   ./scripts/deploy.sh      # apply everything
#
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
source "${SCRIPT_DIR}/lib.sh"

load_config
require_kubectl

# Embed a file into a YAML block scalar, indented by 4 spaces.
embed() {
  sed 's/^/    /' "$1" | sed 's/[[:space:]]*$//'
}

CONSOLE_PASSWORD_ARG=""
ROLL_INSTANCES=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --console-password) CONSOLE_PASSWORD_ARG="${2:-}"; shift 2 ;;
    --no-console)      SKIP_CONSOLE=1; shift ;;
    --roll-instances)  ROLL_INSTANCES=1; shift ;;
    -h|--help)         echo "usage: $(basename "$0") [--console-password <pw>] [--no-console] [--roll-instances]"; exit 0 ;;
    *) echo "error: unknown option '$1'" >&2; exit 2 ;;
  esac
done

ensure_namespace "${NAMESPACE}"
log "namespace ${NAMESPACE} ready"

# --- shared resources -------------------------------------------------------
log "applying shared resources"

# Render base.yaml. The embedded files (the installer, the broker and the
# instance template) are inserted verbatim - the instance template must stay
# generic so the CLI and the console can render it per instance.
render_base() {
  while IFS= read -r line; do
    case "${line}" in
      *'{{INSTALL_MJS}}'*)
        embed "${REPO_ROOT}/installer/install.mjs" ;;
      *'{{FETCH_MJS}}'*)
        embed "${REPO_ROOT}/installer/fetch.mjs" ;;
      *'{{BROKER_JS}}'*)
        embed "${REPO_ROOT}/broker/broker.js" ;;
      *'{{EXPOSE_MJS}}'*)
        embed "${REPO_ROOT}/opencode/expose.mjs" ;;
      *'{{MEMORY_MCP_MJS}}'*)
        embed "${REPO_ROOT}/opencode/console-memory-mcp.mjs" ;;
      *'{{INSTANCE_TEMPLATE}}'*)
        embed "${REPO_ROOT}/opencode/manifests.yaml" ;;
      *)
        printf '%s\n' "${line}" \
          | sed -e "s|{{NAMESPACE}}|${NAMESPACE}|g" \
                -e "s|{{STORAGE_CLASS}}|${STORAGE_CLASS}|g" ;;
    esac
  done < "${REPO_ROOT}/cluster/base.yaml"
}

# An empty storageClassName means "no dynamic provisioning", so the line is
# dropped entirely when no class was configured.
if [[ -z "${STORAGE_CLASS}" ]]; then
  render_base | grep -v 'storageClassName: ""' | kubectl apply -f - >/dev/null
else
  render_base | kubectl apply -f - >/dev/null
fi
ok "shared resources applied"

# The broker code lives in a versioned ConfigMap. A new instance gets the new
# code; a running pod keeps the broker it started with. Rolling every instance
# is opt-in, because the cluster is shared with the operator's work.
BROKER_HASH="$(sha256sum "${REPO_ROOT}/broker/broker.js" | cut -c1-32)"
OLD_BROKER_HASH="$(kubectl -n "${NAMESPACE}" get configmap opencode-broker-v2 \
  -o jsonpath='{.metadata.annotations.opencode\.dev/code-hash}' 2>/dev/null || true)"
if [[ "${ROLL_INSTANCES}" == "1" && -n "${OLD_BROKER_HASH}" && "${OLD_BROKER_HASH}" != "${BROKER_HASH}" ]]; then
  log "the broker code changed - rolling the instance pods (--roll-instances)"
  kubectl -n "${NAMESPACE}" delete pod -l app.kubernetes.io/name=opencode \
    --ignore-not-found=true >/dev/null 2>&1 || true
elif [[ -n "${OLD_BROKER_HASH}" && "${OLD_BROKER_HASH}" != "${BROKER_HASH}" ]]; then
  log "the broker code changed - existing pods keep their broker; new instances use the new code"
fi
kubectl -n "${NAMESPACE}" annotate configmap opencode-broker-v2 \
  "opencode.dev/code-hash=${BROKER_HASH}" --overwrite >/dev/null 2>&1 || true

# These three are owned by the console once they exist. They are only ever
# created here, never updated, so re-running deploy never clobbers the
# user's secrets, policy or name list.
if ! kubectl -n "${NAMESPACE}" get secret opencode-secrets >/dev/null 2>&1; then
  kubectl -n "${NAMESPACE}" create secret generic opencode-secrets >/dev/null
  ok "created the secret store (empty)"
fi
if ! kubectl -n "${NAMESPACE}" get configmap opencode-secrets-policy >/dev/null 2>&1; then
  kubectl -n "${NAMESPACE}" create configmap opencode-secrets-policy \
    --from-literal='policy.json={"secrets":{},"providers":{}}' >/dev/null
  ok "created the secret policy (empty)"
fi
if ! kubectl -n "${NAMESPACE}" get configmap opencode-secrets-available >/dev/null 2>&1; then
  kubectl -n "${NAMESPACE}" create configmap opencode-secrets-available \
    --from-literal=available-secrets.txt="" >/dev/null
  ok "created the available secrets list (empty)"
fi
for obj in secret/opencode-secrets configmap/opencode-secrets-policy configmap/opencode-secrets-available; do
  kubectl -n "${NAMESPACE}" label "${obj}" app.kubernetes.io/part-of=opencode >/dev/null 2>&1 || true
done

# --- console ----------------------------------------------------------------
if [[ "${SKIP_CONSOLE:-0}" == "1" ]]; then
  log "skipping the console"
  exit 0
fi

if ! kubectl -n "${NAMESPACE}" get configmap "${CONSOLE_NAME}-payload" >/dev/null 2>&1; then
  warn "the console payload is missing - run ./scripts/build-console.sh first"
  warn "skipping the console deployment"
  exit 0
fi

# The console's code and the built UI live in ConfigMaps, and a ConfigMap
# edit does not restart the pod. Republish them here, so a redeploy always
# ships the code in this folder and not whatever was published last time.
if [[ -f "${REPO_ROOT}/console/dist/index.html" ]]; then
  "${SCRIPT_DIR}/build-console.sh" --no-build >/dev/null
  ok "console code published"
else
  warn "the built console is missing - run ./scripts/build-console.sh"
fi

# Keep the console password stable across redeploys unless one is given.
if [[ -n "${CONSOLE_PASSWORD_ARG}" ]]; then
  CONSOLE_PASSWORD="${CONSOLE_PASSWORD_ARG}"
elif kubectl -n "${NAMESPACE}" get secret "${CONSOLE_NAME}-auth" >/dev/null 2>&1; then
  CONSOLE_PASSWORD="$(kubectl -n "${NAMESPACE}" get secret "${CONSOLE_NAME}-auth" -o jsonpath='{.data.password}' | base64 -d)"
else
  CONSOLE_PASSWORD="$(random_password)"
fi
# A hash of the password (salted with the console name) goes into the pod
# template, so changing the password rolls the pod. The secret itself is
# never part of the manifest.
CONSOLE_PASSWORD_HASH="$(printf '%s:%s' "${CONSOLE_NAME}" "${CONSOLE_PASSWORD}" | sha256sum | cut -c1-32)"

# Same for the app payload: the console code and the built UI live in
# ConfigMaps, and a ConfigMap edit does not restart the pod. Everything the
# console serves goes into the hash, so a change to any of it - the code,
# the UI, the service worker - rolls the pod and reaches the browser.
# Every file the console serves. The build is not one HTML file any more: the
# shell, app.js, style.css and the terminal chunk are separate, and a hash that
# only looked at index.html left the pod running the previous bundle.
PAYLOAD_HASH="$(cat \
  "${REPO_ROOT}/console/server.js" \
  "${REPO_ROOT}/console/dist/index.html" \
  "${REPO_ROOT}"/console/dist/*.js \
  "${REPO_ROOT}"/console/dist/*.css \
  "${REPO_ROOT}"/console/public/* \
  "${REPO_ROOT}"/console/lib/*.js 2>/dev/null | sha256sum | cut -c1-32)"
PAYLOAD_HASH="${PAYLOAD_HASH:-none}"
TEMPLATE_HASH="$(sha256sum "${REPO_ROOT}/opencode/manifests.yaml" | cut -c1-32)"

INGRESS_CLASS_VALUE="${INGRESS_CLASS}"
if [[ -z "${INGRESS_CLASS_VALUE}" ]]; then
  INGRESS_CLASS_VALUE="$(kubectl get ingressclass -o jsonpath='{.items[?(@.metadata.annotations.ingressclass\.kubernetes\.io/is-default-class=="true")].metadata.name}' 2>/dev/null || true)"
  [[ -n "${INGRESS_CLASS_VALUE}" ]] || INGRESS_CLASS_VALUE="$(kubectl get ingressclass -o jsonpath='{.items[0].metadata.name}' 2>/dev/null || true)"
  INGRESS_CLASS_VALUE="${INGRESS_CLASS_VALUE:-traefik}"
fi
INGRESS_CLASS="${INGRESS_CLASS_VALUE}"

# The certificate, when one was named. Decided before the console is rendered,
# so the pod advertises the same scheme the ingress will serve.
CONSOLE_SCHEME="http"
if [[ -n "${CONSOLE_TLS_SECRET:-}" ]] \
  && kubectl -n "${NAMESPACE}" get secret "${CONSOLE_TLS_SECRET}" >/dev/null 2>&1; then
  CONSOLE_SCHEME="https"
fi

log "applying the console"
sed -e "s|{{NAMESPACE}}|${NAMESPACE}|g" \
    -e "s|{{CONSOLE_NAME}}|${CONSOLE_NAME}|g" \
    -e "s|{{CONSOLE_USER}}|${CONSOLE_USER:-opencode}|g" \
    -e "s|{{CONSOLE_PASSWORD}}|${CONSOLE_PASSWORD}|g" \
    -e "s|{{CONSOLE_PASSWORD_HASH}}|${CONSOLE_PASSWORD_HASH}|g" \
    -e "s|{{PAYLOAD_HASH}}|${PAYLOAD_HASH}|g" \
    -e "s|{{TEMPLATE_HASH}}|${TEMPLATE_HASH}|g" \
    -e "s|{{BASE_DOMAIN}}|${BASE_DOMAIN}|g" \
    -e "s|{{CONSOLE_SCHEME}}|${CONSOLE_SCHEME}|g" \
    -e "s|{{INGRESS_CLASS}}|${INGRESS_CLASS}|g" \
    -e "s|{{EXPOSE_CLASS}}|${EXPOSE_CLASS:-${INGRESS_CLASS:-traefik}}|g" \
    -e "s|{{STORAGE_CLASS}}|${STORAGE_CLASS}|g" \
    -e "s|{{NODE_IMAGE}}|${NODE_IMAGE}|g" \
    -e "s|{{INSTANCE_IMAGE}}|${INSTANCE_IMAGE:-}|g" \
    -e "s|{{CONSOLE_VERSION}}|$(cat "${REPO_ROOT}/VERSION" 2>/dev/null || echo dev)|g" \
    -e "s|{{NPM_REGISTRY}}|${NPM_REGISTRY}|g" \
    -e "s|{{NODE_PORT_MIN}}|${NODE_PORT_MIN}|g" \
    -e "s|{{NODE_PORT_MAX}}|${NODE_PORT_MAX}|g" \
    -e "s|{{SSH_USER}}|${SSH_USER}|g" \
    -e "s|{{OPENCODE_EXPOSE}}|${OPENCODE_EXPOSE}|g" \
    -e "s|{{STORAGE_CLASS}}|${STORAGE_CLASS}|g" \
    -e "s|{{RAG_PROVIDER}}|${RAG_PROVIDER:-arliai}|g" \
    -e "s|{{RAG_MODEL}}|${RAG_MODEL:-Qwen3-VL-Embedding-8B}|g" \
    "${REPO_ROOT}/cluster/console.yaml" \
    | grep -v 'storageClassName: ""' | kubectl apply -f - >/dev/null
ok "console applied"

# A payload that is missing a module crashes the pod and rolls forever. Wait
# for the rollout so a bad deploy fails here, not ten minutes later in a
# browser.
if ! kubectl -n "${NAMESPACE}" rollout status "deploy/${CONSOLE_NAME}" --timeout=180s >/dev/null 2>&1; then
  warn "the console did not become ready - the last logs:"
  kubectl -n "${NAMESPACE}" logs "deploy/${CONSOLE_NAME}" --tail=15 2>&1 | sed 's/^/    /' || true
  die "the console rollout failed"
fi
ok "the console is ready"

# A certificate, when one was named. Left alone otherwise: a console on a
# private network is often served over http on purpose. The http rule is not
# removed and no redirect is added: https comes up beside it, so a client that
# has not been moved yet keeps working.
if [[ "${CONSOLE_SCHEME}" == "https" ]]; then
  kubectl -n "${NAMESPACE}" patch ingress "${CONSOLE_NAME}" --type merge \
    -p "{\"spec\":{\"tls\":[{\"hosts\":[\"${CONSOLE_NAME}.${BASE_DOMAIN}\"],\"secretName\":\"${CONSOLE_TLS_SECRET}\"}]}}" >/dev/null \
    && ok "the console is served over https (${CONSOLE_TLS_SECRET})"
elif [[ -n "${CONSOLE_TLS_SECRET:-}" ]]; then
  # A previous deploy may have left a tls block behind. Drop it only when the
  # secret was named but is gone; a console that never had one is untouched.
  if kubectl -n "${NAMESPACE}" get ingress "${CONSOLE_NAME}" >/dev/null 2>&1; then
    kubectl -n "${NAMESPACE}" patch ingress "${CONSOLE_NAME}" --type merge \
      -p '{"spec":{"tls":null}}' >/dev/null 2>&1 || true
  fi
  warn "CONSOLE_TLS_SECRET=${CONSOLE_TLS_SECRET} does not exist - the console stays on http"
fi

cat <<EOF

  Console:  ${CONSOLE_SCHEME:-http}://${CONSOLE_NAME}.${BASE_DOMAIN}
  Login:    ${CONSOLE_USER:-opencode} / ${CONSOLE_PASSWORD}

EOF
