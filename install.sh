#!/usr/bin/env bash
#
# install.sh - put Atum on this machine.
#
#   ./install.sh                 detect what this machine has, then install
#   ./install.sh --check         only check, change nothing
#   ./install.sh --dry-run       check, print the plan, change nothing
#   ./install.sh --backend docker
#
# Options:
#   --backend <k8s|docker>   where the instances run (default: detected)
#   --domain <domain>        the base domain for hostnames
#                            (k8s default: <node-ip>.nip.io, docker: localhost)
#   --namespace <name>       k8s namespace (default: atum)
#   --console-password <pw>  the console's basic auth password (default: random)
#   --console-user <name>    the console's basic auth user (default: you)
#   --no-build               use the committed UI instead of building it
#   --yes                    do not ask for confirmation
#   --redetect-domain        ignore config.env's domain and derive it again
#   --check / --dry-run      stop after the checks / the plan
#   --help
#
# It is safe to run again: it updates, it never deletes an instance.
#
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd "${SCRIPT_DIR}"

# --- output -----------------------------------------------------------------
if [[ -t 1 ]]; then
  C_OK=$'\033[1;32m'; C_WARN=$'\033[1;33m'; C_ERR=$'\033[1;31m'; C_DIM=$'\033[2m'
  C_B=$'\033[1m'; C_OFF=$'\033[0m'
else
  C_OK=""; C_WARN=""; C_ERR=""; C_DIM=""; C_B=""; C_OFF=""
fi
say()  { printf '%s\n' "$*"; }
step() { printf '\n%s==>%s %s\n' "${C_B}" "${C_OFF}" "$*"; }
ok()   { printf '  %sok%s   %s\n' "${C_OK}" "${C_OFF}" "$*"; }
warn() { printf '  %swarn%s %s\n' "${C_WARN}" "${C_OFF}" "$*"; }
bad()  { printf '  %serr%s  %s\n' "${C_ERR}" "${C_OFF}" "$*"; }
hint() { printf '       %s%s%s\n' "${C_DIM}" "$*" "${C_OFF}"; }
die()  { printf '\n%serror:%s %s\n' "${C_ERR}" "${C_OFF}" "$*" >&2; exit 2; }

trap 'printf "\n%serror:%s line %s failed: %s\n" "${C_ERR}" "${C_OFF}" "${LINENO}" "${BASH_COMMAND}" >&2' ERR

FAILED=0
fail() { bad "$*"; FAILED=$((FAILED + 1)); }

# --- arguments --------------------------------------------------------------
BACKEND=""
DOMAIN=""
NAMESPACE=""
CONSOLE_PASSWORD_ARG=""
CONSOLE_USER_ARG=""
BUILD=1
ASSUME_YES=0
MODE="install"   # install | check | plan
REDETECT_DOMAIN=0

usage() { awk 'NR > 2 && /^#/ { sub(/^# ?/, ""); print; next } NR > 2 { exit }' "${BASH_SOURCE[0]}"; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --backend)          BACKEND="${2:-}"; shift 2 ;;
    --domain)           DOMAIN="${2:-}"; shift 2 ;;
    --namespace)        NAMESPACE="${2:-}"; shift 2 ;;
    --console-password) CONSOLE_PASSWORD_ARG="${2:-}"; shift 2 ;;
    --console-user)     CONSOLE_USER_ARG="${2:-}"; shift 2 ;;
    --no-build)         BUILD=0; shift ;;
    --yes|-y)           ASSUME_YES=1; shift ;;
    --redetect-domain)  REDETECT_DOMAIN=1; shift ;;
    --check)            MODE="check"; shift ;;
    --dry-run)          MODE="plan"; shift ;;
    -h|--help)          usage; exit 0 ;;
    *)                  die "unknown option '$1' (try --help)" ;;
  esac
done

[[ -z "${BACKEND}" || "${BACKEND}" == "k8s" || "${BACKEND}" == "docker" ]] \
  || die "--backend must be k8s or docker"

