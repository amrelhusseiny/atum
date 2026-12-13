# Development

**Status:** Released in v2.0.0. Applies to `main`.

## Working on it

```bash
make check       # everything that can be checked without a cluster
make check-image # build and smoke the optional instance image (needs docker)
make eval        # the cluster suite, against a deployment you can reach
make             # the list
```

A deploy is a rolling update with `maxSurge: 1` and `maxUnavailable: 0`: the new
pod becomes Ready first, then the old one drains. Draining means `/healthz`
answers 503 so the ingress stops routing to it, the open shells are closed, and
only then does the listener stop. In development, two rollouts were exercised
with continuous requests and none failed; that is a one-off measurement, not a
promise about a different cluster. The console stays at **one replica** on purpose — terminals, the
login throttle and the audit ring are per-pod, so a second copy would answer 404
for a shell it did not open.

`make check` runs `scripts/check.sh`: shell and node syntax, the unit tests
(`console/test` — broker, providers, instances, installer, v1 and the pure
helpers), the coverage thresholds, the UI build, every manifest rendered and
parsed, a scan for credentials (with and without a Git worktree), and
shellcheck when it is installed. It is what CI runs on every push — no cluster
needed. `make check-image` is separate because it needs a Docker daemon; CI
runs it on amd64 and arm64.

The current `VERSION` is `2.0.0`. [Release](release.md) covers the tag and the
notes; `CONTRIBUTING.md` has the ground rules.
