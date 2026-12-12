#!/usr/bin/env bash
#
# tls.sh - a certificate for the console, from a CA of our own.
#
# The console's address is usually a private one (a tailnet or a LAN), so no
# public ACME challenge can reach it. cert-manager mints a small private CA and
# a leaf for the console's host instead; the CA is what the clients trust.
#
#   ./scripts/tls.sh
#
# It is idempotent: run it again to renew, or after changing BASE_DOMAIN. It
# writes the CA to CONSOLE_CA_FILE (default ~/.opencode-sandbox-ca.crt), which
# is what mcp.sh, eval.sh and curl use.
#
# Then: CONSOLE_TLS_SECRET=console-tls in config.env, and ./scripts/deploy.sh.
# The ingress gets spec.tls alongside the existing http rule - nothing is
# redirected, so a client on http keeps working until it is moved.
#
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "${SCRIPT_DIR}/.." && pwd)"

if [[ -f "${REPO_ROOT}/config.env" ]]; then
  # shellcheck disable=SC1091
  source "${REPO_ROOT}/config.env"
fi

NAMESPACE="${NAMESPACE:-opencode-sandbox}"
CONSOLE_NAME="${CONSOLE_NAME:-console}"
BASE_DOMAIN="${BASE_DOMAIN:-}"
CONSOLE_TLS_SECRET="${CONSOLE_TLS_SECRET:-console-tls}"
CONSOLE_CA_FILE="${CONSOLE_CA_FILE:-${HOME}/.opencode-sandbox-ca.crt}"
CERT_MANAGER_NAMESPACE="${CERT_MANAGER_NAMESPACE:-cert-manager}"

ok()   { printf '  \033[1;32mok\033[0m   %s\n' "$*"; }
warn() { printf '  \033[1;33mwarn\033[0m %s\n' "$*"; }
die()  { printf '  \033[1;31mfail\033[0m %s\n' "$*" >&2; exit 1; }

[[ -n "${BASE_DOMAIN}" ]] || die "BASE_DOMAIN is empty - run ./scripts/detect.sh first"
HOST="${CONSOLE_NAME}.${BASE_DOMAIN}"

command -v kubectl >/dev/null 2>&1 || die "kubectl is not installed"
kubectl get crd certificates.cert-manager.io >/dev/null 2>&1 \
  || die "cert-manager is not installed (no certificates.cert-manager.io)"

# The CA lives in cert-manager's cluster-resource namespace: a ClusterIssuer
# reads its key from there, whatever namespace the leaf is in.
CA_SECRET="opencode-sandbox-ca"

log() { printf '\n==> %s\n' "$*"; }

log "the CA"
kubectl apply -f - >/dev/null <<EOF
apiVersion: cert-manager.io/v1
kind: ClusterIssuer
metadata:
  name: opencode-selfsigned
spec:
  selfSigned: {}
---
apiVersion: cert-manager.io/v1
kind: Certificate
metadata:
  name: ${CA_SECRET}
  namespace: ${CERT_MANAGER_NAMESPACE}
spec:
  isCA: true
  commonName: OpenCode Sandbox CA
  secretName: ${CA_SECRET}
  duration: 87600h
  renewBefore: 720h
  privateKey:
    algorithm: ECDSA
    size: 256
    # A rotated CA key would invalidate every leaf already issued. Keep it,
    # and rotate deliberately by deleting the secret.
    rotationPolicy: Never
  issuerRef:
    name: opencode-selfsigned
    kind: ClusterIssuer
---
apiVersion: cert-manager.io/v1
kind: ClusterIssuer
metadata:
  name: opencode-ca
spec:
  ca:
    secretName: ${CA_SECRET}
EOF
kubectl -n "${CERT_MANAGER_NAMESPACE}" wait --for=condition=Ready \
  "certificate/${CA_SECRET}" --timeout=120s >/dev/null \
  || die "the CA certificate never became ready"
ok "CA ready (${CERT_MANAGER_NAMESPACE}/${CA_SECRET})"

log "the leaf"
kubectl apply -f - >/dev/null <<EOF
apiVersion: cert-manager.io/v1
kind: Certificate
metadata:
  name: "${CONSOLE_TLS_SECRET}"
  namespace: ${NAMESPACE}
spec:
  secretName: ${CONSOLE_TLS_SECRET}
  duration: 2160h
  renewBefore: 720h
  dnsNames:
    - ${HOST}
  issuerRef:
    name: opencode-ca
    kind: ClusterIssuer
EOF
kubectl -n "${NAMESPACE}" wait --for=condition=Ready \
  "certificate/${CONSOLE_TLS_SECRET}" --timeout=120s >/dev/null \
  || die "the console certificate never became ready"
ok "leaf ready for ${HOST} (secret ${CONSOLE_TLS_SECRET})"

log "the CA file"
kubectl -n "${CERT_MANAGER_NAMESPACE}" get secret "${CA_SECRET}" \
  -o jsonpath='{.data.ca\.crt}' | base64 -d > "${CONSOLE_CA_FILE}"
chmod 644 "${CONSOLE_CA_FILE}"
ok "${CONSOLE_CA_FILE}"

cat <<EOF

  Set in config.env:   CONSOLE_TLS_SECRET=${CONSOLE_TLS_SECRET}
  Then:                ./scripts/deploy.sh

  Trust the CA on a client (https is refused until you do):

    Linux    sudo cp ${CONSOLE_CA_FILE} /usr/local/share/ca-certificates/opencode-sandbox-ca.crt
             sudo update-ca-certificates
    macOS    sudo security add-trusted-cert -d -r trustRoot \\
               -k /Library/Keychains/System.keychain ${CONSOLE_CA_FILE}
    Node     export NODE_EXTRA_CA_CERTS=${CONSOLE_CA_FILE}
    curl     curl --cacert ${CONSOLE_CA_FILE} https://${HOST}/healthz

  mcp.sh and eval.sh read CONSOLE_CA_FILE (or OC_CA) themselves.

EOF