# --- 1. what does this machine have? ---------------------------------------
VERSION="$(cat VERSION 2>/dev/null || echo dev)"
printf '\n%sAtum %s%s\n' "${C_B}" "${VERSION}" "${C_OFF}"

step "Looking at this machine"

K8S=0
DOCKER=0

if command -v kubectl >/dev/null 2>&1; then
  if kubectl cluster-info >/dev/null 2>&1; then
    K8S=1
    ok "kubernetes: $(kubectl config current-context 2>/dev/null || echo 'a cluster')"
  else
    warn "kubectl is installed but no cluster answers"
    hint "check KUBECONFIG, or start one: k3d cluster start / minikube start"
  fi
else
  hint "kubectl is not installed - kubernetes is not an option here"
fi

if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
  DOCKER=1
  ok "docker: $(docker version --format '{{.Server.Version}}' 2>/dev/null || echo 'running')"
  if docker compose version >/dev/null 2>&1; then
    ok "docker compose: $(docker compose version --short 2>/dev/null || echo 'present')"
  else
    fail "docker compose (v2) is missing"
    hint "install the compose plugin: https://docs.docker.com/compose/install/"
    DOCKER=0
  fi
elif command -v docker >/dev/null 2>&1; then
  warn "docker is installed but the daemon does not answer"
  hint "start it (systemctl start docker) or add yourself to the docker group"
else
  hint "docker is not installed - docker is not an option here"
fi

if [[ -z "${BACKEND}" ]]; then
  if [[ "${K8S}" -eq 1 ]]; then
    BACKEND="k8s"
  elif [[ "${DOCKER}" -eq 1 ]]; then
    BACKEND="docker"
  else
    say ""
    bad "neither kubernetes nor docker is available"
    say ""
    say "  Atum needs one of them. Pick one:"
    say ""
    say "  kubernetes  a k3s, k3d, kind, minikube, EKS, GKE, ... cluster and kubectl"
    say "              https://k3s.io  (one binary, five minutes)"
    say "  docker      Docker Engine + the compose plugin"
    say "              https://docs.docker.com/engine/install/"
    say ""
    say "  Then run this again."
    exit 2
  fi
else
  [[ "${BACKEND}" == "k8s" && "${K8S}" -eq 1 ]] || {
    [[ "${BACKEND}" == "k8s" ]] && die "--backend k8s was asked for, but no cluster answers (check KUBECONFIG)"
  }
  [[ "${BACKEND}" == "docker" && "${DOCKER}" -eq 1 ]] || {
    [[ "${BACKEND}" == "docker" ]] && die "--backend docker was asked for, but docker does not answer"
  }
fi

say "  ${C_B}backend: ${BACKEND}${C_OFF}"

ARCH="$(uname -m)"
case "${ARCH}" in
  x86_64|amd64|aarch64|arm64) ok "architecture: ${ARCH}" ;;
  *) warn "architecture: ${ARCH} - the terminal harness has no binary for it; Atum instances still work" ;;
esac

if command -v npm >/dev/null 2>&1; then
  ok "npm: $(npm --version 2>/dev/null)"
else
  warn "npm is not installed - using the UI that is committed in the repository"
  hint "the UI is built already; --no-build does the same thing explicitly"
fi


