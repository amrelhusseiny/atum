#!/usr/bin/env bash
#
# mutation-check.sh - prove the tests can fail.
#
# A green suite means nothing if its assertions are toothless. This applies a
# few deliberate breakages, one at a time, and fails if the tests still pass.
# Every file is restored with a trap, so an interrupted run cannot leave the
# tree mutated.
#
#   ./scripts/mutation-check.sh
#
set -uo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
cd "${REPO_ROOT}" || exit 1

ok()  { printf '  \033[1;32mok\033[0m   %s\n' "$*"; }
bad() { printf '  \033[1;31mfail\033[0m %s\n' "$*"; }
say() { printf '\n==> %s\n' "$*"; }

BACKUPS="$(mktemp -d)"
cleanup() {
  find "${BACKUPS}" -type f | while IFS= read -r backup; do
    target="${backup#"${BACKUPS}"/}"
    cp "${backup}" "${target}"
  done
  rm -rf "${BACKUPS}"
}
trap cleanup EXIT

# mutate <file> <search> <replace> <test glob> <label>
mutate() {
  local file="$1" search="$2" replace="$3" glob="$4" label="$5"
  local backup="${BACKUPS}/${file}"
  mkdir -p "$(dirname "${backup}")"
  cp "${file}" "${backup}"
  local status=0
  if ! python3 - "${file}" "${search}" "${replace}" <<'PY'
import sys
from pathlib import Path
path, search, replace = sys.argv[1], sys.argv[2], sys.argv[3]
text = Path(path).read_text()
if search not in text:
    raise SystemExit(f"mutation target not found in {path}: {search!r}")
Path(path).write_text(text.replace(search, replace, 1))
PY
  then
    bad "${label}: the mutation could not be applied - the search text moved"
    cp "${backup}" "${file}"
    FAILED=1
    return 0
  fi
  (cd console && node --test ${glob} >/dev/null 2>&1) || status=1
  cp "${backup}" "${file}"
  if [[ "${status}" -ne 0 ]]; then
    ok "${label}: the tests caught it"
  else
    bad "${label}: the tests still passed with the breakage in place"
    FAILED=1
  fi
}

FAILED=0

say "Mutation checks"
mutate console/lib/instances.js \
  'OPENCODE_SSH: ssh === false ? "false" : "true",' \
  'OPENCODE_SSH: "true",' \
  'test/instances.test.js' \
  "the ssh flag is ignored"

mutate console/lib/auth.js \
  'if (expires < Math.floor(now / 1000)) return false;' \
  'if (false) return false;' \
  'test/auth.test.js' \
  "an expired session is accepted"

mutate console/lib/metrics.js \
  'if (cached && at - cachedAt < TTL_MS) return cached;' \
  'if (false) return cached;' \
  'test/core.test.js' \
  "the metrics cache is bypassed"

mutate console/lib/core.js \
  'const compress = payload.length >= 1024 && acceptsGzip;' \
  'const compress = false;' \
  'test/core.test.js' \
  "gzip is disabled"

mutate console/lib/login.js \
  'if (!throttle.allowed(client)) {' \
  'if (false) {' \
  'test/login.test.js' \
  "the login throttle is removed"

mutate console/lib/auth.js \
  'if (/^\/[A-Za-z0-9_-]+\.(?:js|css)$/.test(pathname)) return true;' \
  '' \
  'test/static.test.js' \
  "the js/css shell is not public"

mutate console/lib/hibernate.js \
  'if (!volume?.persistentVolumeClaim?.claimName) missing.push(name);' \
  '' \
  'test/hibernate.test.js' \
  "hibernate allows a pod-only volume"

mutate console/lib/hibernate.js \
  'if ((meta.annotations || {})[HIBERNATED] === "true") return true;' \
  'if (false) return true;' \
  'test/hibernate.test.js' \
  "the hibernate annotation is ignored"

mutate console/lib/instances.js \
  'if (await instanceIsAsleep(name, { read })) throw asleepError(name);' \
  '' \
  'test/hibernate.test.js' \
  "the asleep guard is removed"

mutate console/lib/workspace-path.js \
  'if (segment === "..") {' \
  'if (false) {' \
  'test/workspace-path.test.js' \
  "a workspace path may climb out"

mutate console/lib/providers.js \
  'const unknown = ids.filter((id) => !known[id]);' \
  'const unknown = [];' \
  'test/providers.test.js' \
  "an unknown provider is skipped again"

mutate console/lib/instances.js \
  'const volumes = deployment?.spec?.template?.spec?.volumes || [];' \
  'const volumes = [];' \
  'test/duplicate.test.js' \
  "a duplicate forgets the storage mode"

mutate installer/install.mjs \
  'const protectedVersions = new Set([target, ...keep].filter(Boolean));' \
  'const protectedVersions = new Set(keep.filter(Boolean));' \
  'test/installer.test.js' \
  "the cache prunes the version it just seeded"

say "Result"
if [[ "${FAILED}" -eq 0 ]]; then
  ok "every mutation was caught"
  exit 0
fi
bad "a mutation survived - an assertion is too weak"
exit 1
