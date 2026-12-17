#!/usr/bin/env bash
#
# check.sh - the static gate. Everything that can be verified without a cluster.
#
#   ./scripts/check.sh              run everything
#   ./scripts/check.sh --list       say what it does
#
# It is what CI runs on every push, and what `make check` runs locally. The
# cluster suite is separate: ./scripts/eval.sh.
#
set -uo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
cd "${REPO_ROOT}" || exit 1

PASS=0
FAIL=0
SKIP=0
ok()   { printf '  \033[1;32mok\033[0m   %s\n' "$*"; PASS=$((PASS + 1)); }
bad()  { printf '  \033[1;31mfail\033[0m %s\n' "$*"; FAIL=$((FAIL + 1)); }
skip() { printf '  \033[1;33mskip\033[0m %s\n' "$*"; SKIP=$((SKIP + 1)); }
step() { printf '\n==> %s\n' "$*"; }

if [[ "${1:-}" == "--list" ]]; then
  cat <<'EOF'
  shell syntax     bash -n / sh -n on every script
  node syntax      node --check on every module
  unit tests       node --test (console discovers its own test files)
  coverage         line/branch/function thresholds for lib and broker
  types + build    tsc --noEmit and the UI build
  manifests        every yaml template renders and parses
  placeholders     every {{PLACEHOLDER}} is one the renderer knows
  secrets          no key, token or private key in the tree (git or no git)
  self-test        the credential patterns still match bad values, and only those
  publish audit    no private identifier from the local audit list
  docs             structure, links, generated reference, consistency, diagrams
  shellcheck       when it is installed
EOF
  exit 0
fi