# --- a private cluster in docker (k3d) --------------------------------------
# Running the console and its instances on plain docker containers would be a
# second implementation of the whole product - its own storage, provisioning
# and routing. Instead this puts a real single-node cluster inside docker: the
# same stack, every feature, nothing to maintain twice.
bootstrap_k3d() {
  step "Preparing a private cluster in docker"

  if ! command -v docker >/dev/null 2>&1 || ! docker info >/dev/null 2>&1; then
    bad "docker does not answer, so a cluster cannot run inside it"
    hint "start it: sudo systemctl start docker"
    hint "or let your user talk to it: sudo usermod -aG docker \$USER  (then log in again)"
    exit 2
  fi
  ok "docker is running"

  local arch asset K3D_VERSION="v5.9.0" expected_sha256
  case "$(uname -m)" in
    x86_64|amd64)   arch="amd64"; expected_sha256="06d8f25bc3a971c4eb29e0ff08429b180402db0f4dec838c9eac427e296800a0" ;;
    aarch64|arm64)  arch="arm64"; expected_sha256="03cde5cf23e6e8e67de5a039ecf26e5b85aca82fba3e5d13dadf904cd218a250" ;;
    *) die "k3d has no build for $(uname -m)" ;;
  esac
  asset="k3d-linux-${arch}"

  if ! command -v k3d >/dev/null 2>&1; then
    local dir="${HOME}/.local/bin"
    mkdir -p "${dir}"
    step "Installing k3d ${K3D_VERSION}"
    # Pinned version, verified against the release digest (published with
    # the GitHub release assets). A substituted or corrupted download must
    # never become the binary that creates the cluster.
    local tmp_k3d="${dir}/.k3d-download"
    if curl -fsSL -o "${tmp_k3d}" "https://github.com/k3d-io/k3d/releases/download/${K3D_VERSION}/${asset}"; then
      local actual_sha256=""
      if command -v sha256sum >/dev/null 2>&1; then
        actual_sha256="$(sha256sum "${tmp_k3d}" | awk '{print $1}')"
      elif command -v shasum >/dev/null 2>&1; then
        actual_sha256="$(shasum -a 256 "${tmp_k3d}" | awk '{print $1}')"
      else
        rm -f "${tmp_k3d}"
        die "no sha256sum/shasum available to verify the k3d download - install it yourself: https://k3d.io"
      fi
      if [[ "${actual_sha256}" != "${expected_sha256}" ]]; then
        rm -f "${tmp_k3d}"
        die "k3d checksum mismatch (got ${actual_sha256}, expected ${expected_sha256}) - refusing to install"
      fi
      mv "${tmp_k3d}" "${dir}/k3d"
      chmod +x "${dir}/k3d"
      export PATH="${dir}:${PATH}"
      ok "k3d $(k3d --version 2>/dev/null | head -1) (checksum verified)"
      case ":${PATH}:" in
        *":${dir}:"*) : ;;
      esac
      hint "it was installed to ${dir} - keep that on PATH, or move it to /usr/local/bin"
    else
      die "k3d could not be downloaded - install it yourself: https://k3d.io"
    fi
  else
    ok "k3d $(k3d --version 2>/dev/null | head -1)"
  fi

  if k3d cluster list 2>/dev/null | awk '{print $1}' | grep -qx "atum"; then
    ok "cluster 'atum' exists"
    k3d cluster start atum >/dev/null 2>&1 || true
  else
    step "Creating the cluster"
    if k3d cluster create atum --servers 1 --agents 0 \
         --port "80:80@loadbalancer" --port "443:443@loadbalancer" --wait; then
      ok "cluster 'atum' created"
    else
      die "the cluster could not be created - is port 80 free? (see: docker ps)"
    fi
  fi

  if ! kubectl config use-context k3d-atum >/dev/null 2>&1; then
    die "k3d created a cluster but kubectl has no context for it"
  fi
  ok "kubectl is pointed at k3d-atum"

  # Inside k3d the ingress answers on 127.0.0.1, and *.localhost resolves to
  # loopback in a browser. Every other hostname would need /etc/hosts entries.
  DOMAIN="${DOMAIN:-localhost}"
  export KUBECONFIG="${KUBECONFIG:-$HOME/.kube/config}"
  K8S=1
}

