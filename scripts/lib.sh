#!/usr/bin/env bash
#
# lib.sh - shared helpers for the opencode deployment scripts.
#
set -euo pipefail

LIB_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "${LIB_DIR}/.." && pwd)"
CONFIG_FILE="${REPO_ROOT}/config.env"

log()  { printf '\033[1;36m==>\033[0m %s\n' "$*" >&2; }
ok()   { printf '\033[1;32m  ok\033[0m %s\n' "$*" >&2; }
warn() { printf '\033[1;33m  !!\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[1;31merror:\033[0m %s\n' "$*" >&2; exit 1; }

load_config() {
  [[ -f "${CONFIG_FILE}" ]] || die "config.env not found - run scripts/detect.sh first"
  set -a
  # shellcheck disable=SC1090
  source "${CONFIG_FILE}"
  set +a
  : "${NAMESPACE:=opencode-sandbox}"
  : "${NODE_IMAGE:=node:26.13.0-alpine}"
  : "${NODE_PORT_MIN:=31000}"
  : "${NODE_PORT_MAX:=31099}"
  : "${CONSOLE_NAME:=opencode-console}"
  : "${NPM_REGISTRY:=https://registry.npmjs.org}"
  : "${OPENCODE_EXPOSE:=false}"
  : "${STORAGE_CLASS:=}"
  : "${INGRESS_CLASS:=}"
  : "${BASE_DOMAIN:=}"
  if [[ -z "${BASE_DOMAIN}" ]]; then
    local ip
    # Prefer the address meant for clients. A roaming host can have a fixed
    # dummy InternalIP for k3s and a stable ExternalIP (a tailnet address, for
    # example); the InternalIP is then not a reachable hostname.
    ip="$(kubectl get nodes -o jsonpath='{range .items[*]}{.status.addresses[?(@.type=="ExternalIP")].address}{"\n"}{end}' 2>/dev/null | grep -E '^[0-9.]+$' | head -1 || true)"
    if [[ -z "${ip}" ]]; then
      ip="$(kubectl get nodes -o jsonpath='{.items[0].status.addresses[?(@.type=="InternalIP")].address}' 2>/dev/null || true)"
    fi
    BASE_DOMAIN="${ip:-localhost}.nip.io"
  fi
}

require_kubectl() {
  command -v kubectl >/dev/null 2>&1 || die "kubectl not found in PATH"
  kubectl cluster-info >/dev/null 2>&1 || die "cannot reach the cluster (check your kubeconfig)"
}

ensure_namespace() {
  local ns="$1"
  if ! kubectl get namespace "${ns}" >/dev/null 2>&1; then
    kubectl create namespace "${ns}" >/dev/null
    log "created namespace ${ns}"
  fi
}

random_password() {
  od -An -tx1 -N 18 /dev/urandom | tr -d ' \n'
}

# Render a template: replaces {{KEY}} placeholders.
# Values must not contain '|', '&' or '\'.
render_template() {
  local template="$1" out="$2"
  sed \
    -e "s|{{NAMESPACE}}|${NAMESPACE}|g" \
    -e "s|{{NAME}}|${NAME:-}|g" \
    -e "s|{{PASSWORD}}|${PASSWORD:-}|g" \
    -e "s|{{MODEL}}|${MODEL:-}|g" \
    -e "s|{{HOST}}|${HOST:-}|g" \
    -e "s|{{INGRESS_CLASS}}|${INGRESS_CLASS:-}|g" \
    -e "s|{{NODE_IMAGE}}|${NODE_IMAGE}|g" \
    -e "s|{{BINARY_VERSION}}|${BINARY_VERSION:-}|g" \
    -e "s|{{CONFIG_HASH}}|${CONFIG_HASH:-}|g" \
    -e "s|{{PASSWORD_HASH}}|${PASSWORD_HASH:-}|g" \
    -e "s|{{PROVIDERS_BLOCK}}|${PROVIDERS_BLOCK:-}|g" \
    -e "s|{{OPENCODE_EXPOSE}}|${OPENCODE_EXPOSE}|g" \
    -e "s|{{SSH_NODE_PORT}}|${SSH_NODE_PORT:-}|g" \
    -e "s|{{BASE_DOMAIN}}|${BASE_DOMAIN}|g" \
    -e "s|{{CONSOLE_NAME}}|${CONSOLE_NAME}|g" \
    -e "s|{{CACHE_PVC}}|${CACHE_PVC:-opencode-bin-cache}|g" \
    -e "s|{{NODE_PORT}}|${NODE_PORT:-}|g" \
    "${template}" > "${out}"
}