# --- shell ------------------------------------------------------------------
step "Shell syntax"
for f in install.sh atum scripts/*.sh; do
  if bash -n "${f}" 2>/dev/null; then ok "bash -n ${f}"; else bad "bash -n ${f}"; fi
done
for f in opencode/*.sh; do
  [[ -e "${f}" ]] || continue
  if sh -n "${f}" 2>/dev/null; then ok "sh -n ${f}"; else bad "sh -n ${f}"; fi
done

# --- node -------------------------------------------------------------------
step "Node syntax"
while IFS= read -r f; do
  if node --check "${f}" 2>/dev/null; then ok "node --check ${f}"; else bad "node --check ${f}"; fi
done < <(printf '%s\n' console/server.js console/lib/*.js console/sshkeygen.mjs \
  instance/expose.mjs broker/broker.js installer/install.mjs installer/fetch.mjs)

# --- unit tests -------------------------------------------------------------
step "Unit tests"
# A minimum, not just "more than zero": deleting tests must not look green.
EXPECTED_TESTS=376
if (cd console && npm test --silent >/tmp/check-units.log 2>&1); then
  # Default discovery is version independent: no path argument that one Node
  # release reads as a module and another reads as a directory. A run that
  # discovers nothing must not look green.
  passed="$(grep -oE '^# pass [0-9]+' /tmp/check-units.log | tail -1 | awk '{print $3}')"
  failed="$(grep -oE '^# fail [0-9]+' /tmp/check-units.log | tail -1 | awk '{print $3}')"
  skipped="$(grep -oE '^# skipped [0-9]+' /tmp/check-units.log | tail -1 | awk '{print $3}')"
  if [[ "${passed:-0}" -lt "${EXPECTED_TESTS}" ]]; then
    bad "unit tests: only ${passed:-0} passed, expected at least ${EXPECTED_TESTS}"
    tail -20 /tmp/check-units.log | sed 's/^/       /'
  elif [[ "${failed:-0}" -ne 0 ]]; then
    bad "unit tests: ${failed} failed"
    tail -20 /tmp/check-units.log | sed 's/^/       /'
  elif [[ "${skipped:-0}" -ne 0 ]]; then
    bad "unit tests: ${skipped} skipped - a skipped test is an untested path"
  else
    ok "unit tests: pass ${passed} (floor ${EXPECTED_TESTS})"
  fi
else
  bad "the unit tests failed"
  tail -20 /tmp/check-units.log | sed 's/^/       /'
fi

step "Coverage"
if (cd console && npm run test:coverage --silent >/tmp/check-coverage.log 2>&1); then
  line="$(grep -E '^ℹ all files' /tmp/check-coverage.log | tail -1 || true)"
  ok "coverage thresholds: ${line:-passed}"
  if (cd console && node scripts/coverage-floors.mjs /tmp/check-coverage.log >/tmp/check-floors.log 2>&1); then
    ok "per-file coverage floors hold"
  else
    bad "a module fell below its own coverage floor"
    sed 's/^/       /' /tmp/check-floors.log
  fi
else
  bad "coverage fell below the threshold"
  grep -E 'coverage|all files|ERROR' /tmp/check-coverage.log | tail -20 | sed 's/^/       /'
fi

# --- types and build --------------------------------------------------------
step "The console's types and build"
if [[ -d console/node_modules ]]; then
  if (cd console && npx tsc --noEmit >/tmp/check-tsc.log 2>&1); then
    ok "tsc --noEmit"
  else
    bad "tsc --noEmit"
    tail -10 /tmp/check-tsc.log | sed 's/^/       /'
  fi
  if (cd console && npm run build >/tmp/check-build.log 2>&1); then
    ok "the UI builds"
  else
    bad "the UI build failed"
    tail -10 /tmp/check-build.log | sed 's/^/       /'
  fi
  # CI guards this too; a stale dist is a stale console in production. Without
  # a worktree there is nothing to compare against, and that is reported
  # rather than passed over.
  if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    if git diff --quiet -- console/dist; then
      ok "console/dist is current"
    else
      bad "console/dist is stale - run: make build && commit console/dist"
      git diff --stat -- console/dist | sed 's/^/       /'
    fi
  else
    skip "console/dist freshness needs a git worktree"
  fi

  # The service worker is cache-first, so a returning browser keeps the first
  # shell it cached until a NEW worker takes over - and a new worker only
  # exists when sw.js bytes change. The build stamps the cache name with the
  # UI hash to make every shell change a new worker; these two guards are the
  # difference between that and every visitor being frozen on the day they
  # first arrived.
  if grep -qF 'atum-console-${UI_HASH}' scripts/build-console.sh; then
    ok "the build stamps the service worker cache name"
  else
    bad "build-console.sh no longer stamps the service worker - browsers will keep the old shell"
  fi
  sw_rendered="$(sed "s|^const CACHE = .*|const CACHE = \"atum-console-checkstamp\";|" console/public/sw.js)"
  # node --check reads a file with a .js extension, not a pipe and not a
  # nameless temp file, so the render lands in a real one. A directory from
  # mktemp works on GNU and busybox alike; `--suffix` does not.
  sw_dir="$(mktemp -d)"
  sw_tmp="${sw_dir}/sw.js"
  printf '%s\n' "${sw_rendered}" > "${sw_tmp}"
  if [[ "${sw_rendered}" == *"atum-console-checkstamp"* ]] \
     && node --check "${sw_tmp}" 2>/dev/null; then
    ok "the sw.js CACHE line takes a stamp and stays valid javascript"
  else
    bad "sw.js's CACHE line did not take the stamp - a shell change would ship no new worker"
  fi
  rm -rf "${sw_dir}"
else
  skip "console/node_modules is absent (npm install in console/ to include this)"
fi

# --- the console's own module -------------------------------------------------
# A context key that is not in scope is a ReferenceError when the module loads,
# which no unit test can see - the tests pass their own context. This is the
# check that would have caught the crash-looping rollout.
step "The console starts"
if node "${SCRIPT_DIR}/check-ctx.mjs" "${REPO_ROOT}" >/tmp/check-ctx.log 2>&1; then
  ok "$(cat /tmp/check-ctx.log)"
else
  bad "a context key is not in scope - the console would fail to start"
  sed 's/^/       /' /tmp/check-ctx.log
fi
# The other half of the same bug: a lib function used but never imported. Both
# were ReferenceErrors at runtime, and both crash-looped a rollout while every
# unit test passed.
if node "${SCRIPT_DIR}/check-scope.mjs" "${REPO_ROOT}" >/tmp/check-scope.log 2>&1; then
  ok "$(cat /tmp/check-scope.log)"
else
  bad "a lib function is used but not imported - the console would fail at runtime"
  sed 's/^/       /' /tmp/check-scope.log
fi

# --- the manifests ----------------------------------------------------------
step "The manifests"
if python3 - <<'PY'
import json, sys, yaml

# Every placeholder the renderers know, with a value that is valid yaml.
instance_values = {
    "NAMESPACE": "atum", "NAME": "demo", "PASSWORD": "x", "MODEL": "",
    "PROVIDERS_BLOCK": "", "HOST": "code.demo.example.test",
    "INGRESS_CLASS": "traefik", "NODE_IMAGE": "node:26.13.0-alpine",
    "INSTANCE_IMAGE": "node:26.13.0-alpine", "BINARY_VERSION": "2.1.2",
    "CONFIG_HASH": "a", "PASSWORD_HASH": "b", "BASE_DOMAIN": "example.test",
    "CACHE_PVC": "cache", "EXPOSE": "false", "NODE_PORT": "31000",
    "SSH_NODE_PORT": "31001", "ATUM_EXPOSE": "false", "ATUM_SSH": "true",
    "HARNESS": "opencode",
    "HARNESS_VERSION": "", "HARNESS_MODEL": "", "HARNESS_CONFIG": "",
    "MEMORY_LIMIT": "4Gi", "SESSION_VOLUME": "          emptyDir: {}",
    "WORKSPACE_VOLUME": "          emptyDir:\n            sizeLimit: 2Gi",
    "ALLOWED_SECRETS": "",
    "CONSOLE_URL": "http://console.atum.svc.cluster.local",
    # Both switches, as createInstance renders them for a sandbox asking for
    # neither: the empty block is what a template with no memory must still
    # parse as valid json.
    "MCP_BLOCK": "", "MEMORY_SWITCH": "false", "ARCHIVE_SWITCH": "true",
}
console_values = {
    "NAMESPACE": "atum", "CONSOLE_NAME": "console", "CONSOLE_USER": "atum",
    "CONSOLE_PASSWORD": "x", "CONSOLE_PASSWORD_HASH": "a", "PAYLOAD_HASH": "b",
    "BASE_DOMAIN": "example.test", "INGRESS_CLASS": "traefik",
    "EXPOSE_CLASS": "traefik", "STORAGE_CLASS": "local-path",
    "NODE_IMAGE": "node:26.13.0-alpine", "INSTANCE_IMAGE": "", "NPM_REGISTRY": "https://registry.npmjs.org",
    "NODE_PORT_MIN": "31000", "NODE_PORT_MAX": "31099", "SSH_USER": "atum",
    "ATUM_EXPOSE": "false", "CONSOLE_VERSION": "0.0.0", "TEMPLATE_HASH": "c",
    "CONSOLE_SCHEME": "https",
    "RAG_PROVIDER": "arliai", "RAG_MODEL": "Qwen3-VL-Embedding-8B",
}
failures = []

def check(name, template, values, extra=None):
    out = template
    for k, v in values.items():
        out = out.replace("{{" + k + "}}", v)
    if extra:
        for k, v in extra.items():
            out = out.replace(k, v)
    # A comment may talk about placeholders; only real ones count.
    left = [
        line for line in out.splitlines()
        if "{{" in line and not line.lstrip().startswith("#")
    ]
    if left:
        failures.append(f"{name}: unresolved placeholder: {left[0].strip()}")
    try:
        docs = [d for d in yaml.safe_load_all(out) if d]
    except Exception as e:
        failures.append(f"{name}: does not parse: {e}")
        return
    print(f"  \033[1;32mok\033[0m   {name}: {len(docs)} documents")

check("instance/manifests.yaml", open("instance/manifests.yaml").read(), instance_values)
check("cluster/console.yaml", open("cluster/console.yaml").read(), console_values)

# The console runs untrusted-by-design agent code next door; its own container
# should still be immutable. This is what keeps "an immutable container root"
# honest, and it has to look at the rendered YAML because the template is full
# of placeholders.
rendered = open("cluster/console.yaml").read()
for k, v in console_values.items():
    rendered = rendered.replace("{{" + k + "}}", v)
docs_all = [d for d in yaml.safe_load_all(rendered) if d]
deploy = next((d for d in docs_all if d.get("kind") == "Deployment"), None)
if not deploy:
    failures.append("console.yaml: no Deployment")
else:
    container = next(
        c for c in deploy["spec"]["template"]["spec"]["containers"] if c["name"] == "console"
    )
    sc = container.get("securityContext") or {}
    if not sc.get("readOnlyRootFilesystem"):
        failures.append("console.yaml: readOnlyRootFilesystem is not set")
    if sc.get("allowPrivilegeEscalation") is not False:
        failures.append("console.yaml: allowPrivilegeEscalation is not false")
    if "ALL" not in (sc.get("capabilities", {}).get("drop") or []):
        failures.append("console.yaml: capabilities are not dropped")
    if not failures:
        print("  \033[1;32mok\033[0m   the console container is hardened")

# The three things a reviewer kept having to re-derive: one pod rule not two, a
# rollout that does not drop traffic, and an egress policy that does not let an
# instance talk to its siblings.
role = next((d for d in docs_all if d and d.get("kind") == "Role" and d["metadata"]["name"] == "console"), None)
if role:
    pod_rules = [
        r for r in role.get("rules", []) if r.get("resources") == ["pods"] and r.get("apiGroups") == [""]
    ]
    if len(pod_rules) != 1:
        failures.append(f"console.yaml: {len(pod_rules)} rules for pods, expected 1")
    elif not {"get", "list", "delete"} <= set(pod_rules[0].get("verbs", [])):
        failures.append("console.yaml: the pods rule lost get/list/delete")
    else:
        print("  \033[1;32mok\033[0m   the console's pod verbs are one rule")

console_deploy = next(
    (d for d in docs_all if d and d.get("kind") == "Deployment" and d["metadata"]["name"] == "console"),
    None,
)
if console_deploy:
    strategy = console_deploy["spec"].get("strategy") or {}
    roll = strategy.get("rollingUpdate") or {}
    if strategy.get("type") != "RollingUpdate" or roll.get("maxUnavailable") not in (0, "0"):
        failures.append("console.yaml: a rollout may drop the console off the air")
    else:
        print("  \033[1;32mok\033[0m   the console rolls without dropping traffic")

# base.yaml embeds whole files; substitute them with a one line stand in.
base = open("cluster/base.yaml").read()
for key in ("INSTALL_MJS", "FETCH_MJS", "BROKER_JS", "EXPOSE_MJS", "MEMORY_MCP_MJS", "INSTANCE_TEMPLATE"):
    base = "\n".join("    # embedded" if key in line else line for line in base.splitlines())
check("cluster/base.yaml", base, {"NAMESPACE": "atum", "STORAGE_CLASS": "local-path"})

# The egress policy must not hand an instance the whole namespace.
base_rendered = base
for k, v in {"NAMESPACE": "atum", "CONSOLE_NAME": "console", "STORAGE_CLASS": "local-path"}.items():
    base_rendered = base_rendered.replace("{{" + k + "}}", v)
policy = next(
    (d for d in yaml.safe_load_all(base_rendered) if d and d.get("kind") == "NetworkPolicy"),
    None,
)
if policy:
    for rule in (policy.get("spec") or {}).get("egress") or []:
        for target in rule.get("to") or []:
            ns = (target.get("namespaceSelector") or {}).get("matchLabels") or {}
            if ns.get("kubernetes.io/metadata.name") == "atum" and not target.get("podSelector"):
                failures.append(
                    "base.yaml: instance egress allows the whole namespace (instances can reach each other)"
                )
    if not failures:
        print("  \033[1;32mok\033[0m   instance egress is scoped to the console, not the namespace")


if failures:
    for f in failures:
        print("       " + f)
sys.exit(1 if failures else 0)
PY
then
  ok "every manifest renders and parses"
else
  bad "a manifest does not render or parse"
fi

# --- the pwa assets ---------------------------------------------------------
step "PWA assets"
for f in mark-light.png mark-dark.png favicon-16.png favicon-32.png favicon-16-dark.png favicon-32-dark.png icon-192.png icon-512.png icon-maskable-512.png apple-touch-icon.png; do
  [[ -f "console/public/${f}" ]] \
    && ok "console/public/${f} exists" || bad "console/public/${f} is missing"
done
grep -q 'icon-192.png=' scripts/build-console.sh \
  && grep -q 'mark-light.png=' scripts/build-console.sh \
  && grep -q 'mark-dark.png=' scripts/build-console.sh \
  && ok "the icons and theme marks are published with the console" \
  || bad "the icons or theme marks are not in the console payload"
# Every lib module must reach the pod. The build publishes them by directory;
# this proves the directory is what it reads, so a new file cannot be skipped.
if grep -q 'find "${CONSOLE_DIR}/lib" -maxdepth 1 -type f -name' scripts/build-console.sh; then
  ok "every console/lib module is published"
else
  bad "console/lib is published from a hand-written list - a new module can crash the pod"
fi
# A stale bundle is invisible: the pod keeps serving the old app.js. The deploy
# hash must cover every built asset, not just index.html.
if grep -q 'console/dist/\*\.js' scripts/deploy.sh \
  && grep -q 'console/dist/\*\.css' scripts/deploy.sh \
  && grep -q 'console/dist/index.html' scripts/deploy.sh; then
  ok "the console roll hash covers every built asset"
else
  bad "the console roll hash ignores a built asset - a new bundle may not reach the pod"
fi

# The same import graph the pod resolves. The ConfigMap is flat, so a relative
# import may name a sibling or any module in console/lib.
missing_imports=()
for source in console/server.js console/lib/*.js; do
  while IFS= read -r dep; do
    [[ -f "$(dirname "${source}")/${dep}" ]] && continue
    [[ -f "console/lib/${dep}" ]] && continue
    missing_imports+=("${source} -> ${dep}")
  done < <(grep -oE 'from "\./[^"]+"' "${source}" | sed -E 's/from "\.\///; s/"$//')
done
if [[ ${#missing_imports[@]} -eq 0 ]]; then
  ok "every relative import resolves inside the payload"
else
  bad "a relative import has no file: ${missing_imports[*]}"
fi
for f in app.js style.css TerminalPanel.js; do
  [[ -f "console/dist/${f}" ]] \
    && ok "console/dist/${f} exists" || bad "console/dist/${f} is missing"
done

# --- the remote mcp ---------------------------------------------------------
step "Remote MCP"
grep -q 'MCP_PATH' console/server.js \
  && ok "/mcp is routed before the console's own api" || bad "/mcp is not routed"
grep -q 'server/discover' console/lib/mcp.js \
  && ok "server/discover is implemented (a 2026-07-28 MUST)" || bad "server/discover is missing"
grep -q '2026-07-28' console/lib/mcp.js \
  && ok "the transport pins the 2026-07-28 revision" || bad "the revision is not stated"
grep -q 'ttlMs' console/lib/mcp.js && grep -q 'cacheScope' console/lib/mcp.js \
  && ok "list results carry ttlMs and cacheScope" || bad "the cacheable fields are missing"
grep -q 'Mcp-Name\|mcp-name' console/lib/mcp.js \
  && ok "the mirrored headers are validated" || bad "the header check is missing"
[[ -f console/lib/tools.js && -f console/lib/mcp.js ]] \
  && grep -q 'find "${CONSOLE_DIR}/lib"' scripts/build-console.sh \
  && ok "the MCP modules are inside the auto-published lib directory" \
  || bad "an MCP module is outside the published payload"
grep -q 'console/lib/tools.js' mcp/atum-mcp.mjs \
  && ok "stdio and http share one tool definition" || bad "the tool lists can drift"

# --- the tls wiring ---------------------------------------------------------
step "TLS wiring"
[[ -x scripts/tls.sh ]] \
  && ok "tls.sh bootstraps the CA and the leaf" || bad "scripts/tls.sh is missing or not executable"
grep -q "ATUM_CONSOLE_SCHEME" cluster/console.yaml \
  && ok "the console is told which scheme it serves" || bad "console.yaml has no ATUM_CONSOLE_SCHEME"
grep -q 'CONSOLE_SCHEME}://' console/server.js \
  && ok "the api reference follows the scheme" || bad "baseUrl is still hardcoded"
grep -q "NODE_EXTRA_CA_CERTS" scripts/mcp.sh \
  && ok "mcp.sh gives Node the console's CA" || bad "mcp.sh does not trust the CA"
grep -q "CONSOLE_TLS_SECRET" scripts/eval.sh \
  && ok "eval.sh knows about the certificate" || bad "eval.sh never checks tls"

# --- the documentation ------------------------------------------------------
step "Documentation"
if node scripts/docs/check.mjs >/tmp/check-docs.log 2>&1; then
  ok "$(tail -1 /tmp/check-docs.log)"
else
  bad "the documentation gate failed"
  sed 's/^/       /' /tmp/check-docs.log | head -20
fi
if node scripts/docs/diagrams.mjs check >/tmp/check-diagrams.log 2>&1; then
  ok "$(tail -1 /tmp/check-diagrams.log)"
else
  bad "a diagram source and its SVG are out of step"
  sed 's/^/       /' /tmp/check-diagrams.log | head -20
fi
if node scripts/docs/brand-assets.mjs check >/tmp/check-brand.log 2>&1; then
  ok "$(tail -1 /tmp/check-brand.log)"
else
  bad "a brand asset differs from its canonical raster source"
  sed 's/^/       /' /tmp/check-brand.log | head -20
fi

# --- nothing secret in the tree --------------------------------------------
step "No credentials in the tree"

# The patterns live in one place, so the self-test below can prove the scan
# still catches what it claims to. Extended regular expressions, no GNU-only
# extensions.
#
#   PEM_RE      a private key header.
#   KEY_RE      a token with a forge or provider prefix.
#   TUNNEL_RE   a bearer pairing link: a random host plus a secret code, which
#               is a credential for as long as the instance runs. The bare word
#               "opentunnel" and a documented `/auth/connect/` path with no
#               host are not credentials and stay allowed.
#   DOC_RE      a credential-shaped value under a credential-shaped key, or a
#               bare 36-hex string. The value class excludes `<` and `>`, and
#               the minimum length excludes `<generated>` and `sk-ant-...`, so
#               the obvious placeholders pass without an allowlist.
PEM_RE='-----BEGIN [A-Z ]*PRIVATE KEY-----'
KEY_RE='sk-or-v1-|sk-ant-[A-Za-z0-9_-]{20,}|atum_sk_|github_pat_|ghp_[A-Za-z0-9]{30,}|user_[A-Za-z0-9]{20,}'
TUNNEL_RE='https://[0-9a-z]{8,}\.[0-9a-z]{8,}\.opentunnel\.xyz/auth/connect/[A-Za-z0-9_-]{10,}'
DOC_RE='"(password|token|apiKey|secret)"[[:space:]]*:[[:space:]]*"[A-Za-z0-9._-]{20,}"|\b[0-9a-f]{36}\b'
ANY_RE="${PEM_RE}|${KEY_RE}|${TUNNEL_RE}|${DOC_RE}"

# Every file that would be published. The dependency tree and the generated UI
# are excluded by name, as are the two files that must contain the patterns
# themselves: this one, and eval.sh's assertion on a PEM header. With a
# worktree `git ls-files` is the list; without one it is the filesystem. Either
# way an empty list is a failure, so a missing `.git` cannot make the scan a
# no-op.
SCAN_EXCLUDE_RE='^(scripts/check\.sh|scripts/eval\.sh)$'

scan_files() {
  if command -v git >/dev/null 2>&1 && git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    # Tracked and untracked-but-not-ignored files, minus ones deleted in the
    # worktree. `git ls-files` alone lists a deleted path from the index and
    # makes the scanner report a read error for a file that is correctly gone;
    # it also misses a new file until it is staged, which is exactly when a
    # credential must not slip in.
    git ls-files -c -o --exclude-standard | while IFS= read -r f; do
      [[ -e "${f}" ]] && printf '%s\n' "${f}"
    done
  else
    find . -type f \
      -not -path './.git/*' \
      -not -path './console/node_modules/*' \
      -not -path './console/dist/*' | sed 's|^\./||'
  fi
}

scan_scope() {  # [path regex] [all]
  local files
  files="$(scan_files)" || return 2
  [[ -n "${files}" ]] || return 3
  if [[ "${2:-}" != "all" ]]; then
    files="$(printf '%s\n' "${files}" | grep -vE "${SCAN_EXCLUDE_RE}")" || return 3
  fi
  if [[ -n "${1:-}" ]]; then
    files="$(printf '%s\n' "${files}" | grep -E "$1")" || true
  fi
  [[ -n "${files}" ]] || return 3
  printf '%s\n' "${files}"
}

scan_run() {  # regex, label, [path regex], [all]
  local re="$1" label="$2" filter="${3:-}" scope="${4:-}" files f hit errors=0
  : >/tmp/check-scan.hits
  : >/tmp/check-scan.err
  if ! files="$(scan_scope "${filter}" "${scope}")"; then
    bad "${label}: no file list, so the scan cannot run"
    return 1
  fi
  while IFS= read -r f; do
    [[ -z "${f}" ]] && continue
    hit="$(grep -nHIE -e "${re}" "${f}" 2>>/tmp/check-scan.err)"
    case $? in
      0) printf '%s\n' "${hit}" >>/tmp/check-scan.hits ;;
      1) : ;;
      *) errors=$((errors + 1)) ;;
    esac
  done <<EOF
${files}
EOF
  if [[ -s /tmp/check-scan.hits ]]; then
    bad "${label}"
    head -5 /tmp/check-scan.hits | sed 's/^/       /'
    [[ "${errors}" -gt 0 ]] && printf '       (%s files could not be read)\n' "${errors}"
    return 1
  fi
  if [[ "${errors}" -gt 0 ]]; then
    bad "${label}: the scanner itself failed on ${errors} file(s)"
    head -3 /tmp/check-scan.err | sed 's/^/       /'
    return 1
  fi
  ok "${label} ($(printf '%s\n' "${files}" | wc -l | tr -d ' ') files)"
  return 0
}

scan_run "${PEM_RE}|${KEY_RE}" "no key, token or private key in the tree"
scan_run "${TUNNEL_RE}" "no live tunnel pairing link in the tree"
scan_run "${DOC_RE}" "no credential-shaped value in the documentation" '\.md$'

# --- the scan's own test -----------------------------------------------------
# A pattern that quietly stops matching is worse than no pattern: it reads as a
# pass. The bad values are assembled from pieces so this file can be scanned
# like any other, and the good values are the documentation that must survive.
step "The scan's own test"
selftest_bad=(
  '-----BEGIN OPENSSH '"PRIVATE KEY-----"
  'sk-or-v1-'"0123456789abcdef0123456789abcdef"
  'github_pat_'"11ABCDEFG0123456789_abcdefghijklmnopqrstuvwxyz"
  'https://0123456789abcdef.zyxwvutsrqponmlk.'"opentunnel"'.xyz/auth/connect/AbCdEfGhIjKlMnOpQrStUv'
  '"password": "correcthorsebatterystaple"'
  '0123456789abcdef'"0123456789abcdef0123"
)
selftest_good=(
  'The instance mounts it and launches it (opentunnel).'
  'const url = (output.match(/https:\/\/\S*opentunnel\S*/) || [])[0]'
  'https://console.example.com/healthz'
  '"url": "https://<tunnel-host>/auth/connect/<pairing-code>"'
  '"password": "<generated>"'
  '"apiKey": "broker"'
  '"apiKey": "sk-ant-..."'
  'BASE_DOMAIN=            # empty = auto-detect <node-ip>.nip.io'
)
selftest_failed=0
for value in "${selftest_bad[@]}"; do
  if ! printf '%s' "${value}" | grep -qE -e "${ANY_RE}"; then
    bad "the credential scan no longer catches a known-bad value"
    selftest_failed=1
  fi