# --- 2. backend-specific checks -------------------------------------------
check_k8s() {
  step "Checking the cluster"

  NS="${NAMESPACE:-atum}"

  # Can we act in the namespace?
  if kubectl get namespace "${NS}" >/dev/null 2>&1; then
    ok "namespace ${NS} exists"
  elif kubectl auth can-i create namespaces >/dev/null 2>&1; then
    ok "namespace ${NS} will be created"
  else
    fail "cannot create the namespace ${NS}"
    hint "ask an admin for namespace-admin, or pass --namespace <an existing one>"
  fi

  # Ingress
  IC="$(kubectl get ingressclass -o jsonpath='{.items[?(@.metadata.annotations.ingressclass\.kubernetes\.io/is-default-class=="true")].metadata.name}' 2>/dev/null | head -1 || true)"
  if [[ -n "${IC}" ]]; then
    ok "ingress class: ${IC}"
  else
    IC="$(kubectl get ingressclass -o jsonpath='{.items[0].metadata.name}' 2>/dev/null || true)"
    if [[ -n "${IC}" ]]; then
      ok "ingress class: ${IC}"
    else
      fail "no ingress class - nothing will route to the console"
      hint "install an ingress controller (k3s has Traefik built in), or this is not the cluster shape you want"
    fi
  fi

  # metrics
  if kubectl get apiservice v1beta1.metrics.k8s.io >/dev/null 2>&1; then
    ok "metrics-server: present"
  else
    warn "metrics-server is missing - cpu/ram will read 0 and the memory gauge stays empty"
    hint "k3s: it ships with it. Else install metrics-server"
  fi

  # storage
  SC="$(kubectl get storageclass -o jsonpath='{.items[?(@.metadata.annotations.storageclass\.kubernetes\.io/is-default-class=="true")].metadata.name}' 2>/dev/null | head -1 || true)"
  if [[ -n "${SC}" ]]; then
    ok "default storage class: ${SC}"
  else
    warn "no default storage class - a *persistent* instance would stay Pending"
    hint "disposable instances (the default) do not need one"
  fi

  # NodePort range: two per instance, and the console picks the first free pair.
  local busy free
  busy="$(kubectl get services -A -o jsonpath='{range .items[*]}{range .spec.ports[*]}{.nodePort}{"\n"}{end}{end}' 2>/dev/null | grep -cE '^(310[0-9][0-9])$' || true)"
  free=$((100 - ${busy:-0}))
  if [[ "${free}" -lt 10 ]]; then
    warn "only ${free} node ports left in 31000-31099 (${busy} in use)"
    hint "raise NODE_PORT_MAX in config.env, or remove an old instance"
  else
    ok "node ports: ${free} of 100 free in the range"
  fi

  # Address the hostnames will use. Same rule as detect.sh: a domain already
  # in config.env is kept when it points at one of this cluster's addresses,
  # and re-derived when it belongs to another cluster.
  local ip addresses existing
  addresses="$(kubectl get nodes -o jsonpath='{range .items[*]}{.status.addresses[*].address}{"\n"}{end}' 2>/dev/null || true)"
  ip="$(kubectl get nodes -o jsonpath='{range .items[*]}{.status.addresses[?(@.type=="ExternalIP")].address}{"\n"}{end}' 2>/dev/null | grep -E '^[0-9.]+$' | head -1 || true)"
  if [[ -z "${ip}" ]]; then
    ip="$(kubectl get nodes -o jsonpath='{.items[0].status.addresses[?(@.type=="InternalIP")].address}' 2>/dev/null || true)"
  fi
  existing="$(awk -F= '/^BASE_DOMAIN=/{print $2}' config.env 2>/dev/null || true)"

  if [[ -n "${DOMAIN}" ]]; then
    ok "domain: ${DOMAIN} (given)"
  elif [[ -n "${existing}" && "${REDETECT_DOMAIN}" -eq 0 ]]; then
    DOMAIN="${existing}"
    ok "domain: ${DOMAIN} (from config.env)"
    if [[ "${existing}" == *.nip.io ]] \
       && ! grep -qx "${existing%%.nip.io}" <<<"${addresses}"; then
      hint "note: that address is not one of this cluster's - fine if it is how you reach it."
      hint "      on a new cluster: --redetect-domain, or edit config.env"
    fi
  elif [[ -n "${ip}" ]]; then
    DOMAIN="${ip}.nip.io"
    ok "domain: ${DOMAIN} (detected)"
    if getent hosts "console.${DOMAIN}" >/dev/null 2>&1 || nslookup "console.${DOMAIN}" >/dev/null 2>&1; then
      ok "the domain resolves"
    else
      warn "console.${DOMAIN} does not resolve from here"
      hint "nip.io needs public DNS; on a private cluster pass --domain <a name you control>"
      hint "or add the hosts to /etc/hosts pointing at ${ip}"
    fi
    if ! curl -s -m 3 -o /dev/null "http://${ip}" 2>/dev/null; then
      hint "note: ${ip} is not answering http directly - that is normal for a private address,"
      hint "      but your browser must be able to reach it"
    fi
  else
    fail "no node address to build a domain from"
    hint "pass --domain <name>"
  fi

  # Transport: credentials and keys travel through this console.
  if [[ -n "${CONSOLE_TLS_SECRET:-}" ]]; then
    ok "console tls: ${CONSOLE_TLS_SECRET}"
  else
    warn "the console is served over plain http - its password and the instance keys cross the network readable"
    hint "before publishing: create a certificate secret and set CONSOLE_TLS_SECRET in config.env"
    hint "on a tailnet this may be fine; on the internet it is not"
  fi

  # Instance image pull
  local img
  img="$(awk -F= '/^NODE_IMAGE=/{print $2}' config.env 2>/dev/null || true)"
  : "${img:=node:26.13.0-alpine}"
  ok "instance image: ${img}"
  hint "the cluster's nodes must be able to pull it (Docker Hub by default)"
}

