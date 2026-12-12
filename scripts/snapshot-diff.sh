#!/usr/bin/env bash
#
# snapshot-diff.sh - did a change touch an existing sandbox?
#
#   ./scripts/snapshot-diff.sh <before.json> <after.json> [--allow <name> ...]
#
# Compares two instance-snapshot.sh outputs. Any difference is a failure unless
# the instance is named after --allow. This is the guard for work that is
# supposed to be additive: rebuilds, template edits, new defaults.
set -uo pipefail

BEFORE="${1:-}"
AFTER="${2:-}"
shift 2 2>/dev/null || true

ALLOW=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --allow) ALLOW+=("${2:-}"); shift 2 ;;
    *) echo "unknown option '$1'" >&2; exit 2 ;;
  esac
done

[[ -f "${BEFORE}" && -f "${AFTER}" ]] || {
  echo "usage: $(basename "$0") <before.json> <after.json> [--allow <name> ...]" >&2
  exit 2
}

python3 - "${BEFORE}" "${AFTER}" "${ALLOW[@]}" <<'PY'
import json, sys

before_path, after_path = sys.argv[1], sys.argv[2]
allowed = {name.removeprefix("opencode-") for name in sys.argv[3:]}


def sections(path):
    parts = open(path).read().split("---")
    return [json.loads(p) if p.strip() else [] for p in parts]


b = sections(before_path)
a = sections(after_path)
if len(b) != len(a):
    print("the snapshot has a different shape")
    sys.exit(1)

labels = ["deployments", "pvcs", "pods"]
failed = False
for label, before, after in zip(labels, b, a):
    bmap = {item["name"]: item for item in before}
    amap = {item["name"]: item for item in after}
    for name in sorted(set(bmap) | set(amap)):
        short = name.removeprefix("opencode-")
        if label == "deployments":
            short = short
        if short in allowed:
            continue
        if name not in bmap:
            print(f"  new {label}: {name}")
            failed = True
        elif name not in amap:
            print(f"  removed {label}: {name}")
            failed = True
        elif bmap[name] != amap[name]:
            print(f"  changed {label}: {name}")
            for key in sorted(set(bmap[name]) | set(amap[name])):
                if bmap[name].get(key) != amap[name].get(key):
                    print(f"    {key}: {bmap[name].get(key)!r} -> {amap[name].get(key)!r}")
            failed = True

if failed:
    print("an existing sandbox changed")
    sys.exit(1)
print("no existing sandbox changed")
PY
