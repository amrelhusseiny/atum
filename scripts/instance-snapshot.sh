#!/usr/bin/env bash
#
# instance-snapshot.sh - the identity of every instance, as bytes.
#
# The hibernate and storage work must not touch a single existing sandbox. This
# records the objects that would change if it did, so a before/after comparison
# proves it rather than trusting the changelog.
#
#   ./scripts/instance-snapshot.sh > /tmp/before.json
#   ./scripts/deploy.sh
#   ./scripts/instance-snapshot.sh > /tmp/after.json
#   diff /tmp/before.json /tmp/after.json
#
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
cd "${REPO_ROOT}" || exit 1
[[ -f config.env ]] || { echo "no config.env" >&2; exit 2; }
# shellcheck disable=SC1091
source config.env
NAMESPACE="${NAMESPACE:-opencode-sandbox}"

# Deployment spec minus the fields the API server rewrites by itself.
kubectl -n "${NAMESPACE}" get deployments \
  -l app.kubernetes.io/name=opencode -o json 2>/dev/null \
| python3 -c '
import json, sys, hashlib
items = json.load(sys.stdin).get("items") or []
out = []
for d in sorted(items, key=lambda x: x["metadata"]["name"]):
    spec = d.get("spec") or {}
    # The pod template and replicas are what a render or a scale would change.
    body = json.dumps({
        "replicas": spec.get("replicas"),
        "template": spec.get("template"),
        "strategy": spec.get("strategy"),
    }, sort_keys=True)
    out.append({
        "name": d["metadata"]["name"],
        "replicas": spec.get("replicas"),
        "annotations": d["metadata"].get("annotations") or {},
        "templateHash": hashlib.sha256(body.encode()).hexdigest()[:32],
    })
print(json.dumps(out, indent=2, sort_keys=True))
'

echo "---"
kubectl -n "${NAMESPACE}" get pvc -o json 2>/dev/null \
| python3 -c '
import json, sys
items = json.load(sys.stdin).get("items") or []
out = [{
    "name": p["metadata"]["name"],
    "phase": p.get("status", {}).get("phase"),
    "volume": p.get("spec", {}).get("volumeName"),
    "storage": (p.get("spec", {}).get("resources", {}).get("requests") or {}).get("storage"),
} for p in sorted(items, key=lambda x: x["metadata"]["name"])]
print(json.dumps(out, indent=2, sort_keys=True))
'

echo "---"
kubectl -n "${NAMESPACE}" get pods -l app.kubernetes.io/name=opencode -o json 2>/dev/null \
| python3 -c '
import json, sys
items = json.load(sys.stdin).get("items") or []
out = [{
    "name": p["metadata"]["name"],
    "image": (p.get("spec", {}).get("containers") or [{}])[0].get("image"),
    "start": p.get("status", {}).get("startTime"),
    "restarts": sum(c.get("restartCount", 0)
                    for c in p.get("status", {}).get("containerStatuses") or []),
} for p in sorted(items, key=lambda x: x["metadata"]["name"])]
print(json.dumps(out, indent=2, sort_keys=True))
'