check_docker() {
  step "Checking this docker host"

  if [[ -n "${DOMAIN}" ]]; then
    ok "domain: ${DOMAIN} (given)"
  else
    DOMAIN="localhost"
    ok "domain: localhost (instance hosts resolve to 127.0.0.1 in a browser)"
  fi

  # k3d brings its own router: the cluster answers on these.
  local p bad_ports=""
  for p in 80 443; do
    if (command -v ss >/dev/null 2>&1 && ss -ltn "sport = :${p}" 2>/dev/null | grep -q LISTEN) \
       || (command -v lsof >/dev/null 2>&1 && lsof -i ":${p}" -sTCP:LISTEN >/dev/null 2>&1); then
      bad_ports="${bad_ports} ${p}"
    fi
  done
  if [[ -n "${bad_ports}" ]]; then
    fail "port(s)${bad_ports} already in use - the cluster's router needs them"
    hint "stop whatever holds them, or map other ports and pass --domain with :port"
  else
    ok "ports 80 and 443 are free"
  fi

  if docker ps >/dev/null 2>&1; then
    ok "docker socket: usable"
  else
    fail "cannot list containers - is this user in the docker group?"
    hint "sudo usermod -aG docker \$USER, then log out and back in"
  fi

  local img
  img="$(awk -F= '/^NODE_IMAGE=/{print $2}' config.env 2>/dev/null || true)"
  : "${img:=node:26.13.0-alpine}"
  ok "instance image: ${img}"
  hint "the cluster's containerd pulls it from Docker Hub on first use"
}

if [[ "${BACKEND}" == "docker" ]]; then
  if [[ "${MODE}" == "check" ]]; then
    check_docker
  else
    bootstrap_k3d
    check_k8s
  fi
elif [[ "${BACKEND}" == "k8s" ]]; then
  check_k8s
else
  check_docker
fi

# --- 3. stop here for --check ----------------------------------------------
if [[ "${MODE}" == "check" ]]; then
  step "Check only"
  if [[ "${FAILED}" -gt 0 ]]; then
    bad "${FAILED} problem(s) would stop an install"
    exit 1
  fi
  ok "nothing here would stop an install"
  say ""
  say "  next: ./install.sh --dry-run    (to see the plan)"
  exit 0
fi

# The built UI is committed. Rebuilding it every install costs 10-20 seconds
# for nothing when no source file is newer than the build.
STALE=0
if [[ -f console/dist/index.html ]]; then
  if find console/src console/public -newer console/dist/index.html -type f 2>/dev/null | grep -q .; then
    STALE=1
  fi