done
for value in "${selftest_good[@]}"; do
  if printf '%s' "${value}" | grep -qE -e "${ANY_RE}"; then
    bad "the credential scan rejects legitimate documentation"
    printf '       %s\n' "${value}"
    selftest_failed=1
  fi
done
[[ "${selftest_failed}" -eq 0 ]] && ok "bad values are caught, placeholders and prose are not"

# --- publish audit -----------------------------------------------------------
# Identifiers that must not survive the move from a private deployment into a
# public repository - a forge and organisation, tailnet ranges, an operator's
# handle - are kept in a local list rather than in this file, so the gate can
# search for them without republishing them. One extended regex per line;
# `#` starts a comment. Set PUBLISH_AUDIT_LIST, or use the default path.
step "Publish audit"
audit_list="${PUBLISH_AUDIT_LIST:-${HOME}/.config/atum/publish-audit.list}"
if [[ ! -f "${audit_list}" ]]; then
  skip "no pattern list at ${audit_list} - set PUBLISH_AUDIT_LIST to run the publish audit"
else
  audit_n=0
  while IFS= read -r pattern; do
    [[ -z "${pattern}" || "${pattern}" == '#'* ]] && continue
    audit_n=$((audit_n + 1))
    # The window is the whole tree, this file included, and the label carries
    # an index rather than the pattern: a failing run prints the match, a
    # passing run does not print the identifier.
    scan_run "(${pattern})" "no private identifier (pattern ${audit_n})" '' all
  done < "${audit_list}"
  if [[ "${audit_n}" -eq 0 ]]; then
    bad "the publish audit list is empty: ${audit_list}"
  fi
fi

# --- shellcheck -------------------------------------------------------------
step "Shellcheck"
if command -v shellcheck >/dev/null 2>&1; then
  shellcheck_files=(install.sh atum scripts/*.sh)
  for f in opencode/*.sh; do [[ -e "${f}" ]] && shellcheck_files+=("${f}"); done
  if shellcheck -S warning "${shellcheck_files[@]}" >/tmp/check-shellcheck.log 2>&1; then
    ok "shellcheck is quiet (-S warning)"
  else
    bad "shellcheck found something"
    head -20 /tmp/check-shellcheck.log | sed 's/^/       /'
  fi
else
  skip "shellcheck is not installed"
fi

# --- report -----------------------------------------------------------------
step "Result"
printf '  %s passed, %s failed, %s skipped\n' "${PASS}" "${FAIL}" "${SKIP}"
[[ "${FAIL}" -eq 0 ]] || exit 1
