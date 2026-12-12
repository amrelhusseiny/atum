#!/usr/bin/env bash
#
# eval.sh - exercise the core of a running deployment and report pass/fail.
#
#   ./scripts/eval.sh                 the usual suite
#   ./scripts/eval.sh --keep          do not destroy the instances it creates
#
# It talks to the console's HTTP API and to kubectl, uses a throwaway instance
# of its own, and never touches an instance it did not create.
#
# Exit code: 0 when every check passes, 1 otherwise.
#
set -uo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
cd "${REPO_ROOT}" || exit 1

KEEP=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --keep)         KEEP=1; shift ;;
    -h|--help)      sed -n '2,12p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown option '$1'" >&2; exit 2 ;;
  esac
done

PASS=0
FAIL=0
SKIP=0
SKIPPED=()
ok()   { printf '  \033[1;32mPASS\033[0m %s\n' "$*"; PASS=$((PASS + 1)); }
bad()  { printf '  \033[1;31mFAIL\033[0m %s\n' "$*"; FAIL=$((FAIL + 1)); }
skip() {
  printf '  \033[1;33mSKIP\033[0m %s\n' "$*"
  SKIP=$((SKIP + 1))
  SKIPPED+=("$*")
}
# A skip the environment forces (no HTTP3 in curl, --keep), not a gap in the
# product. These do not fail strict mode.
envskip() { skip "$*"; SKIPPED[${#SKIPPED[@]}-1]=""; }
say()  { printf '\n==> %s\n' "$*"; }

# --- configuration ----------------------------------------------------------
[[ -f config.env ]] || { echo "no config.env - run ./scripts/detect.sh first" >&2; exit 2; }
# shellcheck disable=SC1091
source config.env

NAMESPACE="${NAMESPACE:-opencode-sandbox}"
CONSOLE_NAME="${CONSOLE_NAME:-console}"
BASE="${BASE_DOMAIN:-}"

# The console's login: the same place ./scripts/console-password.sh reads it.
CONSOLE_USER="${CONSOLE_USER:-$(kubectl -n "${NAMESPACE}" get secret "${CONSOLE_NAME}-auth" -o jsonpath='{.data.username}' 2>/dev/null | base64 -d)}"
CONSOLE_USER="${CONSOLE_USER:-opencode}"
PASSWORD="${OC_PASSWORD:-$(kubectl -n "${NAMESPACE}" get secret "${CONSOLE_NAME}-auth" -o jsonpath='{.data.password}' 2>/dev/null | base64 -d)}"

# The scheme follows the certificate, when one is configured. Its CA is what
# curl and Node trust, so put it where every curl below inherits it.
SCHEME="http"
CURL_CA=()
CA_FILE=""
if [[ -n "${CONSOLE_TLS_SECRET:-}" ]]; then
  SCHEME="https"
  CA_FILE="${OC_CA:-${CONSOLE_CA_FILE:-${HOME}/.opencode-sandbox-ca.crt}}"
  if [[ -f "${CA_FILE}" ]]; then
    CURL_CA=(--cacert "${CA_FILE}")
    export CURL_CA_BUNDLE="${CA_FILE}"
    export NODE_EXTRA_CA_CERTS="${CA_FILE}"
  fi
fi

if [[ -n "${OC_CONSOLE:-}" ]]; then
  URL="${OC_CONSOLE}"
elif [[ -n "${BASE}" ]]; then
  URL="${SCHEME}://${CONSOLE_NAME}.${BASE}"
else
  echo "no console url: set OC_CONSOLE" >&2; exit 2
fi

AUTH=(-u "${CONSOLE_USER}:${PASSWORD}")
TMP="$(mktemp -d)"
trap 'rm -rf "${TMP}"' EXIT

api() { curl -s -m 60 "${AUTH[@]}" "$@"; }
code() { curl -s -m 60 -o /dev/null -w '%{http_code}' "${AUTH[@]}" "$@"; }

# Ask the instance's loopback broker from inside its own pod. The caller is
# the opencode container, which is exactly the boundary these checks cover.
broker_json() {
  local path="$1"
  kubectl -n "${NAMESPACE}" exec "deploy/opencode-${NAME}" -c opencode -- \
    node -e '
      fetch("http://127.0.0.1:8081" + process.argv[1])
        .then(async (r) => process.stdout.write(JSON.stringify({
          status: r.status,
          body: await r.text(),
        })))
        .catch((e) => process.stdout.write(JSON.stringify({
          status: 0,
          body: String(e),
        })));
    ' "${path}" 2>/dev/null
}

broker_post() {
  local path="$1" body="$2"
  kubectl -n "${NAMESPACE}" exec "deploy/opencode-${NAME}" -c opencode -- \
    node -e '
      fetch("http://127.0.0.1:8081" + process.argv[1], {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: process.argv[2],
      })
        .then(async (r) => process.stdout.write(JSON.stringify({
          status: r.status,
          body: await r.text(),
        })))
        .catch((e) => process.stdout.write(JSON.stringify({
          status: 0,
          body: String(e),
        })));
    ' "${path}" "${body}" 2>/dev/null
}

# --- 0. the front door ------------------------------------------------------
say "The console"
[[ "$(curl -s -m 10 -o /dev/null -w '%{http_code}' "${URL}/healthz")" == "200" ]] \
  && ok "healthz answers 200" || bad "healthz does not answer 200"

[[ "$(curl -s -m 10 -o /dev/null -w '%{http_code}' "${URL}/api/state")" == "401" ]] \
  && ok "the api refuses an unauthenticated request" || bad "the api answered without credentials"

# The PWA shell, manifest and icons must be public. Chrome and iOS fetch them
# before the browser has a session.
for public_path in / /app.js /style.css /TerminalPanel.js /manifest.webmanifest /sw.js /icon-192.png /icon-512.png /icon-maskable-512.png /apple-touch-icon.png; do
  code="$(curl -s -m 10 -o /dev/null -w '%{http_code}' "${URL}${public_path}")"
  [[ "${code}" == "200" ]] \
    && ok "public asset ${public_path} answers 200" \
    || bad "public asset ${public_path} answered ${code}"
done
MANIFEST_TYPE="$(curl -sSI -m 10 "${URL}/manifest.webmanifest" | tr -d '\r' | grep -i '^content-type:' | awk '{print $2}')"
[[ "${MANIFEST_TYPE}" == application/manifest+json ]] \
  && ok "the manifest has the manifest+json content type" \
  || bad "the manifest content type is ${MANIFEST_TYPE:-missing}"

# A returning browser keeps the first shell it cached until a NEW service
# worker takes over, and a new worker only exists when sw.js bytes change. The
# build stamps the cache name with the UI hash; an unstamped sw.js is the bug
# that froze every visitor on the day they first arrived.
SW_CACHE="$(curl -s -m 10 "${URL}/sw.js" | grep -o 'const CACHE = "[^"]*"' | head -1)"
if echo "${SW_CACHE}" | grep -Eq '^const CACHE = "opencode-console-[0-9a-f]{32}"$'; then
  ok "the served service worker is stamped with the UI hash"
else
  bad "sw.js is not stamped (${SW_CACHE:-no CACHE line}) - browsers will keep the old shell"
fi

# The API 401 is JSON and does not ask the browser for a Basic login.
if curl -sSI -m 10 "${URL}/api/state" | tr -d '\r' | grep -qi '^www-authenticate:'; then
  bad "the api still sends a browser Basic-auth challenge"
else
  ok "the api 401 is JSON without a browser auth challenge"
fi

COOKIE_JAR="${TMP}/console-cookies"
LOGIN_BODY="$(python3 -c 'import json,sys; print(json.dumps({"username":sys.argv[1],"password":sys.argv[2]}))' "${CONSOLE_USER}" "${PASSWORD}")"
LOGIN_CODE="$(curl -s -m 10 -c "${COOKIE_JAR}" -D "${TMP}/login-headers" -o /dev/null -w '%{http_code}' \
  -H 'content-type: application/json' -d "${LOGIN_BODY}" "${URL}/api/login")"
[[ "${LOGIN_CODE}" == "200" ]] && ok "the browser login succeeds" || bad "the browser login answered ${LOGIN_CODE}"
if grep -i '^set-cookie:' "${TMP}/login-headers" | tr -d '\r' | grep -q 'oc_session='; then
  COOKIE_LINE="$(grep -i '^set-cookie:' "${TMP}/login-headers" | tr -d '\r')"
  echo "${COOKIE_LINE}" | grep -q 'HttpOnly' \
    && echo "${COOKIE_LINE}" | grep -q 'SameSite=Strict' \
    && ok "the session cookie is HttpOnly and SameSite=Strict" \
    || bad "the session cookie is missing HttpOnly or SameSite=Strict"
else
  bad "the login response did not set oc_session"
fi
[[ "$(curl -s -m 10 -b "${COOKIE_JAR}" -o /dev/null -w '%{http_code}' "${URL}/api/state")" == "200" ]] \
  && ok "the cookie opens the api" || bad "the cookie does not open the api"
if [[ "${SCHEME}" == "https" ]]; then
  grep -i '^set-cookie:' "${TMP}/login-headers" | tr -d '\r' | grep -q '; Secure' \
    && ok "the session cookie is Secure on https" || bad "the session cookie is not Secure on https"
fi
WRONG_LOGIN="$(curl -s -m 10 -o /dev/null -w '%{http_code}' -H 'content-type: application/json' \
  -d '{"username":"nobody","password":"wrong"}' "${URL}/api/login")"
[[ "${WRONG_LOGIN}" == "401" ]] && ok "a wrong login is refused" || bad "a wrong login answered ${WRONG_LOGIN}"
curl -s -m 10 -b "${COOKIE_JAR}" -c "${COOKIE_JAR}" -X POST "${URL}/api/logout" >/dev/null
[[ "$(curl -s -m 10 -b "${COOKIE_JAR}" -o /dev/null -w '%{http_code}' "${URL}/api/state")" == "401" ]] \
  && ok "logout removes the session" || bad "logout did not remove the session"
[[ "$(curl -s -m 10 -u "${CONSOLE_USER}:${PASSWORD}" -o /dev/null -w '%{http_code}' "${URL}/api/state")" == "200" ]] \
  && ok "http basic still works for cli clients" || bad "http basic stopped working for cli clients"

# The file proxy and unknown API routes must not fall through to the shell.
[[ "$(curl -s -m 10 -o /dev/null -w '%{http_code}' "${URL}/i/some-instance/workspace/x.js")" == "401" ]] \
  && ok "the file proxy is protected" || bad "the file proxy answered without auth"
UNKNOWN_TYPE="$(curl -s -m 10 -o /dev/null -w '%{content_type}' "${URL}/api/does-not-exist")"
[[ "${UNKNOWN_TYPE}" == application/json* ]] \
  && ok "an unknown api route is json, not the shell" || bad "an unknown api route answered ${UNKNOWN_TYPE}"
MISSING_ASSET="$(curl -s -m 10 -o /dev/null -w '%{http_code}' "${URL}/missing-bundle.js")"
[[ "${MISSING_ASSET}" == "404" ]] \
  && ok "a missing asset is a 404, not the shell" || bad "a missing asset answered ${MISSING_ASSET}"

# The workspace proxy must not be able to walk out of /workspace. These use an
# existing instance so they can run before the eval creates its own.
FIRST_INSTANCE="$(api "${URL}/api/state" | python3 -c '
import json,sys
rows = json.load(sys.stdin).get("instances") or []
print(rows[0]["name"] if rows else "")
' 2>/dev/null)"
if [[ -n "${FIRST_INSTANCE}" ]]; then
  TRAVERSAL="$(code "${URL}/api/instances/${FIRST_INSTANCE}/workspace?path=../../..")"
  [[ "${TRAVERSAL}" == "400" ]] \
    && ok "a workspace path that climbs out is refused" \
    || bad "a workspace traversal answered ${TRAVERSAL}, not 400"
  ABSOLUTE="$(code "${URL}/api/instances/${FIRST_INSTANCE}/workspace?path=/etc")"
  [[ "${ABSOLUTE}" == "400" ]] \
    && ok "an absolute path outside the workspace is refused" \
    || bad "an absolute workspace path answered ${ABSOLUTE}, not 400"
  ENCODED="$(code "${URL}/api/instances/${FIRST_INSTANCE}/workspace?path=%2e%2e%2f%2e%2e")"
  [[ "${ENCODED}" == "400" ]] \
    && ok "an encoded traversal is refused too" \
    || bad "an encoded traversal answered ${ENCODED}, not 400"
  LEGIT="$(code "${URL}/api/instances/${FIRST_INSTANCE}/workspace?path=")"
  [[ "${LEGIT}" == "200" ]] \
    && ok "the workspace root still lists" \
    || bad "the workspace root answered ${LEGIT}"
  MISSING_DIR="$(code "${URL}/api/instances/${FIRST_INSTANCE}/workspace?path=no-such-dir-eval")"
  [[ "${MISSING_DIR}" == "404" ]] \
    && ok "a missing workspace directory is a 404, not a 500" \
    || bad "a missing workspace directory answered ${MISSING_DIR}, not 404"
  PROXY_TRAVERSAL="$(code --path-as-is "${URL}/i/${FIRST_INSTANCE}/workspace/%2e%2e/%2e%2e/etc/passwd")"
  [[ "${PROXY_TRAVERSAL}" == "404" || "${PROXY_TRAVERSAL}" == "400" ]] \
    && ok "the file proxy refuses a traversal" \
    || bad "the file proxy traversal answered ${PROXY_TRAVERSAL}"
fi

# An unknown provider must be refused at create, not created and left broken.
BAD_PROVIDER="$(code -X POST -H 'content-type: application/json' \
  -d "{\"name\":\"eval-badprov-${RANDOM}\",\"provider\":\"no-such-provider\",\"model\":\"x\"}" \
  "${URL}/api/instances")"
[[ "${BAD_PROVIDER}" == "400" ]] \
  && ok "create refuses an unknown provider" \
  || bad "create accepted an unknown provider (${BAD_PROVIDER})"

# Every running instance must have its pinned binary in the shared cache.
# When the seeder pruned a pinned version, a restart failed with ENOENT and the
# instance could not come back. This checks the cache directly, not just that
# the pod is up: a running pod can still be holding a binary that is gone from
# the cache, and the next restart would then fail.
PINNED="$(api "${URL}/api/state" | python3 -c '
import json,sys
rows = json.load(sys.stdin).get("instances") or []
print("\n".join(sorted({i["opencodeVersion"] for i in rows if i.get("opencodeVersion")})))
' 2>/dev/null)"
if [[ -n "${PINNED}" ]]; then
  CACHE_POD="opencode-cache-check-${RANDOM}"
  CACHE_LIST="$(kubectl -n "${NAMESPACE}" run "${CACHE_POD}" --rm -i --restart=Never \
    --image="${NODE_IMAGE:-node:26.13.0-alpine}" \
    --overrides='{"spec":{"volumes":[{"name":"c","persistentVolumeClaim":{"claimName":"opencode-bin-cache"}}],"containers":[{"name":"c","image":"'"${NODE_IMAGE:-node:26.13.0-alpine}"'","command":["sh","-c","ls /c"],"volumeMounts":[{"name":"c","mountPath":"/c"}]}]}}' \
    2>/dev/null | tr -d '\r')"
  MISSING=""
  while IFS= read -r v; do
    [[ -z "${v}" ]] && continue
    echo "${CACHE_LIST}" | grep -qx "${v}" || MISSING="${MISSING} ${v}"
  done <<< "${PINNED}"
  if [[ -z "${MISSING}" ]]; then
    ok "every pinned OpenCode version is still in the cache"
  else
    bad "a pinned OpenCode version was pruned:${MISSING} - a restart of that instance would fail"
  fi
fi

# --- 0b. the certificate ----------------------------------------------------
if [[ "${SCHEME}" == "https" ]]; then
  say "TLS"
  if [[ ${#CURL_CA[@]} -gt 0 ]]; then
    ok "a CA is on disk (${CA_FILE})"
  else
    bad "tls is configured but ${CA_FILE} is missing - run ./scripts/tls.sh"
  fi
  [[ "$(curl -s -m 10 -o /dev/null -w '%{http_code}' "${URL}/healthz")" == "200" ]] \
    && ok "https answers with that CA" || bad "https does not answer"

  H2="$(curl -s --http2 "${CURL_CA[@]}" -o /dev/null -w '%{http_version}' "${URL}/healthz" 2>/dev/null || true)"
  [[ "${H2}" == "2" ]] && ok "HTTP/2 is available" || bad "HTTP/2 answered ${H2:-nothing}"
  H1="$(curl -s --http1.1 "${CURL_CA[@]}" -o /dev/null -w '%{http_version}' "${URL}/healthz" 2>/dev/null || true)"
  [[ "${H1}" == "1.1" ]] && ok "HTTP/1.1 remains a fallback" || bad "HTTP/1.1 answered ${H1:-nothing}"
  if curl -V | grep -qi 'HTTP3'; then
    H3="$(curl -s --http3 "${CURL_CA[@]}" -o /dev/null -w '%{http_version}' "${URL}/healthz" 2>/dev/null || true)"
    [[ "${H3}" == "3" ]] && ok "HTTP/3 answers over QUIC" || bad "HTTP/3 answered ${H3:-nothing}"
    ALT="$(curl -sSI --http2 "${CURL_CA[@]}" "${URL}/healthz" | tr -d '\r' | grep -i '^alt-svc: h3="' || true)"
    [[ -n "${ALT}" ]] && ok "HTTP/2 advertises h3 via Alt-Svc" || bad "HTTP/2 does not advertise h3"
  else
    envskip "HTTP/3 (curl has no HTTP3 support)"
  fi

  # http was not removed: a client that has not been moved yet still works,
  # and the rollback is the same patch.
  HOST="${URL#*://}"
  HOST="${HOST%%/*}"
  HTTP_URL="http://${HOST}"
  [[ "$(curl -s -m 10 -o /dev/null -w '%{http_code}' "${HTTP_URL}/healthz")" == "200" ]] \
    && ok "http still answers, unredirected" || bad "http stopped answering - this was supposed to be additive"
  if openssl s_client -connect "${HOST}:443" -servername "${HOST}" -CAfile "${CA_FILE}" </dev/null 2>/dev/null \
    | openssl x509 -noout -checkhost "${HOST}" >/dev/null 2>&1; then
    ok "the certificate covers ${HOST}"
  else
    bad "the certificate does not cover ${HOST}"
  fi

  # The api reference should advertise the scheme the ingress serves.
  if [[ "$(api "${URL}/api/v1/openapi.json" | python3 -c 'import json,sys; print(json.load(sys.stdin)["servers"][0]["url"].split(":")[0])' 2>/dev/null)" == "https" ]]; then
    ok "the api reference advertises https"
  else
    bad "the api reference still advertises http"
  fi
fi

STATE="$(api "${URL}/api/state")"
if [[ -n "${STATE}" ]]; then
  echo "${STATE}" > "${TMP}/state.json"
  ok "state answers with credentials"
else
  bad "state did not answer"
  echo "" > "${TMP}/state.json"
fi

python3 - "${TMP}/state.json" <<'PY' && ok "state carries instances, secrets, providers, policy, system" || bad "state is missing a key the ui needs"
import json,sys
d=json.load(open(sys.argv[1]))
need=["instances","secrets","providers","policy","system","baseDomain","namespace","version"]
missing=[k for k in need if k not in d]
print("    missing:", missing) if missing else None
sys.exit(1 if missing else 0)
PY

curl -s -D "${TMP}/state-gzip.h" -o "${TMP}/state-gzip" \
  -H 'Accept-Encoding: gzip' "${AUTH[@]}" "${URL}/api/state" >/dev/null 2>&1
if grep -qi '^content-encoding: gzip' "${TMP}/state-gzip.h" \
  && gunzip -c "${TMP}/state-gzip" 2>/dev/null | python3 -c 'import json,sys; d=json.load(sys.stdin); sys.exit(0 if d.get("instances") is not None else 1)' 2>/dev/null; then
  ok "state is gzipped for browsers"
else
  bad "state is not gzipped for browsers"
fi

# The state must agree with the cluster, not merely have the right keys.
python3 - "${TMP}/state.json" "${NAMESPACE}" <<'PY' && ok "state matches the deployments and providers" || bad "state disagrees with the cluster"
import json, subprocess, sys
d = json.load(open(sys.argv[1]))
names = {i["name"] for i in d.get("instances") or []}
raw = subprocess.run(
    ["kubectl", "-n", sys.argv[2], "get", "deployments",
     "-l", "app.kubernetes.io/name=opencode", "-o", "json"],
    capture_output=True, text=True,
).stdout
items = json.loads(raw or "{}").get("items") or []
deployed = {
    (i.get("metadata", {}).get("labels", {}) or {}).get("app.kubernetes.io/instance")
    for i in items
}
deployed.discard(None)
if names != deployed:
    print("    state instances:", sorted(names))
    print("    deployed:        ", sorted(deployed))
    sys.exit(1)
ids = {p.get("id") for p in d.get("providers") or []}
if not isinstance(d.get("system"), dict) or not ids:
    print("    providers or system missing")
    sys.exit(1)
sys.exit(0)
PY

BEFORE="$(python3 -c 'import json,sys; print("\n".join(sorted(i["name"] for i in json.load(open(sys.argv[1]))["instances"])))' "${TMP}/state.json")"
INSTANCES="$(echo "${BEFORE}" | grep -c . || true)"
say "State: ${INSTANCES} instance(s)"

MEM="$(python3 -c 'import json,sys; s=json.load(open(sys.argv[1]))["system"]; print(s["cpuMillicores"], s["memoryBytes"])' "${TMP}/state.json")"
[[ "${MEM}" != "0 0" ]] && ok "system usage is reported (${MEM})" || bad "system usage is all zero (metrics-server?)"

# --- 1. the page ------------------------------------------------------------
say "The page"
# A browser sends this; the console answers gzip only when it does.
curl -s -m 20 -D "${TMP}/h1" -o "${TMP}/index.gz" -H 'Accept-Encoding: gzip' "${AUTH[@]}" "${URL}/" >/dev/null 2>&1
SIZE="$(wc -c < "${TMP}/index.gz")"
ENC="$(grep -i '^content-encoding' "${TMP}/h1" | tr -d '\r' | awk '{print $2}')"
ETAG="$(grep -i '^etag' "${TMP}/h1" | tr -d '\r' | awk '{print $2}')"

if [[ "${ENC}" == "gzip" ]]; then
  ok "the page is sent gzipped (${SIZE} bytes)"
else
  bad "the page is sent uncompressed (${SIZE} bytes)"
fi
if [[ -n "${ETAG}" ]]; then
  ok "the page carries an etag (${ETAG})"
  CODE="$(curl -s -m 10 -o /dev/null -w '%{http_code}' -H 'Accept-Encoding: gzip' -H "If-None-Match: ${ETAG}" "${AUTH[@]}" "${URL}/")"
  [[ "${CODE}" == "304" ]] && ok "a repeat request answers 304" || bad "a repeat request answers ${CODE}, not 304"
else
  bad "the page carries no etag, so it is downloaded again every time"
fi
# The bytes must still be the app.
if [[ "${ENC}" == "gzip" ]]; then
  # head closes the pipe early, so gunzip is killed - pipefail would fail this
  # even when the bytes are right.
  gunzip -c "${TMP}/index.gz" 2>/dev/null | head -c 400 > "${TMP}/head.txt" || true
  grep -qi '<!doctype html' "${TMP}/head.txt" \
    && ok "the gzipped page decompresses to the app" || bad "the gzipped page does not decompress to html"
fi
# A client that does not ask for gzip must still get the app.
curl -s -m 20 -o "${TMP}/index.raw" "${AUTH[@]}" "${URL}/" >/dev/null 2>&1
head -c 100 "${TMP}/index.raw" | grep -qi '<!doctype html' \
  && ok "a client without gzip still gets the page" || bad "the page is broken for a client without gzip"

# --- 1b. the headers --------------------------------------------------------
# These are the defaults a control plane should ship with. A regression here is
# silent: the app keeps working and the protection is gone.
say "The headers"
HDRS="$(curl -s -m 20 -D - -o /dev/null "${AUTH[@]}" "${URL}/" 2>/dev/null | tr -d '\r')"
for pair in \
  "content-security-policy:default-src 'self'" \
  "x-content-type-options:nosniff" \
  "x-frame-options:DENY" \
  "referrer-policy:no-referrer" \
  "permissions-policy:camera=()" \
  "cross-origin-opener-policy:same-origin"; do
  name="${pair%%:*}"
  want="${pair#*:}"
  if grep -qi "^${name}: .*${want}" <<<"${HDRS}"; then
    ok "${name} is set"
  else
    bad "${name} is missing or wrong: $(grep -i "^${name}:" <<<"${HDRS}" | head -1)"
  fi
done
grep -qi "^content-security-policy: .*frame-ancestors 'none'" <<<"${HDRS}" \
  && ok "the console refuses to be framed" \
  || bad "the console may be framed"
grep -qi "^content-security-policy: .*'unsafe-eval'" <<<"${HDRS}" \
  && bad "the page policy allows eval" \
  || ok "the page policy does not allow eval"

# The theme is decided before the app renders, and the boot script must not
# write a choice: that is what used to freeze the console on the system's first
# answer. This reads the served page, not a browser.
THEME_COLORS="$(grep -o 'name="theme-color" content="[^"]*"' "${TMP}/index.raw" 2>/dev/null | sed 's/.*content="//;s/"//' | tr '\n' ' ')"
if grep -q 'prefers-color-scheme: dark' "${TMP}/index.raw" 2>/dev/null     && grep -q 'prefers-color-scheme: light' "${TMP}/index.raw" 2>/dev/null; then
  ok "the page declares a theme colour for both schemes (${THEME_COLORS% })"
else
  bad "the page has no theme colour per scheme"
fi
# The one line that matters: no localStorage.setItem in the boot script.
if sed -n '/<script>/,/<\/script>/p' "${TMP}/index.raw" | grep -q 'setItem'; then
  bad "the boot script stores a theme, which freezes it on the first answer"
else
  ok "the boot script applies the theme without storing a choice"
fi

# --- 2. the refresh ---------------------------------------------------------
say "The refresh"
TIMES=()
for _ in 1 2 3; do
  TIMES+=("$(curl -s -m 60 -o /dev/null -w '%{time_total}' "${AUTH[@]}" "${URL}/api/state")")
done
MEDIAN="$(printf '%s\n' "${TIMES[@]}" | sort -n | sed -n 2p)"
python3 - "${MEDIAN}" <<'PY' && ok "state answers in ${MEDIAN}s" || bad "state takes ${MEDIAN}s (over the 0.15s budget)"
import sys
print("")
sys.exit(0 if float(sys.argv[1]) < 0.15 else 1)
PY

# --- 3. providers and models ------------------------------------------------
say "Providers"
PROVIDERS="$(api "${URL}/api/providers")"
echo "${PROVIDERS}" > "${TMP}/providers.json"
python3 - "${TMP}/providers.json" <<'PY' && ok "every provider that has a key also has models" || bad "a provider has no models"
import json,sys
d=json.load(open(sys.argv[1]))
bad=[p["id"] for p in d["providers"] if p.get("hasKey") and not p.get("models")]
print("    without models:", bad) if bad else None
sys.exit(1 if bad else 0)
PY
PROVIDER_TEST_CODE="$(code -X POST -H 'content-type: application/json' \
  -d '{}' "${URL}/api/providers/test")"
[[ "${PROVIDER_TEST_CODE}" == "400" ]] \
  && ok "the provider test refuses a missing key/baseURL with 400" \
  || bad "the provider test answered ${PROVIDER_TEST_CODE}, not 400"

# Secrets are names in the UI and values only in the broker. A round trip also
# proves a value is not echoed by GET /api/secrets.
SECRET_NAME="EVAL_SECRET_${RANDOM}"
SET_SECRET="$(api -X PUT -H 'content-type: application/json' \
  -d '{"value":"eval-secret-value","hosts":["example.com"]}' \
  "${URL}/api/secrets/${SECRET_NAME}")"
echo "${SET_SECRET}" | grep -q '"ok":true' \
  && ok "a secret can be created" || bad "a secret could not be created"
SECRETS_LIST="$(api "${URL}/api/secrets")"
if SECRETS_LIST="${SECRETS_LIST}" SECRET_NAME="${SECRET_NAME}" python3 -c '
import json, os, sys
d = json.loads(os.environ["SECRETS_LIST"])
names = [s.get("name") for s in d.get("secrets") or []]
sys.exit(0 if os.environ["SECRET_NAME"] in names else 1)
' 2>/dev/null; then
  ok "the secret is listed by name"
else
  bad "the created secret is not listed"
fi
if echo "${SECRETS_LIST}" | grep -q 'eval-secret-value'; then
  bad "a secret value is returned by the api"
else
  ok "the secret value is never returned"
fi
SECRET_DELETE="$(code -X DELETE "${URL}/api/secrets/${SECRET_NAME}")"
[[ "${SECRET_DELETE}" == "200" ]] \
  && ok "the secret delete answers 200" \
  || bad "the secret delete answered ${SECRET_DELETE}"
if api "${URL}/api/secrets" | grep -q "${SECRET_NAME}"; then
  bad "the secret was not removed"
else
  ok "the secret can be removed"
fi

# --- 4. an instance, end to end --------------------------------------------
NAME="eval-$(date +%s | tail -c 5)"
# Keep the default free: a paid model must be an explicit choice.
# commandcode's free models answered "insufficient credits" on 2026-11-27, which
# turns every prompt check into a failure of the account rather than of the
# console. opencode-go's beam-free answered the same prompts with no balance.
EVAL_PROVIDER="${EVAL_PROVIDER:-opencode-go}"
EVAL_MODEL="${EVAL_MODEL:-beam-free}"
if [[ "${EVAL_MODEL}" != *:free && "${EVAL_MODEL}" != *-free && "${EVAL_MODEL}" != "opencode/big-pickle" \
      && "${EVAL_ALLOW_PAID:-0}" != "1" ]]; then
  echo "refusing non-free model '${EVAL_MODEL}'; set EVAL_ALLOW_PAID=1 to override" >&2
  exit 2
fi
say "An instance (${NAME})"
CREATE_BODY="{\"name\":\"${NAME}\",\"model\":\"${EVAL_MODEL}\",\"waitSeconds\":30"
[[ -n "${EVAL_PROVIDER}" ]] && CREATE_BODY+=",\"provider\":\"${EVAL_PROVIDER}\""
CREATE_BODY+="}"
CREATED="$(api -X POST -H 'content-type: application/json' \
  -d "${CREATE_BODY}" "${URL}/api/instances")"
if echo "${CREATED}" | grep -q "\"name\":\"${NAME}\""; then
  ok "created"
else
  bad "could not create: $(echo "${CREATED}" | head -c 120)"
fi
echo "${CREATED}" | grep -q "Secret/opencode-${NAME}-token" \
  && ok "create documents include the token Secret" \
  || bad "create documents omit the token Secret"
EXPECTED_IMAGE="${INSTANCE_IMAGE:-${NODE_IMAGE:-node:26.13.0-alpine}}"
if echo "${CREATED}" | grep -q "\"image\":\"${EXPECTED_IMAGE}\""; then
  ok "the instance uses the configured image (${EXPECTED_IMAGE})"
else
  bad "the instance image is not ${EXPECTED_IMAGE}: $(echo "${CREATED}" | head -c 160)"
fi
if echo "${CREATED}" | python3 -c '
import json, sys
d = json.load(sys.stdin)
w = d.get("wait") or {}
sys.exit(0 if isinstance(w.get("seconds"), int)
         and isinstance(w.get("timedOut"), bool) else 1)
' 2>/dev/null; then
  ok "create returns a wait result"
else
  bad "create did not return wait:{seconds,timedOut}: $(echo "${CREATED}" | head -c 160)"
fi

READY=0
for _ in $(seq 1 40); do
  R="$(kubectl -n "${NAMESPACE}" get pod -l "app.kubernetes.io/instance=${NAME}" \
        -o jsonpath='{.items[0].status.containerStatuses[0].ready}' 2>/dev/null)"
  [[ "${R}" == "true" ]] && { READY=1; break; }
  sleep 2
done
[[ "${READY}" -eq 1 ]] && ok "the pod is ready" || bad "the pod never became ready"

if [[ "${READY}" -eq 1 ]]; then
  NODE_RUNTIME="$(kubectl -n "${NAMESPACE}" exec "deploy/opencode-${NAME}" -c opencode -- node --version 2>/dev/null || true)"
  if [[ "${NODE_RUNTIME}" == v26.* ]]; then
    ok "the instance runs Node 26 (${NODE_RUNTIME})"
  else
    bad "the instance is not running Node 26 (${NODE_RUNTIME:-no version})"
  fi
  if kubectl -n "${NAMESPACE}" exec "deploy/opencode-${NAME}" -c opencode -- \
      node -e 'const s=require("node:net").connect(22,"127.0.0.1",()=>{s.end();process.exit(0)});s.on("error",()=>process.exit(1))' \
      >/dev/null 2>&1; then
    ok "sshd listens inside the instance"
  else
    bad "sshd is not listening inside the instance"
  fi
  CONFIG_JSON="$(kubectl -n "${NAMESPACE}" get configmap "opencode-${NAME}-config" \
    -o jsonpath='{.data.opencode\.json}' 2>/dev/null || true)"
  # A here-string, not `echo | grep -q`. grep -q exits at the first match and
  # closes the pipe; under `set -o pipefail` the writer's SIGPIPE (141) then
  # fails the whole test even though the pattern was found. A config with four
  # providers is over the ~1000-line threshold where that race is certain.
  if grep -q '"apiKey": *"broker"' <<<"${CONFIG_JSON}" \
    && grep -q '127.0.0.1:8081/proxy/' <<<"${CONFIG_JSON}"; then
    ok "provider config uses the broker proxy, not the key"
  else
    bad "provider config is not using the broker proxy"
  fi
  BROKER_LOG="$(kubectl -n "${NAMESPACE}" logs "deploy/opencode-${NAME}" -c broker --tail=5 2>/dev/null || true)"
  if echo "${BROKER_LOG}" | grep -q 'broker listening on 127.0.0.1:8081'; then
    ok "the broker listens on loopback only"
  else
    bad "the broker is not listening on loopback"
  fi

  if [[ -n "${EVAL_PROVIDER}" ]]; then
  OWN_SECRET="$(echo "${EVAL_PROVIDER}" | tr '[:lower:]-' '[:upper:]_')_API_KEY"
  BROKER_SECRETS="$(broker_json /secrets)"
  if BROKER_SECRETS="${BROKER_SECRETS}" OWN_SECRET="${OWN_SECRET}" python3 - <<'PY'
import json, os, sys
raw = os.environ["BROKER_SECRETS"]
try:
    answer = json.loads(raw)
    body = json.loads(answer.get("body") or "{}")
except Exception:
    print("    broker /secrets did not answer:", raw[:120])
    sys.exit(1)
if answer.get("status") != 200:
    print("    broker /secrets status:", answer.get("status"))
    sys.exit(1)
entries = body.get("secrets") or []
names = {s.get("name") for s in entries}
if any("value" in s for s in entries):
    print("    a secret value field is exposed")
    sys.exit(1)
own = os.environ["OWN_SECRET"]
if own not in names:
    print("    the instance's own key is not granted:", own)
    sys.exit(1)
# A new instance is granted every provider key on purpose, so a model can be
# switched without recreating it. What must still hold is that no VALUE is ever
# exposed - names only, always.
if not names:
    print("    the broker granted nothing at all")
    sys.exit(1)
PY
  then
    ok "the broker exposes names only, and grants this instance its keys"
  else
    bad "the broker grant or secret visibility is wrong"
  fi

  if OWN_SECRET="${OWN_SECRET}" BROKER_SECRETS="${BROKER_SECRETS}" python3 -c '
import json, os, sys
answer = json.loads(os.environ["BROKER_SECRETS"])
sys.exit(0 if answer.get("status") == 200 and os.environ["OWN_SECRET"] in (answer.get("body") or "") else 1)
' 2>/dev/null; then
    ok "the broker names the instance's own provider key"
  else
    bad "the broker did not name the instance's own provider key"
  fi

  BROKER_SECRET_VALUE="$(broker_json "/secrets/${OWN_SECRET}")"
  if BROKER_SECRET_VALUE="${BROKER_SECRET_VALUE}" python3 -c '
import json, os, sys
answer = json.loads(os.environ["BROKER_SECRET_VALUE"])
sys.exit(0 if answer.get("status") == 403 else 1)
' 2>/dev/null; then
    ok "the broker refuses to return a secret value"
  else
    bad "the broker answered a secret value request"
  fi

  BROKER_FETCH="$(broker_post /fetch "{\"url\":\"https://example.com/x\",\"secret\":\"${OWN_SECRET}\"}")"
  if BROKER_FETCH="${BROKER_FETCH}" python3 -c '
import json, os, sys
answer = json.loads(os.environ["BROKER_FETCH"])
sys.exit(0 if answer.get("status") == 403 else 1)
' 2>/dev/null; then
    ok "the broker refuses a destination outside the secret allowlist"
  else
    bad "the broker allowed an unlisted destination"
  fi

  BROKER_PRIVATE="$(broker_post /fetch "{\"url\":\"https://127.0.0.1/x\",\"secret\":\"${OWN_SECRET}\"}")"
  if BROKER_PRIVATE="${BROKER_PRIVATE}" python3 -c '
import json, os, sys
answer = json.loads(os.environ["BROKER_PRIVATE"])
sys.exit(0 if answer.get("status") == 403 else 1)
' 2>/dev/null; then
    ok "the broker refuses a private destination"
  else
    bad "the broker did not refuse a private destination"
  fi
  else
    skip "broker secret checks (no provider was selected)"
  fi

  LEFT="$(kubectl -n "${NAMESPACE}" exec deploy/"${CONSOLE_NAME}" -- \
    sh -c 'ls -d /tmp/opencode-ssh-* /tmp/ssh-*-key* 2>/dev/null | wc -l' 2>/dev/null | tr -d '[:space:]')"
  [[ "${LEFT:-0}" == "0" ]] \
    && ok "no ssh key material left in /tmp" \
    || bad "ssh key material left in /tmp (${LEFT})"

  FILES="$(api "${URL}/api/instances/${NAME}/workspace")"
  echo "${FILES}" | grep -q AGENTS.md && ok "the file api answers" || bad "the file api is empty or broken"
  FILE_STATUS="$(curl -s -m 30 -o "${TMP}/agents.md" -w '%{http_code}' "${AUTH[@]}" \
    "${URL}/i/${NAME}/workspace/AGENTS.md")"
  if [[ "${FILE_STATUS}" == "200" ]] && [[ -s "${TMP}/agents.md" ]]; then
    ok "the workspace file proxy streams a file"
  else
    bad "the workspace file proxy failed (${FILE_STATUS})"
  fi
  # A proxied file sits on the console's origin, and the console runs this
  # instance's code, so it must be served with the deny-everything policy - not
  # the page policy the browser would then apply to the file.
  FILE_CSP="$(curl -s -m 30 -D - -o /dev/null "${AUTH[@]}" \
    "${URL}/i/${NAME}/workspace/AGENTS.md" 2>/dev/null | tr -d '\r' | grep -i '^content-security-policy:' | head -1)"
  if grep -q "default-src 'none'" <<<"${FILE_CSP}" && grep -q "sandbox" <<<"${FILE_CSP}"; then
    ok "a proxied file is served with a deny-everything policy"
  else
    bad "a proxied file inherits the page policy: ${FILE_CSP}"
  fi

  # --- upgrades and health --------------------------------------------------
  # The instance carries a diagnosis, not just numbers.
  if api "${URL}/api/state" | python3 -c '
import json, sys
d = json.load(sys.stdin)
row = next((i for i in d.get("instances") or [] if i.get("name") == sys.argv[1]), None)
h = (row or {}).get("health") or {}
sys.exit(0 if h.get("state") and h.get("reason") else 1)
' "${NAME}" 2>/dev/null; then
    ok "every instance carries a health state and a reason"
  else
    bad "an instance has no health diagnosis"
  fi
  # The versions endpoint offers only seedable targets.
  VERSIONS="$(api "${URL}/api/versions")"
  if echo "${VERSIONS}" | python3 -c '
import json, sys
d = json.load(sys.stdin)
v = d.get("versions") or []
newest = d.get("newest")
# Newest must be the last of the sorted list, and every entry a version.
import re
assert v, "no versions"
assert newest == v[-1], "newest is not the last version"
assert all(re.fullmatch(r"\d+\.\d+\.\d+.*", x) for x in v), "a version is malformed"
' 2>/dev/null; then
    ok "the versions endpoint lists seeded versions, newest last"
  else
    bad "the versions endpoint is malformed: $(echo "${VERSIONS}" | head -c 120)"
  fi
  # A bad version must be refused before anything is patched.
  BADV="$(code -X POST -H 'content-type: application/json' -d '{"version":"../../etc"}' \
    "${URL}/api/instances/${NAME}/upgrade")"
  [[ "${BADV}" == "409" ]] \
    && ok "an upgrade to a path is refused" \
    || bad "an upgrade to a path answered ${BADV}, not 409"
  # The version it is ACTUALLY on, read from the instance - not a hardcoded
  # one. A hardcoded version made this check perform a real downgrade, which
  # changed the instance under the rest of the suite. A check may not mutate
  # what it is checking.
  RUNNING_V="$(api "${URL}/api/state" | python3 -c '
import json, sys
d = json.load(sys.stdin)
row = next((i for i in d.get("instances") or [] if i.get("name") == sys.argv[1]), None)
print((row or {}).get("opencodeVersion") or "")
' "${NAME}" 2>/dev/null)"
  if [[ -n "${RUNNING_V}" ]]; then
    SAMEV="$(code -X POST -H 'content-type: application/json' -d "{\"version\":\"${RUNNING_V}\"}" \
      "${URL}/api/instances/${NAME}/upgrade")"
    [[ "${SAMEV}" == "409" ]] \
      && ok "upgrading to the version it already runs is refused" \
      || bad "upgrading to the running version answered ${SAMEV}, not 409"
  else
    envskip "the running version is unknown"
  fi
  # And the instance is still up after both attempts.
  if api "${URL}/api/state" | python3 -c '
import json, sys
d = json.load(sys.stdin)
row = next((i for i in d.get("instances") or [] if i.get("name") == sys.argv[1]), None)
sys.exit(0 if (row or {}).get("ready") else 1)
' "${NAME}" 2>/dev/null; then
    ok "the instance is still ready after a refused upgrade"
  else
    bad "a refused upgrade left the instance down"
  fi

  # --- permissions ---------------------------------------------------------
  # The three doors share one capability table. This proves the boundary on the
  # public API, which is what an agent uses: a token minted `agent` must be able
  # to read and prompt, and must not be able to destroy or read a key.
  AGENT_NAME="eval-agent-${RANDOM}"
  AGENT_TOKEN="$(api -X POST -H 'content-type: application/json' \
    -d "{\"name\":\"${AGENT_NAME}\",\"role\":\"agent\"}" "${URL}/api/tokens" \
    | python3 -c 'import json,sys; print(json.load(sys.stdin).get("token",""))' 2>/dev/null)"
  if [[ -n "${AGENT_TOKEN}" ]]; then
    ok "a token can be minted from the console session, as an agent"
  else
    bad "the console could not mint a token"
  fi

  AGENT_READ="$(curl -s -o /dev/null -w '%{http_code}' -H "authorization: Bearer ${AGENT_TOKEN}" \
    "${URL}/api/v1/instances")"
  [[ "${AGENT_READ}" == "200" ]] \
    && ok "an agent token can read" || bad "an agent token cannot read (${AGENT_READ})"

  # The two that matter: destroying an instance, and reaching a provider key.
  AGENT_DESTROY="$(curl -s -o /dev/null -w '%{http_code}' -H "authorization: Bearer ${AGENT_TOKEN}" \
    -X DELETE "${URL}/api/v1/instances/${NAME}")"
  [[ "${AGENT_DESTROY}" == "403" ]] \
    && ok "an agent token cannot destroy an instance" \
    || bad "an agent token destroyed an instance (${AGENT_DESTROY})"

  AGENT_SECRET="$(curl -s -o /dev/null -w '%{http_code}' -H "authorization: Bearer ${AGENT_TOKEN}" \
    "${URL}/api/secrets")"
  [[ "${AGENT_SECRET}" == "403" || "${AGENT_SECRET}" == "401" ]] \
    && ok "an agent token cannot read the secret store" \
    || bad "an agent token reached the secrets (${AGENT_SECRET})"

  # A token cannot mint a token, whatever its role.
  AGENT_MINT="$(curl -s -o /dev/null -w '%{http_code}' -H "authorization: Bearer ${AGENT_TOKEN}" \
    -X POST -H 'content-type: application/json' -d '{"name":"eval-nested"}' "${URL}/api/v1/tokens")"
  [[ "${AGENT_MINT}" == "403" || "${AGENT_MINT}" == "401" ]] \
    && ok "a token cannot mint another token" \
    || bad "a token minted another token (${AGENT_MINT})"

  api -X DELETE "${URL}/api/tokens/${AGENT_NAME}" >/dev/null 2>&1 || true

  # --- the network boundary ------------------------------------------------
  # An instance may reach the console (expose calls it) and the internet, but
  # not its siblings and not a private address. This is a live check of the
  # NetworkPolicy, which a manifest test can only read.
  net_probe() {
    kubectl -n "${NAMESPACE}" exec "deploy/opencode-${NAME}" -c opencode -- \
      node -e "fetch(process.argv[1],{signal:AbortSignal.timeout(5000)}).then(r=>console.log('REACHED '+r.status)).catch(e=>console.log('BLOCKED '+(e.cause&&e.cause.code||e.name)))" "$1" 2>/dev/null | tail -1
  }
  CONSOLE_NET="$(net_probe "http://${CONSOLE_NAME}.${NAMESPACE}.svc.cluster.local/healthz")"
  echo "${CONSOLE_NET}" | grep -q "REACHED 200" \
    && ok "an instance can reach the console (publishing depends on it)" \
    || bad "an instance cannot reach the console: ${CONSOLE_NET}"
  NET_EXT="$(net_probe "https://registry.npmjs.org/@opencode/cli/latest")"
  echo "${NET_EXT}" | grep -q "REACHED 200" \
    && ok "an instance reaches the internet" \
    || bad "an instance has no internet: ${NET_EXT}"

  # A sibling is any other instance in this namespace. Pick one that is not us.
  SIBLING_IP="$(kubectl -n "${NAMESPACE}" get pods -l app.kubernetes.io/name=opencode \
    -o jsonpath='{range .items[*]}{.metadata.labels.app\.kubernetes\.io/instance}{" "}{.status.podIP}{"\n"}{end}' \
    2>/dev/null | awk -v me="${NAME}" '$1!=me && $2!="" {print $2; exit}')"
  if [[ -n "${SIBLING_IP}" ]]; then
    SIBLING_NET="$(net_probe "http://${SIBLING_IP}:4096/")"
    echo "${SIBLING_NET}" | grep -q "BLOCKED" \
      && ok "an instance cannot reach a sibling instance" \
      || bad "instances can reach each other: ${SIBLING_NET}"
  else
    envskip "sibling isolation (only one instance exists)"
  fi

  # A short-lived certificate, and it must actually expire soon.
  api -X POST "${URL}/api/instances/${NAME}/ssh-cert" > "${TMP}/cert.json"
  if python3 - "${TMP}/cert.json" <<'PY'
import datetime, json, sys
d = json.load(open(sys.argv[1]))
if d.get("error"):
    print("    " + d["error"]); sys.exit(1)
if not d.get("certificate", "").startswith("ssh-ed25519-cert-v01@openssh.com"):
    print("    not a certificate"); sys.exit(1)
if not d.get("privateKey", "").startswith("-----BEGIN PRIVATE KEY-----"):
    print("    no ephemeral key"); sys.exit(1)
exp = datetime.datetime.fromisoformat(d["expires"].replace("Z", "+00:00"))
left = (exp - datetime.datetime.now(datetime.timezone.utc)).total_seconds()
sys.exit(0 if 0 < left <= 660 else 1)
PY
  then
    ok "an ssh certificate is issued, valid for ten minutes"
  else
    bad "no usable ssh certificate"
  fi

  if api "${URL}/api/audit" | grep -q "credential.ssh-cert"; then
    ok "issuing a certificate is in the audit log"
  else
    bad "the audit log does not record it"
  fi

  # The shell must be told its size: a full-screen TUI draws from the pty's
  # rows and cols, and without them it draws for 80x24 forever. Open one at a
  # known size, ask the shell itself, resize, and ask again.
  TERM="$(api -X POST -H 'content-type: application/json' -d '{"cols":100,"rows":30}' \
    "${URL}/api/instances/${NAME}/terminal")"
  SID="$(echo "${TERM}" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("session",""))' 2>/dev/null)"
  [[ -n "${SID}" ]] && ok "a terminal opens" || bad "a terminal did not open: $(echo "${TERM}" | head -c 100)"
  if [[ -n "${SID}" ]]; then
    # Read the stream in the background, then ask the shell for its size. The
    # payload is built with python so the newline is a newline, not a literal
    # backslash-n, and the stream uses the same credentials as every call.
    (curl -s -m 30 "${AUTH[@]}" -N \
      "${URL}/api/instances/${NAME}/terminal?session=${SID}" > "${TMP}/pty.sse" 2>/dev/null || true) &
    SSEMARK=$!
    sleep 1
    ask_size() {
      api -X POST -H 'content-type: application/json' \
        -d "$(python3 -c 'import json,sys; print(json.dumps({"session": sys.argv[1], "data": "stty size\n"}))' "${SID}")" \
        "${URL}/api/instances/${NAME}/terminal/input" >/dev/null
    }
    ask_size
    sleep 3
    if grep -q '30 100' "${TMP}/pty.sse"; then
      ok "the shell is told the pty size (30 100)"
    else
      bad "the shell is not told its size: $(sed -e 's/\\u001b//g' "${TMP}/pty.sse" | head -c 200)"
    fi
    # A resize has to reach the pty, or the TUI keeps drawing for the old width.
    api -X POST -H 'content-type: application/json' \
      -d "{\"session\":\"${SID}\",\"cols\":140,\"rows\":45}" \
      "${URL}/api/instances/${NAME}/terminal/resize" >/dev/null
    sleep 1
    ask_size
    sleep 3
    if grep -q '45 140' "${TMP}/pty.sse"; then
      ok "a resize reaches the pty (45 140)"
    else
      bad "a resize never reaches the pty"
    fi
    kill "${SSEMARK}" 2>/dev/null || true
    api -X DELETE -H 'content-type: application/json' \
      -d "{\"session\":\"${SID}\"}" "${URL}/api/instances/${NAME}/terminal" >/dev/null
  fi

  # Leave this one open: destroying the instance must close it.
  TERM2="$(api -X POST "${URL}/api/instances/${NAME}/terminal")"
  SID2="$(echo "${TERM2}" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("session",""))' 2>/dev/null)"

  # --- the audit trail -------------------------------------------------------
  # Every action that changes something has to leave a record, and the trail
  # has to be in the cluster, not only in the console's memory: a rollout
  # must not erase it.
  AUDIT="$(api "${URL}/api/audit")"
  if echo "${AUDIT}" | grep -q '"records"'; then
    ok "the audit trail is served as records"
  else
    bad "the audit trail is not served as records"
  fi
  # Opening the shell above, and issuing the certificate above, must both be
  # there. This proves a route writes a record, not just that the route works.
  echo "${AUDIT}" | grep -q '"action":"instance.shell"' \
    && ok "opening a shell is in the trail" \
    || bad "opening a shell is not in the trail"
  echo "${AUDIT}" | grep -q '"via":"api"' \
    && ok "the trail records which door the caller used" \
    || bad "the trail does not record the door"

  # The panel pages and searches the trail it was given, so the api has to
  # serve the whole trail, and every record has to carry the fields the search
  # reads. A record missing its actor would silently never match.
  echo "${AUDIT}" > "${TMP}/audit.json"
  if python3 - "${TMP}/audit.json" <<'PY'
import json, sys
d = json.load(open(sys.argv[1]))
records = d.get("records") or []
if not records:
    print("no records served")
    sys.exit(1)
incomplete = [r for r in records if not (r.get("at") and r.get("actor") and r.get("action"))]
if incomplete:
    print("%d record(s) lack at/actor/action" % len(incomplete))
    sys.exit(1)
print("%d records, cap %s" % (len(records), d.get("limit")))
PY
  then
    ok "every record is searchable: time, who and what are all present"
  else
    bad "a record is missing the fields the panel searches on"
  fi

  if kubectl -n "${NAMESPACE}" get secret opencode-audit >/dev/null 2>&1; then
    ok "the trail is kept in the cluster"
  else
    bad "the trail is not persisted: a rollout would erase it"
  fi
  # What is persisted has to be the same trail the api serves, not a stale copy.
  if kubectl -n "${NAMESPACE}" get secret opencode-audit -o jsonpath='{.data.events\.json}' \
      | base64 -d 2>/dev/null | grep -q '"action"'; then
    ok "the persisted trail carries the records"
  else
    bad "the persisted trail is empty despite events"
  fi

  LOGS="$(api "${URL}/api/instances/${NAME}/logs")"
  echo "${LOGS}" | grep -qi "listening" && ok "logs stream" || bad "logs are empty"
  echo "${LOGS}" | grep -q '"note"' \
    && ok "logs say they are stdout" \
    || bad "logs do not explain what they are"

  # The tail is clamped, like v1 clamps it. A caller cannot ask for the whole
  # log, and a call with no tail still answers.
  TAILED="$(api "${URL}/api/instances/${NAME}/logs?tail=5")"
  echo "${TAILED}" | grep -q '"logs"' \
    && ok "logs accept a tail" || bad "logs reject a tail"
  [[ "$(api -o /dev/null -w '%{http_code}' "${URL}/api/instances/${NAME}/logs?tail=999999")" == "200" ]] \
    && ok "a huge tail is clamped, not refused" || bad "a huge tail is refused"

  # A terminal the page never closes must not hold a shell forever. Open one,
  # do not delete it, and prove the reaper takes it within the window.
  ORPHAN="$(api -X POST "${URL}/api/instances/${NAME}/terminal")"
  OSID="$(echo "${ORPHAN}" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("session",""))' 2>/dev/null)"
  if [[ -n "${OSID}" ]]; then
    # Probing the session *is* attaching a listener, and that resets the idle
    # timer: a poll loop keeps the shell alive and would hide the bug. So wait
    # past the idle window and probe exactly once. A live session is a stream
    # and holds the connection; a reaped one answers 404 at once. The console
    # reaps after 60s and sweeps every 15s, so 90s is safely past it.
    sleep 90
    CODE="$(curl -s -o /dev/null -m 5 -w '%{http_code}' "${AUTH[@]}" \
      "${URL}/api/instances/${NAME}/terminal?session=${OSID}" 2>/dev/null || true)"
    if [[ "${CODE}" == "404" ]]; then
      ok "an abandoned terminal is reaped, and its shell with it"
    else
      bad "an abandoned terminal is never reaped (http ${CODE})"
    fi
  else
    bad "could not open an orphan terminal to test the reaper"
  fi

  # The public API, end to end: a token, a prompt in build mode, and the
  # answer. This is the path an MCP server or a script would use.
  TOKEN_NAME="eval-${RANDOM}"
  TOKEN="$(api -D "${TMP}/token.h" -X POST -H 'content-type: application/json' \
    -d "{\"name\":\"${TOKEN_NAME}\",\"scopes\":[\"read\",\"write\"]}" \
    "${URL}/api/v1/tokens" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("token",""))' 2>/dev/null)"
  if [[ -n "${TOKEN}" ]]; then
    ok "a v1 token can be minted with the console password"
    if grep -qi "^location: /api/v1/tokens/${TOKEN_NAME}" "${TMP}/token.h"; then
      ok "a minted token carries its Location"
    else
      bad "a minted token has no Location"
    fi
    if api "${URL}/api/v1/tokens/${TOKEN_NAME}" | grep -q "\"name\":\"${TOKEN_NAME}\""; then
      ok "a token can be read without its value"
    else
      bad "GET /tokens/{name} did not answer"
    fi
    APIC=(-H "authorization: Bearer ${TOKEN}" -m 240)
    [[ "$(curl -s -o /dev/null -w '%{http_code}' "${APIC[@]}" "${URL}/api/v1/instances")" == "200" ]] \
      && ok "v1 lists the instances" || bad "v1 does not list them"

    # A live instance can change between the two requests (readiness, phase,
    # lastSession), and a 200 is then the correct answer. Retry with the new
    # validator so the gate tests the conditional request, not a quiet cluster.
    ETAG_OK=0
    for _ in 1 2 3; do
      curl -s "${APIC[@]}" -D "${TMP}/instances.h" -o "${TMP}/instances.json" \
        "${URL}/api/v1/instances"
      LIST_ETAG="$(grep -i '^etag:' "${TMP}/instances.h" | tr -d '\r' | awk '{print $2}')"
      [[ -n "${LIST_ETAG}" ]] || break
      ETAG_CODE="$(curl -s -o /dev/null -w '%{http_code}' "${APIC[@]}" \
        -H "If-None-Match: ${LIST_ETAG}" "${URL}/api/v1/instances")"
      if [[ "${ETAG_CODE}" == "304" ]]; then
        ETAG_OK=1
        break
      fi
      sleep 1
    done
    if [[ "${ETAG_OK}" == "1" ]]; then
      ok "the v1 list carries a working ETag"
    elif [[ -z "${LIST_ETAG}" ]]; then
      bad "the v1 list carries no ETag"
    else
      bad "If-None-Match answered ${ETAG_CODE}, not 304"
    fi

    PUT_CODE="$(curl -s -o /dev/null -w '%{http_code}' "${APIC[@]}" -X PUT \
      "${URL}/api/v1/instances")"
    [[ "${PUT_CODE}" == "405" ]] \
      && ok "a wrong method is 405" \
      || bad "a wrong method answered ${PUT_CODE}, not 405"
    OPT_CODE="$(curl -s "${APIC[@]}" -D "${TMP}/options.h" -o /dev/null -w '%{http_code}' \
      -X OPTIONS "${URL}/api/v1/instances")"
    if [[ "${OPT_CODE}" == "204" ]] && grep -qi '^allow:.*GET' "${TMP}/options.h"; then
      ok "OPTIONS advertises the methods"
    else
      bad "OPTIONS did not answer with Allow (${OPT_CODE})"
    fi
    [[ "$(curl -s -I -o /dev/null -w '%{http_code}' "${APIC[@]}" \
      "${URL}/api/v1/instances")" == "200" ]] \
      && ok "HEAD answers like GET without a body" \
      || bad "HEAD did not answer 200"

    MODELS="$(curl -s "${APIC[@]}" "${URL}/api/v1/models?query=deepseek&limit=5")"
    if echo "${MODELS}" | python3 -c '
import json, sys
d = json.load(sys.stdin)
p = d.get("providers") or []
sys.exit(0 if d.get("agents") == ["build", "plan"] and p and any(x.get("models") for x in p) else 1)
' 2>/dev/null; then
      ok "models discovery lists provider/model pairs and agents"
    else
      bad "models discovery failed: $(echo "${MODELS}" | head -c 160)"
    fi

    MISSING="$(curl -s -o /dev/null -w '%{http_code}' "${APIC[@]}" -X POST \
      -H 'content-type: application/json' -d '{"name":"eval-nomodel"}' \
      "${URL}/api/v1/instances")"
    [[ "${MISSING}" == "400" ]] \
      && ok "create refuses an unspecified provider/model" \
      || bad "create accepted no provider/model (${MISSING})"

    MISS_STATUS="$(curl -s -o "${TMP}/missing.json" -w '%{http_code}' \
      "${APIC[@]}" "${URL}/api/v1/instances/no-such-eval")"
    if [[ "${MISS_STATUS}" == "404" ]] && python3 -c '
import json, sys
e = json.load(open(sys.argv[1])).get("error") or {}
sys.exit(0 if e.get("code") == "not_found" and e.get("message") and e.get("hint") else 1)
' "${TMP}/missing.json" 2>/dev/null; then
      ok "a missing instance is a structured 404"
    else
      bad "a missing instance did not return {code,message,hint} (${MISS_STATUS})"
    fi

    V1NAME="eval-v1-${RANDOM}"
    V1STATUS="$(curl -s "${APIC[@]}" -D "${TMP}/v1create.h" -o "${TMP}/v1create.json" \
      -w '%{http_code}' -X POST -H 'content-type: application/json' \
      -d "{\"name\":\"${V1NAME}\",\"provider\":\"${EVAL_PROVIDER}\",\"model\":\"${EVAL_MODEL}\",\"memory\":\"3Gi\",\"persistent\":true,\"waitSeconds\":1}" \
      "${URL}/api/v1/instances")"
    V1CREATED="$(cat "${TMP}/v1create.json")"
    if [[ "${V1STATUS}" == "201" ]] && grep -qi "^location: /api/v1/instances/${V1NAME}" "${TMP}/v1create.h"; then
      ok "v1 create is 201 with a Location"
    else
      bad "v1 create lacks 201/Location (${V1STATUS})"
    fi
    if echo "${V1CREATED}" | python3 -c '
import json, sys
d = json.load(sys.stdin)
w = d.get("wait") or {}
sys.exit(0 if d.get("name") and isinstance(w.get("seconds"), int) and isinstance(w.get("timedOut"), bool) else 1)
' 2>/dev/null; then
      ok "v1 create accepts waitSeconds and reports the pair"
    else
      bad "v1 create wait failed: $(echo "${V1CREATED}" | head -c 160)"
    fi
    V1DEP="$(kubectl -n "${NAMESPACE}" get deployment "opencode-${V1NAME}" -o json 2>/dev/null || true)"
    if V1DEP="${V1DEP}" python3 -c '
import json, os, sys
d = json.loads(os.environ["V1DEP"])
spec = d["spec"]["template"]["spec"]
agent = next(c for c in spec["containers"] if c.get("name") == "opencode")
mem = agent.get("resources", {}).get("limits", {}).get("memory")
volumes = {v.get("name"): v for v in spec.get("volumes") or []}
claims = [v for v in volumes.values() if v.get("persistentVolumeClaim")]
sys.exit(0 if mem == "3Gi" and {"data", "workspace"} <= set(volumes) and len(claims) >= 2 else 1)
' 2>/dev/null; then
      ok "v1 create honours memory and persistent volumes"
    else
      bad "v1 create did not apply memory or persistent volumes"
    fi
    for suffix in data workspace; do
      if kubectl -n "${NAMESPACE}" get pvc "opencode-${V1NAME}-${suffix}" >/dev/null 2>&1; then
        ok "the ${suffix} volume claim exists"
      else
        bad "the ${suffix} volume claim is missing"
      fi
    done

    # --- what an instance may do with the console ------------------------------
    # The two switches, both on by default. Memory is not a claim about the
    # config: it is proven by using the credential the sandbox was given, which
    # is the only way to know the token the console minted actually works.
    SW="$(kubectl -n "${NAMESPACE}" get deployment "opencode-${V1NAME}" \
      -o jsonpath='{.metadata.annotations.opencode\.dev/memory}{" "}{.metadata.annotations.opencode\.dev/archive}' 2>/dev/null)"
    [[ "${SW}" == "true true" ]] \
      && ok "a new instance records both switches, on" \
      || bad "the instance's switches are '${SW}', expected 'true true'"

    V1CFG="$(kubectl -n "${NAMESPACE}" get configmap "opencode-${V1NAME}-config" \
      -o jsonpath='{.data.opencode\.json}' 2>/dev/null)"
    if echo "${V1CFG}" | python3 -c '
import json, sys
d = json.load(sys.stdin)
server = (d.get("mcp") or {}).get("console") or {}
sys.exit(0 if server.get("command", [])[-1].endswith("console-memory-mcp.mjs")
         and server.get("environment", {}).get("OC_CONSOLE")
         and server.get("environment", {}).get("OC_TOKEN") else 1)
' 2>/dev/null; then
      ok "an instance created with memory carries the mcp block"
    else
      bad "the instance's config has no usable mcp block"
    fi

    SBX_TOKEN="$(echo "${V1CFG}" | python3 -c '
import json, sys
d = json.load(sys.stdin)
print(((d.get("mcp") or {}).get("console") or {}).get("environment", {}).get("OC_TOKEN") or "")
' 2>/dev/null)"
    if [[ -n "${SBX_TOKEN}" ]]; then
      MEMID="eval-sbx-${RANDOM}"
      SBX_PUT="$(curl -s -o /dev/null -w '%{http_code}' -H "authorization: Bearer ${SBX_TOKEN}" \
        -X PUT -H 'content-type: application/json' \
        -d '{"text":"written by a sandbox through its own token","tags":["eval"]}' \
        "${URL}/api/v1/rag/documents/${MEMID}")"
      [[ "${SBX_PUT}" == "200" ]] \
        && ok "an instance created with memory can use the store" \
        || bad "the sandbox token could not write memory (${SBX_PUT})"
      # And it must reach nothing else: the isolation boundary, from the
      # credential's own side rather than the role table's.
      SBX_INST="$(curl -s -o /dev/null -w '%{http_code}' -H "authorization: Bearer ${SBX_TOKEN}" \
        "${URL}/api/v1/instances")"
      [[ "${SBX_INST}" == "403" ]] \
        && ok "a sandbox token cannot list its siblings" \
        || bad "a sandbox token reached the instance list (${SBX_INST})"
      # v1 is bearer-only. This cleanup used Basic auth, so it answered 401 on
      # every run and `|| true` hid it: eval-sbx-* documents accumulated in the
      # real store and showed up in every agent's searches. Assert the delete,
      # do not assume it.
      SBX_DEL="$(curl -s -o /dev/null -w '%{http_code}' "${APIC[@]}" -X DELETE \
        "${URL}/api/v1/rag/documents/${MEMID}")"
      [[ "${SBX_DEL}" == "200" ]] \
        && ok "the eval cleans up the document it wrote" \
        || bad "the eval left its memory document behind (${SBX_DEL})"
    fi

    # --- backups. Export is read-only and safe to run here; an import is not,
    # because it writes the real store. The refusal path is safe: a body that
    # is not SQLite must be a 400 before anything is copied.
    RAG_SNAP="${TMP}/rag-backup.db.gz"
    RAG_HEAD="$(curl -s -D - -o "${RAG_SNAP}" "${AUTH[@]}" "${URL}/api/rag/export" | tr -d '\r')"
    if grep -qi '^content-type: application/gzip' <<<"${RAG_HEAD}" \
       && [[ "$(od -An -tx1 -N2 "${RAG_SNAP}" | tr -d ' \n')" == "1f8b" ]] \
       && [[ "$(gzip -dc "${RAG_SNAP}" 2>/dev/null | head -c 15 || true)" == "SQLite format 3" ]]; then
      ok "the memory backup downloads as a gzip SQLite file"
    else
      bad "the memory backup is not a gzip SQLite download"
    fi
    HIST_SNAP="${TMP}/sessions-backup.db.gz"
    HIST_HEAD="$(curl -s -D - -o "${HIST_SNAP}" "${AUTH[@]}" "${URL}/api/history/export" | tr -d '\r')"
    if grep -qi '^content-type: application/gzip' <<<"${HIST_HEAD}" \
       && [[ "$(gzip -dc "${HIST_SNAP}" 2>/dev/null | head -c 15 || true)" == "SQLite format 3" ]]; then
      ok "the history backup downloads as a gzip SQLite file"
    else
      bad "the history backup is not a gzip SQLite download"
    fi
    BAD_IMPORT="$(curl -s -o /dev/null -w '%{http_code}' "${AUTH[@]}" -X POST \
      -H 'content-type: application/octet-stream' --data-binary 'not sqlite' \
      "${URL}/api/rag/import")"
    [[ "${BAD_IMPORT}" == "400" ]] \
      && ok "an import that is not SQLite is refused" \
      || bad "a corrupt import answered ${BAD_IMPORT}, not 400"

    # The archive switch, off: this instance's sessions must never be copied.
    OFFNAME="eval-noarch-${RANDOM}"
    curl -s -o /dev/null "${APIC[@]}" -X POST -H 'content-type: application/json' \
      -d "{\"name\":\"${OFFNAME}\",\"provider\":\"${EVAL_PROVIDER}\",\"model\":\"${EVAL_MODEL}\",\"archive\":false,\"memoryTools\":false}" \
      "${URL}/api/v1/instances"
    curl -s -o /dev/null "${APIC[@]}" -X POST -H 'content-type: application/json' -d "{}" \
      "${URL}/api/v1/history/sync"
    OFFROW="$(curl -s "${APIC[@]}" "${URL}/api/v1/history/instances/${OFFNAME}/sessions")"
    OFFCOUNT="$(echo "${OFFROW}" | python3 -c 'import json,sys; print(len(json.load(sys.stdin).get("sessions") or []))' 2>/dev/null)"
    OFFANNO="$(kubectl -n "${NAMESPACE}" get deployment "opencode-${OFFNAME}" \
      -o jsonpath='{.metadata.annotations.opencode\.dev/archive}' 2>/dev/null)"
    if [[ "${OFFANNO}" == "false" && "${OFFCOUNT}" == "0" ]]; then
      ok "an instance created with the archive off is not synced"
    else
      bad "an unarchived instance was synced (annotation '${OFFANNO}', ${OFFCOUNT:-?} sessions)"
    fi
    # And it carries no mcp block at all, so no credential was minted for it.
    OFFCONF="$(kubectl -n "${NAMESPACE}" get configmap "opencode-${OFFNAME}-config" \
      -o jsonpath='{.data.opencode\.json}' 2>/dev/null)"
    if echo "${OFFCONF}" | python3 -c '
import json, sys
sys.exit(0 if "mcp" not in json.load(sys.stdin) else 1)
' 2>/dev/null; then
      ok "an instance created without memory carries no mcp block"
    else
      bad "an instance created without memory still carries an mcp block"
    fi
    V1DELETED="$(curl -s "${APIC[@]}" -X DELETE "${URL}/api/v1/instances/${V1NAME}")"
    echo "${V1DELETED}" | grep -q '"deleted"' \
      && ok "v1 destroy answers with the resource list" \
      || bad "v1 destroy failed: $(echo "${V1DELETED}" | head -c 160)"
    # The credential went with the sandbox. A token that outlives the thing it
    # was minted for is a credential nobody will ever notice.
    if [[ -n "${SBX_TOKEN:-}" ]]; then
      SBX_AFTER="$(curl -s -o /dev/null -w '%{http_code}' -H "authorization: Bearer ${SBX_TOKEN}" \
        "${URL}/api/v1/rag/status")"
      SBX_LISTED="$(api "${URL}/api/tokens" | grep -c "sandbox-${V1NAME}" || true)"
      if [[ "${SBX_AFTER}" == "401" && "${SBX_LISTED}" == "0" ]]; then
        ok "destroying an instance revokes its sandbox token"
      else
        bad "the sandbox token survived destroy (status ${SBX_AFTER}, ${SBX_LISTED} listed)"
      fi
    fi
    # The destroy path is the one place the switch could be inverted with
    # nothing to show for it: the pre-destroy sync runs when it is too late to
    # undo. An unarchived instance must come out of destroy still unarchived.
    curl -s -o /dev/null "${APIC[@]}" -X DELETE "${URL}/api/v1/instances/${OFFNAME}"
    sleep 1
    OFF_AFTER="$(curl -s "${APIC[@]}" "${URL}/api/v1/history/instances/${OFFNAME}/sessions" \
      | python3 -c 'import json,sys; print(len(json.load(sys.stdin).get("sessions") or []))' 2>/dev/null)"
    if [[ "${OFF_AFTER}" == "0" ]]; then
      ok "destroy does not archive an instance the operator opted out"
    else
      bad "destroy archived an unarchived instance (${OFF_AFTER:-?} sessions)"
    fi

    TTL_NAME="eval-ttl-${RANDOM}"
    TTL_TOKEN="$(api -X POST -H 'content-type: application/json' \
      -d "{\"name\":\"${TTL_NAME}\",\"scopes\":[\"read\"],\"ttlSeconds\":1}" \
      "${URL}/api/v1/tokens" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("token",""))' 2>/dev/null)"
    sleep 2
    if [[ -n "${TTL_TOKEN}" && "$(curl -s -o /dev/null -w '%{http_code}' \
      -H "authorization: Bearer ${TTL_TOKEN}" "${URL}/api/v1/instances")" == "401" ]]; then
      ok "an expired token is refused"
    else
      bad "an expired token still works"
    fi
    # An expired token is pruned when it is read, so its record is already
    # gone. The useful assertion is that nothing is left to list.
    TTL_AFTER="$(code "${URL}/api/v1/tokens/${TTL_NAME}")"
    [[ "${TTL_AFTER}" == "404" ]] \
      && ok "an expired token is pruned from the store" \
      || bad "an expired token is still listed (${TTL_AFTER})"

    # A get that waits for readiness, and memory as a number even before the
    # first metrics sample (0 is the initial value, never null).
    WAITED="$(curl -s "${APIC[@]}" "${URL}/api/v1/instances/${NAME}?wait=10")"
    if echo "${WAITED}" | python3 -c '
import json, sys
d = json.load(sys.stdin)
w = d.get("wait") or {}
sys.exit(0 if w.get("timedOut") is False and isinstance(d.get("memoryUsed"), int) else 1)
' 2>/dev/null; then
      ok "get_instance waits for readiness and reports memory"
    else
      bad "get_instance wait failed: $(echo "${WAITED}" | head -c 160)"
    fi

    if CREATED_JSON="${CREATED}" WAITED_JSON="${WAITED}" python3 - <<'PY'
import json, os, sys
c = json.loads(os.environ["CREATED_JSON"])
w = json.loads(os.environ["WAITED_JSON"])
sys.exit(0 if c.get("version") and c.get("version") == w.get("version") and w.get("image") else 1)
PY
    then
      ok "version means OpenCode in both create and get"
    else
      bad "version differs: create=$(echo "${CREATED}" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(repr(d.get("version")), repr(d.get("image")))' 2>/dev/null) get=$(echo "${WAITED}" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(repr(d.get("version")), repr(d.get("image")))' 2>/dev/null)"
    fi

    SEARCH="$(curl -s "${APIC[@]}" "${URL}/api/v1/instances?query=${NAME}")"
    if NAME="${NAME}" SEARCH="${SEARCH}" python3 -c '
import json, os, sys
d = json.loads(os.environ["SEARCH"])
fields = {"created", "model", "provider", "modelID", "lastSession", "tunnel", "published"}
sys.exit(0 if len(d) == 1 and d[0].get("name") == os.environ["NAME"] and fields <= set(d[0]) else 1)
' 2>/dev/null; then
      ok "list query returns the rich summary"
    else
      bad "list query is missing fields: $(echo "${SEARCH}" | head -c 160)"
    fi

    # A free model is occasionally refused upstream. Retry a transient error a
    # few times; a real regression still fails, because it fails every time.
    RESULT=""
    for attempt in 1 2 3; do
      RESULT="$(curl -s "${APIC[@]}" -X POST -H 'content-type: application/json' \
        -d "{\"text\":\"Reply with exactly: v1 works\",\"provider\":\"${EVAL_PROVIDER}\",\"model\":\"${EVAL_MODEL}\",\"agent\":\"build\",\"wait\":true,\"timeoutSeconds\":180}" \
        "${URL}/api/v1/instances/${NAME}/prompt")"
      echo "${RESULT}" | grep -q '"status": *"completed"' && break
      [[ "${attempt}" -lt 3 ]] && sleep 3
    done
    PSESSION="$(echo "${RESULT}" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("session",""))' 2>/dev/null)"
    if echo "${RESULT}" | grep -q '"output": *"v1 works"'; then
      ok "v1 runs a prompt in build mode and returns the answer"
    else
      bad "v1 prompt did not return the answer: $(echo "${RESULT}" | head -c 160)"
    fi
    if echo "${RESULT}" | python3 -c '
import json, sys
d = json.load(sys.stdin)
t = d.get("tokens") or {}
sys.exit(0 if d.get("status") == "completed"
         and isinstance(t.get("input"), int)
         and isinstance(d.get("cost"), (int, float))
         and isinstance(d.get("elapsedMs"), int) else 1)
' 2>/dev/null; then
      ok "prompt returns tokens, cost and elapsed"
    else
      bad "prompt did not return inline usage: $(echo "${RESULT}" | head -c 160)"
    fi
    # --- session history ------------------------------------------------------
    # The archive keeps a copy of what this instance's sessions said. Force the
    # copy now rather than wait for the engine: this eval destroys the
    # instance before it ends, and what must survive has to be in the archive
    # first.
    HSYNC="$(curl -s -o /dev/null -w '%{http_code}' "${APIC[@]}" -X POST \
      -H 'content-type: application/json' -d "{\"name\":\"${NAME}\"}" \
      "${URL}/api/v1/history/sync")"
    [[ "${HSYNC}" == "200" ]] \
      && ok "the archive copies an instance's sessions on demand" \
      || bad "the history sync answered ${HSYNC}"

    HSESS="$(curl -s "${APIC[@]}" "${URL}/api/v1/history/instances/${NAME}/sessions")"
    if echo "${HSESS}" | PSESSION="${PSESSION:-}" python3 -c '
import json, os, sys
d = json.load(sys.stdin)
ids = [s["id"] for s in d.get("sessions") or []]
sys.exit(0 if os.environ.get("PSESSION") in ids else 1)
' 2>/dev/null; then
      ok "the prompt's session is in the archive"
    else
      bad "the prompt's session is not in the archive"
    fi

    if [[ -n "${PSESSION:-}" ]]; then
      HMSG="$(curl -s "${APIC[@]}" \
        "${URL}/api/v1/history/instances/${NAME}/sessions/${PSESSION}/messages?limit=200")"
      if echo "${HMSG}" | python3 -c '
import json, sys
d = json.load(sys.stdin)
msgs = d.get("data") or []
sys.exit(0 if d.get("total", 0) >= 2 and any(m.get("type") == "user" for m in msgs) else 1)
' 2>/dev/null; then
        ok "the archive holds the transcript, readable through v1"
      else
        bad "the archive's transcript is empty or unreadable"
      fi
    fi

    AFTER_PROMPT="$(curl -s "${APIC[@]}" "${URL}/api/v1/instances/${NAME}")"
    if PSESSION="${PSESSION:-}" AFTER="${AFTER_PROMPT}" python3 -c '
import json, os, sys
d = json.loads(os.environ["AFTER"])
sys.exit(0 if d.get("lastSession") == os.environ["PSESSION"] else 1)
' 2>/dev/null; then
      ok "the last session is recorded on the instance"
    else
      bad "the last session was not recorded"
    fi

    # The instance carries every provider, so a prompt naming another one is
    # now legitimate. What must still be refused is a provider it does NOT
    # carry - which is what stops a typo from silently billing elsewhere.
    MISMATCH="$(curl -s -o /dev/null -w '%{http_code}' "${APIC[@]}" -X POST \
      -H 'content-type: application/json' \
      -d '{"text":"x","provider":"no-such-provider","model":"x"}' \
      "${URL}/api/v1/instances/${NAME}/prompt")"
    [[ "${MISMATCH}" == "409" ]] \
      && ok "prompt refuses a provider the instance does not carry" \
      || bad "prompt accepted a provider the instance does not carry (${MISMATCH})"

    PLAN=""
    for attempt in 1 2 3; do
      PLAN="$(curl -s "${APIC[@]}" -X POST -H 'content-type: application/json' \
        -d "{\"text\":\"Reply with exactly: plan ok\",\"provider\":\"${EVAL_PROVIDER}\",\"model\":\"${EVAL_MODEL}\",\"agent\":\"plan\",\"wait\":true,\"timeoutSeconds\":180}" \
        "${URL}/api/v1/instances/${NAME}/prompt")"
      echo "${PLAN}" | grep -q '"status": *"completed"' && break
      [[ "${attempt}" -lt 3 ]] && sleep 3
    done
    PLANSESSION="$(echo "${PLAN}" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("session",""))' 2>/dev/null)"
    if echo "${PLAN}" | grep -q '"agent": *"plan"' && echo "${PLAN}" | grep -q '"status": *"completed"'; then
      ok "plan mode runs and is reported"
    else
      bad "plan mode failed: $(echo "${PLAN}" | head -c 160)"
    fi

    # The transcript pages from the beginning; the caller chooses the size.
    PAGE="$(curl -s "${APIC[@]}" "${URL}/api/v1/instances/${NAME}/messages?session=${PSESSION}&limit=1&cursor=0")"
    if echo "${PAGE}" | python3 -c '
import json, sys
d = json.load(sys.stdin)
data = d.get("data") or []
sys.exit(0 if len(data) <= 1 and isinstance(d.get("total"), int) and "nextCursor" in d else 1)
' 2>/dev/null; then
      ok "messages returns an oldest-first page with a cursor"
    else
      bad "messages paging failed: $(echo "${PAGE}" | head -c 160)"
    fi
    NEXT="$(echo "${PAGE}" | python3 -c 'import json,sys; c=json.load(sys.stdin).get("nextCursor"); print("" if c is None else c)' 2>/dev/null)"
    if [[ -n "${NEXT}" ]]; then
      PAGE2="$(curl -s "${APIC[@]}" "${URL}/api/v1/instances/${NAME}/messages?session=${PSESSION}&limit=1&cursor=${NEXT}")"
      echo "${PAGE2}" | python3 -c 'import json,sys; d=json.load(sys.stdin); sys.exit(0 if len(d.get("data") or []) <= 1 else 1)' 2>/dev/null \
        && ok "the cursor pages forward" || bad "the cursor did not page"
    else
      skip "cursor paging (the session fits in one page)"
    fi

    LATEST="$(curl -s "${APIC[@]}" "${URL}/api/v1/instances/${NAME}/messages?limit=1")"
    if PLANSESSION="${PLANSESSION:-}" LATEST="${LATEST}" python3 -c '
import json, os, sys
d = json.loads(os.environ["LATEST"])
sys.exit(0 if d.get("session") == os.environ["PLANSESSION"]
         and "cursor" not in d
         and len(d.get("data") or []) <= 1 else 1)
' 2>/dev/null; then
      ok "messages defaults to the latest session and has one cursor"
    else
      bad "messages did not default to the latest session: $(echo "${LATEST}" | head -c 160)"
    fi

    # The instance's own api, through the console: no ssh, no pod network.
    SESSION="$(curl -s "${APIC[@]}" -X POST -H 'content-type: application/json' \
      -d '{"agent":"build"}' "${URL}/api/v1/instances/${NAME}/opencode/api/session" \
      | python3 -c 'import json,sys; d=json.load(sys.stdin); print((d.get("data") or {}).get("id",""))' 2>/dev/null)"
    [[ -n "${SESSION}" ]] && ok "the opencode proxy makes a session" || bad "the proxy did not answer"
    [[ -n "${SESSION}" ]] && curl -s -o /dev/null "${APIC[@]}" -X DELETE \
      "${URL}/api/v1/instances/${NAME}/opencode/api/session/${SESSION}"

    PAIR_STATE="$(api "${URL}/api/instances/${NAME}/pair")"
    if echo "${PAIR_STATE}" | python3 -c '
import json, sys
d = json.load(sys.stdin)
sys.exit(0 if isinstance(d.get("exposed"), bool) and d.get("state") in ("off", "ready", "starting") else 1)
' 2>/dev/null; then
      ok "the pair state answers"
    else
      bad "the pair state is wrong: $(echo "${PAIR_STATE}" | head -c 120)"
    fi

    # Publishing a port must answer with the probe. The service and the host
    # are written before the probe runs, so a probe that throws used to turn a
    # live publish into an error the caller would retry.
    EXPOSE_STATUS="$(curl -s "${APIC[@]}" -D "${TMP}/expose.h" -o "${TMP}/expose.json" \
      -w '%{http_code}' -X POST -H 'content-type: application/json' \
      -d '{"port":8080,"name":"first"}' "${URL}/api/v1/instances/${NAME}/expose")"
    EXPOSED="$(cat "${TMP}/expose.json")"
    if echo "${EXPOSED}" | python3 -c '
import json, sys
d = json.load(sys.stdin)
sys.exit(0 if d.get("port") == 8080 and d.get("app") and "probe" in d else 1)
' 2>/dev/null; then
      ok "expose publishes a port and returns a probe"
    else
      bad "expose did not answer: $(echo "${EXPOSED}" | head -c 160)"
    fi
    if [[ "${EXPOSE_STATUS}" == "201" ]] && grep -qi '^location: http' "${TMP}/expose.h"; then
      ok "expose is 201 with the app Location"
    else
      bad "expose lacks 201/Location (${EXPOSE_STATUS})"
    fi
    PUBLISHED="$(curl -s "${APIC[@]}" "${URL}/api/v1/instances/${NAME}")"
    if PUBLISHED="${PUBLISHED}" python3 -c '
import json, os, sys
d = json.loads(os.environ["PUBLISHED"])
sys.exit(0 if d.get("published") is True
         and isinstance(d.get("tunnel"), bool)
         and d.get("exposed") == d.get("tunnel") else 1)
' 2>/dev/null; then
      ok "published is separate from the Pair tunnel"
    else
      bad "published/tunnel are not separate: $(echo "${PUBLISHED}" | head -c 160)"
    fi
    # Renaming the app must move the host, not leave the old Ingress behind.
    curl -s -o /dev/null "${APIC[@]}" -X POST -H 'content-type: application/json' \
      -d '{"port":8080,"name":"second"}' "${URL}/api/v1/instances/${NAME}/expose"
    if kubectl -n "${NAMESPACE}" get ingress "opencode-${NAME}-first" >/dev/null 2>&1; then
      bad "renaming a port left the old ingress"
    else
      ok "renaming a port removes the old host"
    fi
    UNEXPOSED="$(curl -s "${APIC[@]}" -X DELETE \
      "${URL}/api/v1/instances/${NAME}/expose/8080")"
    echo "${UNEXPOSED}" | grep -q '"ports":\[\]' \
      && ok "unexpose removes the host" \
      || bad "unexpose did not remove it: $(echo "${UNEXPOSED}" | head -c 160)"

    # Leave an app host for destroy to clean up by label.
    curl -s -o /dev/null "${APIC[@]}" -X POST -H 'content-type: application/json' \
      -d '{"port":8080,"name":"third"}' "${URL}/api/v1/instances/${NAME}/expose"

    # Token consumption, per instance and in total.
    USAGE="$(curl -s "${APIC[@]}" "${URL}/api/v1/instances/${NAME}/usage")"
    echo "${USAGE}" | grep -q '"tokens"' \
      && ok "per-instance usage answers" || bad "per-instance usage is empty"
    TOTALS="$(curl -s "${APIC[@]}" "${URL}/api/v1/usage")"
    echo "${TOTALS}" | grep -q '"totals"' \
      && ok "usage totals answer" || bad "usage totals are empty"

    # MCP over Streamable HTTP, revision 2026-07-28. One POST endpoint, body
    # metadata, mirrored headers, and no sessions.
    MCP_META='{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}'
    mcp() {
      local method="$1"; shift
      curl -s -m 60 -X POST "${URL}/mcp" \
        -H "authorization: Bearer ${TOKEN}" \
        -H "MCP-Protocol-Version: 2026-07-28" \
        -H "Mcp-Method: ${method}" \
        -H 'content-type: application/json' "$@"
    }

    DISC="$(mcp server/discover -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"server/discover\",\"params\":{\"_meta\":${MCP_META}}}")"
    if echo "${DISC}" | grep -q '"supportedVersions":\["2026-07-28"\]' \
      && echo "${DISC}" | grep -q '"ttlMs"' \
      && echo "${DISC}" | grep -q '"resultType":"complete"'; then
      ok "mcp http: server/discover advertises the revision"
    else
      bad "mcp http: discover is wrong: $(echo "${DISC}" | head -c 120)"
    fi

    TLIST="$(mcp tools/list -d "{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"tools/list\",\"params\":{\"_meta\":${MCP_META}}}")"
    if echo "${TLIST}" | grep -q 'console_run_prompt' \
      && echo "${TLIST}" | grep -q '"cacheScope":"private"' \
      && echo "${TLIST}" | grep -q '"ttlMs"'; then
      ok "mcp http: tools/list is complete and cacheable"
    else
      bad "mcp http: tools/list is wrong: $(echo "${TLIST}" | head -c 120)"
    fi

    TLIST_COUNT="$(echo "${TLIST}" | python3 -c '
import json,sys
try:
    d = json.load(sys.stdin)
except Exception:
    print(0); raise SystemExit(0)
tools = (d.get("result") or {}).get("tools") or []
print(len(tools))
' 2>/dev/null)"
    # Counted from the source, not hardcoded: the literal drifted twice
    # (14 -> 16 -> 22) and a stale number turns a check into a formality.
    EXPECTED_TOOLS="$(grep -cE '^    name: "(console_|rag_)' \
      "${REPO_ROOT}/console/lib/tools.js" 2>/dev/null || echo 0)"
    [[ "${TLIST_COUNT}" == "${EXPECTED_TOOLS}" ]] \
      && ok "mcp http: tools/list carries all ${EXPECTED_TOOLS} tools" \
      || bad "mcp http: tools/list carries ${TLIST_COUNT:-?} tools, expected ${EXPECTED_TOOLS}"
    echo "${TLIST}" | grep -q 'console_hibernate_instance' \
      && echo "${TLIST}" | grep -q 'console_wake_instance' \
      && echo "${TLIST}" | grep -q 'console_upgrade_instance' \
      && echo "${TLIST}" | grep -q 'console_versions' \
      && echo "${TLIST}" | grep -q 'rag_search' \
      && echo "${TLIST}" | grep -q 'rag_put' \
      && ok "mcp http: sleep, wake, upgrade and versions are exposed as tools" \
      || bad "mcp http: a lifecycle tool is missing"

    TCALL="$(mcp tools/call -H 'Mcp-Name: console_list_instances' \
      -d "{\"jsonrpc\":\"2.0\",\"id\":3,\"method\":\"tools/call\",\"params\":{\"name\":\"console_list_instances\",\"arguments\":{},\"_meta\":${MCP_META}}}")"
    echo "${TCALL}" | grep -q '"content"' \
      && ok "mcp http: a tool call answers" \
      || bad "mcp http: the tool call failed"
    # An object result keeps structuredContent; an array must not, because
    # some clients validate it as an object (OpenCode does).
    OBJ="$(mcp tools/call -H 'Mcp-Name: console_usage' \
      -d "{\"jsonrpc\":\"2.0\",\"id\":31,\"method\":\"tools/call\",\"params\":{\"name\":\"console_usage\",\"arguments\":{},\"_meta\":${MCP_META}}}")"
    echo "${OBJ}" | grep -q '"structuredContent"' \
      && ok "mcp http: an object result carries structuredContent" \
      || bad "mcp http: an object result lost structuredContent"

    MCP_ERR="$(mcp tools/call -H 'Mcp-Name: console_get_instance' \
      -d "{\"jsonrpc\":\"2.0\",\"id\":41,\"method\":\"tools/call\",\"params\":{\"name\":\"console_get_instance\",\"arguments\":{\"name\":\"no-such-eval\"},\"_meta\":${MCP_META}}}")"
    if echo "${MCP_ERR}" | grep -q '"isError":true' \
      && echo "${MCP_ERR}" | grep -q '"code":"not_found"'; then
      ok "mcp http: errors carry code/message/hint"
    else
      bad "mcp http: an error was not structured: $(echo "${MCP_ERR}" | head -c 160)"
    fi

    BAD_STATUS="$(curl -s -m 30 -o "${TMP}/mcpbad" -w '%{http_code}' -X POST "${URL}/mcp" \
      -H "authorization: Bearer ${TOKEN}" -H 'MCP-Protocol-Version: 2026-07-28' \
      -H 'Mcp-Method: tools/call' -H 'Mcp-Name: nope' -H 'content-type: application/json' \
      -d "{\"jsonrpc\":\"2.0\",\"id\":4,\"method\":\"tools/call\",\"params\":{\"name\":\"console_list_instances\",\"arguments\":{},\"_meta\":${MCP_META}}}")"
    if [[ "${BAD_STATUS}" == "400" ]] && grep -q -- '-32020' "${TMP}/mcpbad"; then
      ok "mcp http: a header that disagrees with the body is refused"
    else
      bad "mcp http: header validation did not fire (${BAD_STATUS})"
    fi

    [[ "$(curl -s -o /dev/null -w '%{http_code}' "${URL}/mcp")" == "405" ]] \
      && ok "mcp http: GET is 405, there is no stream to open" \
      || bad "mcp http: GET was not refused"

    [[ "$(curl -s -o /dev/null -w '%{http_code}' -X POST "${URL}/mcp" \
      -H 'MCP-Protocol-Version: 2026-07-28' -H 'Mcp-Method: tools/list' \
      -H 'content-type: application/json' \
      -d "{\"jsonrpc\":\"2.0\",\"id\":5,\"method\":\"tools/list\",\"params\":{\"_meta\":${MCP_META}}}")" == "401" ]] \
      && ok "mcp http: a request without a token is 401" \
      || bad "mcp http: an unauthenticated request was not refused"

    OLD_STATUS="$(curl -s -m 30 -o "${TMP}/mcpold" -w '%{http_code}' -X POST "${URL}/mcp" \
      -H "authorization: Bearer ${TOKEN}" -H 'MCP-Protocol-Version: 2025-06-18' \
      -H 'Mcp-Method: initialize' -H 'content-type: application/json' \
      -d '{"jsonrpc":"2.0","id":6,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}')"
    if [[ "${OLD_STATUS}" == "400" ]] && grep -q -- '-32022' "${TMP}/mcpold"; then
      ok "mcp http: a legacy initialize gets the modern error"
    else
      bad "mcp http: a legacy initialize was not answered with -32022"
    fi

    [[ "$(curl -s -o /dev/null -w '%{http_code}' -X POST "${URL}/mcp" \
      -H "authorization: Bearer ${TOKEN}" -H 'MCP-Protocol-Version: 2026-07-28' \
      -H 'Mcp-Method: tools/list' -H 'content-type: application/json' \
      -H 'Origin: https://evil.example' \
      -d "{\"jsonrpc\":\"2.0\",\"id\":7,\"method\":\"tools/list\",\"params\":{\"_meta\":${MCP_META}}}")" == "403" ]] \
      && ok "mcp http: a foreign origin is refused" \
      || bad "mcp http: a foreign origin was allowed"

    READ_NAME="eval-ro-${RANDOM}"
    READ_TOKEN="$(api -X POST -H 'content-type: application/json' \
      -d "{\"name\":\"${READ_NAME}\",\"scopes\":[\"read\"]}" \
      "${URL}/api/v1/tokens" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("token",""))' 2>/dev/null)"
    RO_STATUS="$(curl -s -m 30 -o "${TMP}/mcpro" -w '%{http_code}' -X POST "${URL}/mcp" \
      -H "authorization: Bearer ${READ_TOKEN}" -H 'MCP-Protocol-Version: 2026-07-28' \
      -H 'Mcp-Method: tools/call' -H 'Mcp-Name: console_create_instance' \
      -H 'content-type: application/json' \
      -d "{\"jsonrpc\":\"2.0\",\"id\":8,\"method\":\"tools/call\",\"params\":{\"name\":\"console_create_instance\",\"arguments\":{\"name\":\"nope\"},\"_meta\":${MCP_META}}}")"
    if [[ "${RO_STATUS}" == "403" ]] && grep -q -- '-32003' "${TMP}/mcpro"; then
      ok "mcp http: a read token cannot call a write tool"
    else
      bad "mcp http: a read token was not stopped (${RO_STATUS})"
    fi
    READ_DELETE="$(code -X DELETE "${URL}/api/v1/tokens/${READ_NAME}")"
    [[ "${READ_DELETE}" == "200" ]] \
      && ok "the read token can be revoked" \
      || bad "the read token revoke answered ${READ_DELETE}"

    # The stdio server: initialize, list the tools, and call one.
    MCP="$(printf '%s\n%s\n%s\n%s\n%s\n%s\n%s\n' \
      '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}' \
      '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' \
      "{\"jsonrpc\":\"2.0\",\"id\":3,\"method\":\"tools/call\",\"params\":{\"name\":\"console_list_instances\",\"arguments\":{}}}" \
      '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"console_get_instance","arguments":{"name":"no-such-eval"}}}' \
      "{\"jsonrpc\":\"2.0\",\"id\":5,\"method\":\"tools/call\",\"params\":{\"name\":\"console_get_instance\",\"arguments\":{\"instance\":\"${NAME}\"}}}" \
      '{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"console_get_instance","arguments":{}}}' \
      "{\"jsonrpc\":\"2.0\",\"id\":7,\"method\":\"tools/call\",\"params\":{\"name\":\"console_messages\",\"arguments\":{\"instance\":\"${NAME}\",\"limit\":1}}}" \
      | OC_CONSOLE="${URL}" OC_TOKEN="${TOKEN}" node "${REPO_ROOT}/mcp/console-mcp.mjs" 2>/dev/null)"
    echo "${MCP}" | grep -q '"serverInfo"' \
      && ok "mcp: initialize" || bad "mcp: no initialize"
    echo "${MCP}" | grep -q 'console_run_prompt' \
      && echo "${MCP}" | grep -q 'console_models' \
      && ok "mcp: discovery and prompt are among the tools" \
      || bad "mcp: tools/list is missing discovery or prompt"
    echo "${MCP}" | grep -q '"id":3' \
      && ok "mcp: a tool call answers" || bad "mcp: the tool call failed"
    echo "${MCP}" | grep -q '"id":4' \
      && echo "${MCP}" | grep -q '"isError":true' \
      && echo "${MCP}" | grep -q '"code":"not_found"' \
      && ok "mcp: errors carry code/message/hint" \
      || bad "mcp: an error was not structured"
    echo "${MCP}" | grep -q '"id":5' \
      && echo "${MCP}" | grep -q "\"name\":\"${NAME}\"" \
      && ok "mcp: instance/name aliases both work" \
      || bad "mcp: the instance alias failed"
    echo "${MCP}" | grep -q '"id":6' \
      && echo "${MCP}" | grep -q '"code":"invalid_request"' \
      && ok "mcp: a missing target is a validated error" \
      || bad "mcp: a missing target was not validated"
    if echo "${MCP}" | python3 -c '
import json, sys
for line in sys.stdin:
    d = json.loads(line)
    if d.get("id") == 7:
        s = d.get("result", {}).get("structuredContent", {})
        sys.exit(0 if s.get("session") and "cursor" not in s and len(s.get("data") or []) <= 1 else 1)
sys.exit(1)
' 2>/dev/null; then
      ok "mcp: messages defaults to the latest session"
    else
      bad "mcp: messages did not default to the latest session"
    fi

    # Restart replaces the pod; a non-persistent instance says its sessions
    # are lost, and the replacement must become ready.
    RESTART="$(api -X POST "${URL}/api/instances/${NAME}/restart")"
    if echo "${RESTART}" | python3 -c '
import json, sys
d = json.load(sys.stdin)
sys.exit(0 if isinstance(d.get("restarted"), int) and d.get("sessions") == "lost" else 1)
' 2>/dev/null; then
      ok "restart replaces the pod and reports session durability"
    else
      bad "restart did not answer: $(echo "${RESTART}" | head -c 120)"
    fi
    READY_AGAIN=0
    for _ in $(seq 1 40); do
      R="$(kubectl -n "${NAMESPACE}" get pod -l "app.kubernetes.io/instance=${NAME}" \
            -o jsonpath='{.items[0].status.containerStatuses[0].ready}' 2>/dev/null)"
      [[ "${R}" == "true" ]] && { READY_AGAIN=1; break; }
      sleep 2
    done
    [[ "${READY_AGAIN}" -eq 1 ]] && ok "the restarted instance becomes ready" || bad "the restarted instance never became ready"

    DUP_NAME="${NAME}-copy"
    DUP="$(api -X POST -H 'content-type: application/json' \
      -d "{\"name\":\"${DUP_NAME}\"}" "${URL}/api/instances/${NAME}/duplicate")"
    if DUP_NAME="${DUP_NAME}" NAME="${NAME}" python3 -c '
import json, os, sys
d = json.load(sys.stdin)
sys.exit(0 if d.get("name") == os.environ["DUP_NAME"] and d.get("source") == os.environ["NAME"] else 1)
' <<< "${DUP}" 2>/dev/null; then
      ok "duplicate creates a copy with its own name"
    else
      bad "duplicate failed: $(echo "${DUP}" | head -c 160)"
    fi
    DUP_READY=0
    for _ in $(seq 1 40); do
      R="$(kubectl -n "${NAMESPACE}" get pod -l "app.kubernetes.io/instance=${DUP_NAME}" \
            -o jsonpath='{.items[0].status.containerStatuses[0].ready}' 2>/dev/null)"
      [[ "${R}" == "true" ]] && { DUP_READY=1; break; }
      sleep 2
    done
    [[ "${DUP_READY}" -eq 1 ]] && ok "the duplicate becomes ready" || bad "the duplicate never became ready"
    DUP_DELETE="$(code -X DELETE "${URL}/api/instances/${DUP_NAME}")"
    [[ "${DUP_DELETE}" == "200" ]] \
      && ok "the duplicate can be destroyed" \
      || bad "the duplicate destroy answered ${DUP_DELETE}"

    # One file that opens a shell, beside the certificate.
    SCRIPT_STATUS="$(curl -s -o "${TMP}/connect.sh" -w '%{http_code}' "${AUTH[@]}" \
      "${URL}/api/instances/${NAME}/connect")"
    if [[ "${SCRIPT_STATUS}" == "200" ]] && grep -q OPENCODE_KEY "${TMP}/connect.sh"; then
      ok "the one-file connect script downloads"
    else
      bad "the connect script did not download (${SCRIPT_STATUS})"
    fi
# --- memory ----------------------------------------------------------------
# The store is written on demand and is flat with tags. The provider is the
# operator's own, so this also proves the embedding path works end to end: a
# search that finds its document is a real embedding round trip, not a mock.
say "Memory"
# This section mints its own credential rather than borrowing one: the v1 token
# from the instance block is revoked by the time we get here, and depending on
# another section's variable is how this check silently became a 401.
MEM_TOKEN_NAME="eval-mem-${RANDOM}"
MEM_TOKEN="$(api -X POST -H 'content-type: application/json' \
  -d "{\"name\":\"${MEM_TOKEN_NAME}\",\"scopes\":[\"read\",\"write\"]}" "${URL}/api/v1/tokens" \
  | python3 -c 'import json,sys; print(json.load(sys.stdin).get("token",""))' 2>/dev/null)"
MEMAUTH=(-H "authorization: Bearer ${MEM_TOKEN}" -m 60)
MEM_ID="eval-mem-${RANDOM}"
MEM_TEXT="The console stores memory documents with tags and embeddings."
MEM_PUT="$(curl -s -o /dev/null -w '%{http_code}' "${MEMAUTH[@]}" -X PUT \
  -H 'content-type: application/json' \
  -d "{\"text\":\"${MEM_TEXT}\",\"title\":\"Memory\",\"tags\":[\"eval\"]}" \
  "${URL}/api/v1/rag/documents/${MEM_ID}")"
[[ "${MEM_PUT}" == "200" ]] \
  && ok "a document can be stored in memory" \
  || bad "storing a memory document answered ${MEM_PUT}"

# The identical put again must embed nothing: that is what makes a re-save free
# rather than a new upstream request, and it must not add a version either.
MEM_AGAIN="$(curl -s "${MEMAUTH[@]}" -X PUT -H 'content-type: application/json' \
  -d "{\"text\":\"${MEM_TEXT}\",\"title\":\"Memory\",\"tags\":[\"eval\"]}" \
  "${URL}/api/v1/rag/documents/${MEM_ID}" \
  | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d.get("unchanged"), d.get("embedded"))' 2>/dev/null)"
[[ "${MEM_AGAIN}" == "True 0" ]] \
  && ok "an unchanged document is not re-embedded" \
  || bad "an unchanged put re-embedded: ${MEM_AGAIN:-no answer}"

# Membership, not top rank: another document in the store (an operator's own
# memory, or a leftover) may legitimately score higher. What this proves is that
# the query embedded and reached this document at all.
# A wide limit, and a check for membership: an identical document left in the
# store by an earlier run scores exactly the same, so requiring *top* rank makes
# this fail for a reason that has nothing to do with the code under test.
MEM_RAW="$(curl -s "${MEMAUTH[@]}" -X POST -H 'content-type: application/json' \
  -d "{\"query\":\"where are memory documents kept?\",\"limit\":50,\"tags\":[\"eval\"]}" \
  "${URL}/api/v1/rag/search")"
MEM_SEARCH="$(echo "${MEM_RAW}" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(" ".join(r["id"] for r in d.get("results") or []))' 2>/dev/null)"
if echo "${MEM_SEARCH}" | tr ' ' '\n' | grep -qx "${MEM_ID}"; then
  ok "memory search finds the document it stored"
else
  bad "memory search did not return '${MEM_ID}' (got: ${MEM_SEARCH:-nothing}; reply: $(echo "${MEM_RAW}" | head -c 200))"
fi

# An agent may add to memory; it must not be able to erase. This mints its own
# agent token: the one from the permissions block above has been revoked by now,
# and a dead credential would prove nothing.
MEM_AGENT_NAME="eval-mem-agent-${RANDOM}"
MEM_AGENT="$(api -X POST -H 'content-type: application/json' \
  -d "{\"name\":\"${MEM_AGENT_NAME}\",\"role\":\"agent\"}" "${URL}/api/tokens" \
  | python3 -c 'import json,sys; print(json.load(sys.stdin).get("token",""))' 2>/dev/null)"
if [[ -n "${MEM_AGENT}" ]]; then
  AGENT_PUT="$(curl -s -o /dev/null -w '%{http_code}' -H "authorization: Bearer ${MEM_AGENT}" \
    -X PUT -H 'content-type: application/json' -d '{"text":"written by an agent"}' \
    "${URL}/api/v1/rag/documents/${MEM_ID}-agent")"
  [[ "${AGENT_PUT}" == "200" ]] \
    && ok "an agent token may write to memory" \
    || bad "an agent token could not write memory (${AGENT_PUT})"
  AGENT_DEL="$(curl -s -o /dev/null -w '%{http_code}' -H "authorization: Bearer ${MEM_AGENT}" \
    -X DELETE "${URL}/api/v1/rag/documents/${MEM_ID}-agent")"
  [[ "${AGENT_DEL}" == "403" ]] \
    && ok "an agent token cannot delete a memory document" \
    || bad "an agent token deleted a memory document (${AGENT_DEL})"
  curl -s -o /dev/null "${MEMAUTH[@]}" -X DELETE "${URL}/api/v1/rag/documents/${MEM_ID}-agent" || true
  api -X DELETE "${URL}/api/tokens/${MEM_AGENT_NAME}" >/dev/null 2>&1 || true
fi

curl -s -o /dev/null "${MEMAUTH[@]}" -X DELETE "${URL}/api/v1/rag/documents/${MEM_ID}" || true
api -X DELETE "${URL}/api/v1/tokens/${MEM_TOKEN_NAME}" >/dev/null 2>&1 || true

    TOKEN_DELETE="$(code -X DELETE "${URL}/api/v1/tokens/${TOKEN_NAME}")"
    [[ "${TOKEN_DELETE}" == "200" ]] \
      && ok "the v1 token can be revoked" \
      || bad "the v1 token revoke answered ${TOKEN_DELETE}"
  else
    bad "a v1 token could not be minted"
  fi
fi

# A disposable instance has its work in the pod; sleeping it would delete it.
DISP_CODE="$(code -X POST "${URL}/api/instances/${NAME}/hibernate")"
[[ "${DISP_CODE}" == "409" ]] \
  && ok "a disposable instance is refused a sleep that would lose its work" \
  || bad "hibernate on a disposable instance answered ${DISP_CODE}, not 409"

# The refusal has to explain itself, and the attempt has to be in the trail:
# an operator asks "who tried to sleep this, and why did it refuse?".
DISP_BODY="$(api -X POST "${URL}/api/instances/${NAME}/hibernate")"
echo "${DISP_BODY}" | grep -qi "disposable" \
  && ok "the refusal names the reason: disposable" \
  || bad "the refusal does not explain itself: $(echo "${DISP_BODY}" | head -c 160)"
echo "${DISP_BODY}" | grep -qi "cannot be converted\|recreate" \
  && ok "the refusal says how to fix it" \
  || bad "the refusal does not say how to fix it"
api "${URL}/api/audit" | grep -q '"action":"instance.hibernate.refused"' \
  && ok "the refused sleep is in the trail, with its reason" \
  || bad "the refused sleep is not in the trail"

if [[ "${KEEP}" -eq 0 ]]; then
  DESTROYED="$(api -X DELETE "${URL}/api/instances/${NAME}")"
  if echo "${DESTROYED}" | python3 -c '
import json, sys
d = json.load(sys.stdin).get("deleted") or []
assert d, "no deleted resources"
assert all(x.get("kind") and x.get("name") for x in d), d
assert len({(x["kind"], x["name"]) for x in d}) == len(d), d
' 2>/dev/null; then
    ok "destroy lists each resource by kind and name"
  else
    bad "destroy response is not kind/name: $(echo "${DESTROYED}" | head -c 160)"
  fi
  # --- the archive outlives the sandbox --------------------------------------
  # Destroy runs one last full sync before it deletes, then keeps the rows,
  # marked as coming from a source that is gone. This is the whole point of
  # the store, so it is checked where it happens: right after a destroy.
  if [[ -n "${PSESSION:-}" ]]; then
    KEPT="$(api "${URL}/api/history/instances/${NAME}/sessions")"
    if echo "${KEPT}" | PSESSION="${PSESSION}" python3 -c '
import json, os, sys
d = json.load(sys.stdin)
rows = d.get("sessions") or []
match = [s for s in rows if s["id"] == os.environ["PSESSION"]]
sys.exit(0 if match and match[0].get("sourceDeleted") else 1)
' 2>/dev/null; then
      ok "the destroyed instance's sessions are kept and marked"
    else
      bad "the archive did not keep the destroyed instance's session"
    fi
    KMSG="$(api "${URL}/api/history/instances/${NAME}/sessions/${PSESSION}/messages?limit=200")"
    if echo "${KMSG}" | python3 -c '
import json, sys
d = json.load(sys.stdin)
sys.exit(0 if d.get("total", 0) >= 2 else 1)
' 2>/dev/null; then
      ok "the transcript outlives its sandbox"
    else
      bad "the transcript was lost with its sandbox"
    fi

    # And the spend, not just the words. The Usage tab used to read only the
    # instances that were ready at that moment, so a destroy emptied it while
    # the archive still held the numbers.
    USAGE="$(api "${URL}/api/usage?refresh=1")"
    if echo "${USAGE}" | NAME="${NAME}" python3 -c '
import json, os, sys
d = json.load(sys.stdin)
row = next((r for r in d.get("instances", []) if r.get("name") == os.environ["NAME"]), None)
sys.exit(0 if row and row.get("source") == "archive" and row.get("sessions", 0) >= 1 else 1)
' 2>/dev/null; then
      ok "the usage report still shows the destroyed instance's spend"
    else
      bad "the usage report forgot the destroyed instance"
    fi

    # The archive is only worth keeping if it can be read. Search its words,
    # list it, and take a session out as a file - all after the sandbox is gone.
    FOUND="$(api "${URL}/api/history/search?q=v1%20works&instance=${NAME}")"
    if echo "${FOUND}" | NAME="${NAME}" python3 -c '
import json, os, sys
d = json.load(sys.stdin)
sys.exit(0 if d.get("total", 0) >= 1
         and any(r.get("instance") == os.environ["NAME"] for r in d.get("results", [])) else 1)
' 2>/dev/null; then
      ok "the archive can be searched, and finds a destroyed instance's words"
    else
      bad "the archive search did not find the destroyed session"
    fi
    LISTED="$(api "${URL}/api/history/instances")"
    if echo "${LISTED}" | NAME="${NAME}" python3 -c '
import json, os, sys
d = json.load(sys.stdin)
row = next((x for x in d.get("instances", []) if x.get("name") == os.environ["NAME"]), None)
sys.exit(0 if row and row.get("destroyed") and row.get("sessions", 0) >= 1 else 1)
' 2>/dev/null; then
      ok "the archive lists the destroyed instance"
    else
      bad "the archive list is missing the destroyed instance"
    fi
    EXPORT_FILE="$(mktemp)"
    EXPORT_CODE="$(api -o "${EXPORT_FILE}" -w '%{http_code}' \
      "${URL}/api/history/instances/${NAME}/sessions/${PSESSION}/export?format=md")"
    if [[ "${EXPORT_CODE}" == "200" ]] && grep -q '^# ' "${EXPORT_FILE}" \
       && grep -q "${NAME}" "${EXPORT_FILE}"; then
      ok "a transcript downloads as a file that names its sandbox"
    else
      bad "the transcript export failed (${EXPORT_CODE})"
    fi
    rm -f "${EXPORT_FILE}"
  fi

  if [[ -n "${SID2:-}" ]]; then
    [[ "$(code "${URL}/api/instances/${NAME}/terminal?session=${SID2}")" == "404" ]] \
      && ok "destroy closes open terminals" \
      || bad "an open terminal survived destroy"
  else
    bad "terminal close could not be tested because the terminal did not open"
  fi
  if kubectl -n "${NAMESPACE}" get ingress "opencode-${NAME}-third" >/dev/null 2>&1; then
    bad "destroy left an app ingress"
  else
    ok "destroy removes app ingresses by label"
  fi
  GONE=1
  for _ in $(seq 1 20); do
    kubectl -n "${NAMESPACE}" get deployment "opencode-${NAME}" >/dev/null 2>&1 || { GONE=0; break; }
    sleep 2
  done
  [[ "${GONE}" -eq 0 ]] && ok "destroyed, and nothing was left behind" || bad "destroy left the deployment behind"
else
  envskip "destroy (--keep)"
fi


# --- 4b. hibernate and wake -------------------------------------------------
# Only an instance whose work and sessions are on claims can sleep. The check
# uses the eval instance, made persistent for the storage part of the suite.
say "Hibernate and wake"
if [[ -z "${PERSIST_NAME:-}" ]]; then
  PERSIST_NAME="eval-sleep-${RANDOM}"
  PCREATE="$(api -X POST -H 'content-type: application/json' \
    -d "{\"name\":\"${PERSIST_NAME}\",\"provider\":\"${EVAL_PROVIDER}\",\"model\":\"${EVAL_MODEL}\",\"persistent\":true,\"waitSeconds\":30}" \
    "${URL}/api/instances")"
  PREADY=0
  for _ in $(seq 1 40); do
    R="$(kubectl -n "${NAMESPACE}" get deploy "opencode-${PERSIST_NAME}" \
      -o jsonpath='{.status.readyReplicas}' 2>/dev/null)"
    [[ "${R}" == "1" ]] && { PREADY=1; break; }
    sleep 2
  done
  if [[ "${PREADY}" -eq 1 ]]; then
    kubectl -n "${NAMESPACE}" exec "deploy/opencode-${PERSIST_NAME}" -c opencode -- \
      sh -c 'echo keep-me > /workspace/eval-persist-marker' >/dev/null 2>&1 || true
    ok "a persistent instance was created for the sleep test"
  else
    bad "the persistent sleep-test instance never became ready: $(echo "${PCREATE}" | head -c 120)"
  fi
fi


if [[ -n "${PERSIST_NAME:-}" ]]; then
  # A shell holds a pty in the pod that is about to go away. Sleep has to
  # close it, or the page shows a dead stream instead of "the terminal closed".
  HSHELL="$(api -X POST -H 'content-type: application/json' -d '{"cols":100,"rows":30}' \
    "${URL}/api/instances/${PERSIST_NAME}/terminal")"
  HSID="$(echo "${HSHELL}" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("session",""))' 2>/dev/null)"

  HB_CODE="$(code -X POST "${URL}/api/instances/${PERSIST_NAME}/hibernate")"
  [[ "${HB_CODE}" == "200" ]] \
    && ok "a persistent instance can hibernate" \
    || bad "hibernate answered ${HB_CODE}"

  if [[ -n "${HSID}" ]]; then
    [[ "$(api -o /dev/null -w '%{http_code}' "${URL}/api/instances/${PERSIST_NAME}/terminal?session=${HSID}")" == "404" ]] \
      && ok "sleep closes the shells it had open" \
      || bad "a shell outlived the sleep"
  fi

  SLEPT=0
  for _ in $(seq 1 30); do
    REPS="$(kubectl -n "${NAMESPACE}" get deploy "opencode-${PERSIST_NAME}" \
      -o jsonpath='{.spec.replicas}' 2>/dev/null)"
    PODS="$(kubectl -n "${NAMESPACE}" get pods -l "app.kubernetes.io/instance=${PERSIST_NAME}" \
      --no-headers 2>/dev/null | grep -c . || true)"
    if [[ "${REPS}" == "0" && "${PODS:-0}" == "0" ]]; then SLEPT=1; break; fi
    sleep 2
  done
  [[ "${SLEPT}" -eq 1 ]] \
    && ok "hibernated: the deployment is at zero replicas and no pod remains" \
    || bad "hibernated but a pod or replica is still there"

  # Sleeping twice must be idempotent: the pod is already gone.
  if code -X POST "${URL}/api/instances/${PERSIST_NAME}/hibernate" >/dev/null; then
    ok "sleeping twice is allowed and changes nothing"
  else
    bad "a second sleep failed"
  fi
  if api "${URL}/api/state" | python3 -c '
import json, sys
d = json.load(sys.stdin)
row = next((i for i in d.get("instances") or [] if i.get("name") == sys.argv[1]), None)
sys.exit(0 if row and row.get("hibernated") is True else 1)
' "${PERSIST_NAME}" 2>/dev/null; then
    ok "still asleep after a second sleep"
  else
    bad "a second sleep woke it"
  fi

  if kubectl -n "${NAMESPACE}" get pvc "opencode-${PERSIST_NAME}-workspace" >/dev/null 2>&1 \
    && kubectl -n "${NAMESPACE}" get pvc "opencode-${PERSIST_NAME}-data" >/dev/null 2>&1; then
    ok "hibernated: the workspace and data claims are kept"
  else
    bad "hibernated: a claim was removed"
  fi

  if api "${URL}/api/state" | python3 -c '
import json, sys
d = json.load(sys.stdin)
row = next((i for i in d.get("instances") or [] if i.get("name") == sys.argv[1]), None)
sys.exit(0 if row and row.get("hibernated") is True else 1)
' "${PERSIST_NAME}" 2>/dev/null; then
    ok "hibernated: the state says asleep"
  else
    bad "hibernated: the state does not report it"
  fi

  # While it sleeps, every route that needs the pod must say so, not fail with
  # a raw 500 from a missing address.
  for route in "terminal" "workspace" "ssh-cert" "connect"; do
    if [[ "${route}" == "terminal" || "${route}" == "ssh-cert" ]]; then
      SLEEP_CODE="$(code -X POST "${URL}/api/instances/${PERSIST_NAME}/${route}")"
    else
      SLEEP_CODE="$(code "${URL}/api/instances/${PERSIST_NAME}/${route}")"
    fi
    [[ "${SLEEP_CODE}" == "409" ]] \
      && ok "asleep: /${route} answers 409, not a raw failure" \
      || bad "asleep: /${route} answered ${SLEEP_CODE}, not 409"
  done
  SLEEP_BODY="$(api "${URL}/api/instances/${PERSIST_NAME}/workspace")"
  echo "${SLEEP_BODY}" | grep -qi "asleep" \
    && ok "asleep: the refusal names the state and the fix" \
    || bad "asleep: the refusal does not explain itself: $(echo "${SLEEP_BODY}" | head -c 120)"

  WAKE_CODE="$(code -X POST "${URL}/api/instances/${PERSIST_NAME}/wake")"
  [[ "${WAKE_CODE}" == "200" ]] \
    && ok "a sleeping instance can wake" \
    || bad "wake answered ${WAKE_CODE}"
  AWAKE=0
  for _ in $(seq 1 40); do
    R="$(kubectl -n "${NAMESPACE}" get deploy "opencode-${PERSIST_NAME}" \
      -o jsonpath='{.status.readyReplicas}' 2>/dev/null)"
    [[ "${R}" == "1" ]] && { AWAKE=1; break; }
    sleep 2
  done
  [[ "${AWAKE}" -eq 1 ]] && ok "the woken instance becomes ready" || bad "the woken instance never became ready"

  if code -X POST "${URL}/api/instances/${PERSIST_NAME}/wake" >/dev/null; then
    ok "waking twice is allowed and changes nothing"
  else
    bad "a second wake failed"
  fi

  if kubectl -n "${NAMESPACE}" exec "deploy/opencode-${PERSIST_NAME}" -c opencode -- \
      sh -c 'test -f /workspace/eval-persist-marker' >/dev/null 2>&1; then
    ok "the workspace survived the sleep"
  else
    bad "the workspace did not survive the sleep"
  fi

  if api "${URL}/api/state" | python3 -c '
import json, sys
d = json.load(sys.stdin)
row = next((i for i in d.get("instances") or [] if i.get("name") == sys.argv[1]), None)
sys.exit(0 if row and row.get("hibernated") is False else 1)
' "${PERSIST_NAME}" 2>/dev/null; then
    ok "woken: the state says awake"
  else
    bad "woken: the state still says asleep"
  fi
else
  skip "hibernate (no persistent eval instance)"
fi

api -X DELETE "${URL}/api/instances/${PERSIST_NAME}" >/dev/null 2>&1 || true


# --- 5. nothing else moved --------------------------------------------------
say "The instances that were already there"
AFTER="$(api "${URL}/api/state" | python3 -c 'import json,sys; print("\n".join(sorted(i["name"] for i in json.load(sys.stdin)["instances"])))')"
EXPECTED="$(echo "${BEFORE}" | grep -v "^${NAME}\$" | grep . || true)"
NOW="$(echo "${AFTER}" | grep . || true)"
if [[ "${EXPECTED}" == "${NOW}" ]]; then
  ok "the same instances are running (${INSTANCES})"
else
  bad "the instance list changed"
  diff <(echo "${EXPECTED}") <(echo "${NOW}") | sed 's/^/    /'
fi

# --- the report -------------------------------------------------------------
say "Result"
printf '  %s passed, %s failed, %s skipped\n' "${PASS}" "${FAIL}" "${SKIP}"

# A skip is an untested path. Release runs refuse them unless the operator
# explicitly says the environment cannot exercise it (EVAL_STRICT=0).
REAL_SKIPS=0
for reason in "${SKIPPED[@]}"; do [[ -n "${reason}" ]] && REAL_SKIPS=$((REAL_SKIPS + 1)); done
if [[ "${REAL_SKIPS}" -gt 0 && "${EVAL_STRICT:-1}" == "1" ]]; then
  bad "strict mode: ${REAL_SKIPS} path(s) were not exercised"
  for reason in "${SKIPPED[@]}"; do
    [[ -n "${reason}" ]] && printf '    skipped: %s\n' "${reason}"
  done
fi

[[ "${FAIL}" -eq 0 ]] || exit 1