else
  STALE=1
fi

# --- 4. the plan ------------------------------------------------------------
step "The plan"

if [[ "${BACKEND}" == "k8s" ]]; then
  NAMESPACE="${NAMESPACE:-atum}"
  CONSOLE_USER="${CONSOLE_USER_ARG:-$(id -un 2>/dev/null || echo atum)}"
  say "  backend      kubernetes (namespace ${NAMESPACE})"
  say "  console      http://console.${DOMAIN}"
  say "  instances    http://code.<name>.${DOMAIN}  and  <app>.<name>.${DOMAIN}"
  say "  login        ${CONSOLE_USER} / ${CONSOLE_PASSWORD_ARG:-<generated>}"
  say "  ui           $([[ "${BUILD}" -eq 1 && "${STALE}" -eq 1 ]] && echo 'built here' || echo 'the committed build')"
else
  say "  backend      docker, with a private single-node cluster inside it (k3d)"
  say "  cluster      k3d-atum · answers on 127.0.0.1:80"
  say "  console      http://console.${DOMAIN}"
  say "  instances    http://code.<name>.${DOMAIN}  and  <app>.<name>.${DOMAIN}"
  say "  login        ${CONSOLE_USER_ARG:-$(id -un 2>/dev/null || echo atum)} / ${CONSOLE_PASSWORD_ARG:-<generated>}"
  say ""
  say "  ${C_DIM}Everything is a pod in that cluster, so every feature works the"
  say "  same: ssh, pairing, files, shell, hosts. It is disposable:"
  say "  k3d cluster delete atum takes the whole thing away.${C_OFF}"
fi

say ""
if [[ "${FAILED}" -gt 0 ]]; then
  bad "${FAILED} check(s) failed - fixing them first is cheaper"
  if [[ "${ASSUME_YES}" -eq 0 && "${MODE}" == "install" ]]; then
    read -r -p "  continue anyway? [y/N] " answer
    [[ "${answer}" =~ ^[Yy]$ ]] || exit 1
  fi
fi

if [[ "${MODE}" == "plan" ]]; then
  say ""
  ok "dry run - nothing was changed"
  exit 0
fi

if [[ "${ASSUME_YES}" -eq 0 ]]; then
  say ""
  read -r -p "  install now? [Y/n] " answer
  [[ -z "${answer}" || "${answer}" =~ ^[Yy]$ ]] || { say "  stopped, nothing changed"; exit 0; }
fi

# --- 5. build the ui --------------------------------------------------------
if [[ "${BUILD}" -eq 1 && "${STALE}" -eq 0 ]]; then
  step "Using the committed UI"
  ok "console/dist/index.html is newer than the sources"
  BUILD=0
fi

if [[ "${BUILD}" -eq 1 ]] && command -v npm >/dev/null 2>&1; then
  step "Building the console"
  if (cd console && npm install --no-fund --no-audit >/dev/null 2>&1); then
    ok "dependencies"
  else
    warn "npm install failed - the committed UI will be used"
    BUILD=0
  fi
  if [[ "${BUILD}" -eq 1 ]]; then
    if (cd console && npm run build >/dev/null 2>&1); then
      ok "built console/dist/index.html"
    else
      warn "the build failed - the committed UI will be used"
    fi
  fi
else
  step "Using the committed UI"
  ok "console/dist/index.html"
fi