# The OpenCode configuration document for an instance.
build_opencode_config() {
  local model="$1"
  cat <<EOF
{
  "\$schema": "https://opencode.ai/config.json",
  "update": "disable",
  "username": "opencode",
  "model": "${model}"
}
EOF
}

config_hash() {
  printf '%s' "$1" | sha256sum | cut -c1-16
}

# Pick a free NodePort in the configured range. Ports in the exclude list
# are skipped, so one run can reserve two.
pick_node_port() {
  local exclude="${1:-}"
  local used candidate
  used="$(kubectl get svc -A -o jsonpath='{range .items[*]}{range .spec.ports[*]}{.nodePort}{"\n"}{end}{end}' 2>/dev/null | grep -E '^[0-9]+$' | sort -u || true)"
  for candidate in $(seq "${NODE_PORT_MIN}" "${NODE_PORT_MAX}"); do
    printf '%s\n' "${used}" | grep -qx "${candidate}" && continue
    [[ -n "${exclude}" && "${exclude}" == *"${candidate}"* ]] && continue
    echo "${candidate}"
    return 0
  done
  return 1
}

# Generate an SSH key pair for an instance.
# The private key is PKCS#8 PEM (OpenSSH reads it), the public key is the
# one-line "ssh-rsa AAAA..." form that authorized_keys needs.
generate_ssh_key() {
  local dir="$1" name="$2"
  mkdir -p "${dir}"
  if command -v ssh-keygen >/dev/null 2>&1; then
    ssh-keygen -t rsa -b 3072 -N "" -C "${name}" -f "${dir}/id_rsa" >/dev/null 2>&1 \
      && return 0
  fi
  node "${REPO_ROOT}/console/sshkeygen.mjs" "${dir}/id_rsa" "${dir}/id_rsa.pub" "${name}" >/dev/null
}

# Wait for a deployment to finish rolling out.
wait_for_rollout() {
  local ns="$1" name="$2" timeout="${3:-180}" deadline
  deadline=$(( $(date +%s) + timeout ))
  while :; do
    local rollout
    rollout="$(kubectl -n "${ns}" get deploy "${name}" \
      -o jsonpath='{.status.observedGeneration}:{.metadata.generation}:{.status.availableReplicas}' 2>/dev/null || echo "0:0:0")"
    if [[ "${rollout}" == *:*:* ]]; then
      local observed="${rollout%%:*}" rest="${rollout#*:}"
      local generation="${rest%%:*}" available="${rest##*:}"
      if [[ "${observed}" == "${generation}" && "${available}" -ge 1 ]]; then
        return 0
      fi
    fi
    if (( $(date +%s) > deadline )); then
      return 1
    fi
    sleep 2
  done
}

# Authenticated health check against the OpenCode API.
health_check() {
  local url="$1" password="$2" timeout="${3:-90}" deadline
  deadline=$(( $(date +%s) + timeout ))
  while :; do
    if curl -sS -m 5 -u "opencode:${password}" "${url}/api/info" >/dev/null 2>&1; then
      return 0
    fi
    if (( $(date +%s) > deadline )); then
      return 1
    fi
    sleep 2
  done
}

# Node addresses, for printing reachable URLs. ExternalIP first: a roaming
# host may keep a dummy InternalIP for k3s that clients cannot reach.
node_addresses() {
  local ips
  ips="$(kubectl get nodes -o jsonpath='{range .items[*]}{.status.addresses[?(@.type=="ExternalIP")].address}{"\n"}{end}' 2>/dev/null | grep -E '^[0-9]+\.' || true)"
  if [[ -z "${ips}" ]]; then
    ips="$(kubectl get nodes -o jsonpath='{range .items[*]}{.status.addresses[?(@.type=="InternalIP")].address}{"\n"}{end}' 2>/dev/null | grep -E '^[0-9]+\.' || true)"
  fi
  printf '%s\n' "${ips}"
}