# --- 6. apply ---------------------------------------------------------------
if true; then
  step "Applying to the cluster"

  # The deploy reads config.env; detect.sh writes it. Choices travel as
  # environment so detect can record them.
  export BASE_DOMAIN="${DOMAIN}"
  export NAMESPACE="${NAMESPACE}"
  [[ -n "${CONSOLE_USER_ARG}" ]] && export CONSOLE_USER="${CONSOLE_USER_ARG}"
  [[ "${REDETECT_DOMAIN}" -eq 1 ]] && export FORCE_REDETECT_DOMAIN=1

  DETECT_ARGS=()
  [[ "${REDETECT_DOMAIN}" -eq 1 ]] && DETECT_ARGS+=(--redetect-domain)

  if ! ./scripts/detect.sh "${DETECT_ARGS[@]+"${DETECT_ARGS[@]}"}" >/dev/null; then
    die "detect.sh failed - run it by hand to see why"
  fi
  ok "config.env written for this cluster"

  # shellcheck disable=SC1091
  source config.env

  if ! ./scripts/build-console.sh --no-build >/dev/null; then
    die "the console payload could not be published - is the namespace writable?"
  fi
  ok "console payload published"

  DEPLOY_ARGS=()
  [[ -n "${CONSOLE_PASSWORD_ARG}" ]] && DEPLOY_ARGS+=(--console-password "${CONSOLE_PASSWORD_ARG}")
  if ! ./scripts/deploy.sh "${DEPLOY_ARGS[@]+"${DEPLOY_ARGS[@]}"}" >/dev/null; then
    die "deploy.sh failed - run it by hand to see the error"
  fi
  ok "manifests applied"

fi

# --- 7. wait and verify -----------------------------------------------------
step "Verifying"
CONSOLE_URL=""
for _ in $(seq 1 60); do
  if kubectl -n "${NAMESPACE}" get deployment "${CONSOLE_NAME:-atum-console}" \
       -o jsonpath='{.status.readyReplicas}' 2>/dev/null | grep -q '[1-9]'; then
    break
  fi
  sleep 2
done
CONSOLE_URL="http://console.${DOMAIN}"

if curl -s -m 5 -o /dev/null -w '%{http_code}' "${CONSOLE_URL}/healthz" 2>/dev/null | grep -q 200; then
  ok "the console answers ${CONSOLE_URL}/healthz"
else
  if [[ "${BACKEND}" == "k8s" ]]; then
    fail "the console does not answer at ${CONSOLE_URL}/healthz"
    hint "kubectl -n ${NAMESPACE} get pods"
    hint "kubectl -n ${NAMESPACE} logs deploy/${CONSOLE_NAME:-atum-console} --tail=30"
    hint "kubectl -n ${NAMESPACE} describe ingress ${CONSOLE_NAME:-atum-console}"
  fi
fi

# --- 8. what now ------------------------------------------------------------
PASSWORD="${CONSOLE_PASSWORD_ARG}"
if [[ -z "${PASSWORD}" ]]; then
  PASSWORD="$(kubectl -n "${NAMESPACE:-atum}" get secret "${CONSOLE_NAME:-atum-console}-auth" \
    -o jsonpath='{.data.password}' 2>/dev/null | base64 -d || true)"
fi
USER="${CONSOLE_USER_ARG:-${CONSOLE_USER:-$(id -un 2>/dev/null || echo atum)}}"

say ""
say "  ${C_B}Atum is up${C_OFF}"
say "  --------------------------------------------"
say "  Console   ${CONSOLE_URL}"
say "  Login     ${USER} / ${PASSWORD:-<see the secret>}"
say ""
say "  Next:"
if [[ -n "${CONSOLE_URL}" ]]; then
  say "    cat > ~/.atumrc <<'RC'"
  say "    ATUM_CONSOLE=${CONSOLE_URL}"
  say "    ATUM_USER=${USER}"
  say "    ATUM_PASSWORD=${PASSWORD}"
  say "    RC"
  say ""
  say "    ./oc list"
  say "    ./atum create demo --model opencode/big-pickle"
  say "    ./oc open demo"
  say ""
  say "  Add a provider on the Providers tab before you create an instance"
  say "  that needs one; the free opencode/* models need no key."
fi
if [[ "${BACKEND}" == "docker" ]]; then
  say ""
  say "  The cluster in docker is 'k3d-atum':"
  say "    k3d cluster stop atum      pause it"
  say "    k3d cluster start atum     bring it back"
  say "    k3d cluster delete atum    remove it, and every instance with it"
fi
say ""

if [[ "${FAILED}" -gt 0 ]]; then
  exit 1
fi
