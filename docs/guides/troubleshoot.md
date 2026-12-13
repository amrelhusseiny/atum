# Troubleshoot a deployment

**Status:** Released in v2.0.0. Applies to `main`.

## Work from the outside in

A request crosses four layers. Find the first one that fails instead of
guessing at the last:

| Layer | Check | A healthy answer |
|---|---|---|
| DNS and ingress | `curl -sS -o /dev/null -w '%{http_code}\n' http://console.<domain>/healthz` | `200` |
| Console | `kubectl -n opencode-sandbox get deploy,po` | console `1/1`, pod `Running` |
| Instance | `oc list` and the Instances page | `ready`, or a visible reason |
| App in the instance | `oc ports <name>` and the app URL | the app answers |

`/healthz` is public and answers `200` as soon as the process can serve;
`/livez` is liveness only. A `503` with `{"ok":false,"draining":true}` is a
console that is shutting down for a rollout, not a crash: wait for the new pod.

The console's own log is the first place to look for anything it did:

```bash
kubectl -n opencode-sandbox logs deploy/console -c console --tail=100
kubectl -n opencode-sandbox get events --sort-by=.lastTimestamp | tail -20
```

The commands here use the default `CONSOLE_NAME=console` and namespace. Take
both from `config.env`; `deploy/<name>` and `<name>-auth` change with it.

## The console does not answer

| Symptom | Likely cause | What to check |
|---|---|---|
| `Could not resolve host` | the hostname is not the one in `config.env` | `grep '^BASE_DOMAIN=' config.env`; the Ingress host |
| connection refused | nothing is publishing port 80/443 | the ingress controller, or the k3d load balancer on the Docker path |
| `404` from the ingress | the Host header matches no Ingress rule | `kubectl -n opencode-sandbox get ingress console -o yaml` |
| `502` or `503` with a running pod | the Service has no ready endpoint | `kubectl -n opencode-sandbox get endpoints console`; `rollout status` |
| a TLS warning | the console is on plain HTTP, or uses a private CA | `CONSOLE_TLS_SECRET`; `CURL_CA_BUNDLE` in the CLI |
| the pod is `CrashLoopBackOff` | a startup failure | `kubectl describe pod`; `kubectl logs ... --previous` |

`kubectl rollout status deploy/console --timeout=120s` is the concise answer to
"is it still rolling?". A rollout that never completes on a multi-node cluster
is usually the `ReadWriteOnce` memory PVC: the replacement pod is scheduled to
another node and waits for a volume that is still attached to the old one.

For a private CA, `oc` has no CA flag of its own; point curl at the certificate:

```bash
CURL_CA_BUNDLE=$HOME/.opencode-sandbox-ca.crt ./oc list
```

## You cannot sign in

The installer prints one login. It is the break-glass administrator, not a user
in the Access list. `./scripts/console-password.sh` prints it again from the
`<console>-auth` Secret (`console-auth` with the default name), and `--random`
sets a new one.

| Symptom | Meaning | Recovery |
|---|---|---|
| `401 invalid username or password` | wrong credential, or a disabled user | try the break-glass login; check **Access** |
| `429 too many login attempts` | five failures in a minute from this client | wait a minute; the throttle is per client |
| The password works over Basic but not in the browser | a stale session cookie, or the account was disabled | sign out, sign in again |
| Basic works for normal routes, token creation is refused | token management accepts the break-glass Basic account or a signed-in admin, not a stored account's Basic; with `CONSOLE_PASSWORD` unset the break-glass door is closed too | sign in to the console as an admin, or restore `<console>-auth` |
| You are the last admin and cannot demote yourself | the last-admin guard | promote another admin first; that is deliberate |

Sessions last 30 days. Changing a person's password ends that person's sessions
and leaves everyone else's alone. Disabling an account takes effect on its next
request, because the console re-reads the user record instead of trusting the
cookie until it expires.

The break-glass account is separate from the user store, always admin, and
cannot be removed. If the user store is damaged, sign in with it and repair
**Access**; if `<console>-auth` itself is lost, set a new password with
`./scripts/console-password.sh <new-password>`.

## An instance never becomes ready

The Instances page reports a state and a reason, not only a row of numbers:
`starting`, `down`, `crashloop`, `degraded`, `asleep` or `ok`. `oc list` is
coarser — `ready`, `starting` or `asleep` — so ask for the diagnosis directly:

```bash
./oc state | jq '.instances[] | select(.name == "demo") |
  {health, phase, readyReplicas, restarts, lastCrash, memoryUsed, memoryLimit}'
```

| Health | What it means | First check |
|---|---|---|
| `starting` | less than 90 seconds old, or the pod is `Pending` | wait; then `kubectl describe pod` |
| `down` | no ready replica | `kubectl describe pod` and the events |
| `crashloop` | the container restarts repeatedly | `kubectl logs ... --previous`; `lastCrash.reason` |
| `degraded` | ready, but it crashed or restarted at least once | `lastCrash`; memory limit |
| `asleep` | hibernated on purpose | `oc wake demo` |

`oc logs demo` returns the container's stdout/stderr — startup, crashes and
server lines, not the prompt transcript.

### Pending

```bash
kubectl -n opencode-sandbox describe pod -l app.kubernetes.io/instance=demo
kubectl -n opencode-sandbox get pvc
```

- **A persistent instance with no default StorageClass** stays `Pending`. The
  event says `no persistent volumes available` or `storageclass not found`.
  Install a default class, or create the instance without `--persistent`.
- **`FailedScheduling`** means no node has the requested cpu or memory. The
  instance requests 250m/512Mi; `--memory` changes the container limit
  (default 4Gi), not that request. Free capacity on a node, or change the
  template's requests.
- **`ImagePullBackOff`** is the instance image (`NODE_IMAGE`/`INSTANCE_IMAGE`),
  not the OpenCode binary. Check the tag and the cluster's registry access.

### CrashLoopBackOff or OOMKilled

`lastCrash.reason: OOMKilled` means the agent, or a build it ran, crossed the
container's memory limit and the kernel killed the whole container. The server
dies with it. There is no resize route: create a replacement with a larger
`--memory`, and use `--persistent` if the workspace must survive.

```bash
kubectl -n opencode-sandbox logs deploy/opencode-demo -c opencode --previous --tail=100
kubectl -n opencode-sandbox logs deploy/opencode-demo -c broker --tail=100
```

The `broker` container's log is where a refused provider request or a secret
policy error appears; it is not in the `opencode` log.

### The first create is slow

The first instance on a node seeds the OpenCode binary into the shared cache
from `NPM_REGISTRY`. That is a one-time download, and later instances reuse it.
A create that never finishes, or a pod that fails to start with a missing
binary, is usually an air-gapped cluster that cannot reach the registry. Point
`NPM_REGISTRY` at a mirror and redeploy; do not delete the cache PVC while
instances are running.

If the seeder job is `Pending` rather than pulling, the cache claim is unbound —
usually no default StorageClass. Give the namespace one, or set `STORAGE_CLASS`
in `config.env` and redeploy. The console waits 15 minutes for the seeder before
it reports a timeout.

## A prompt fails

| Answer | Meaning | Fix |
|---|---|---|
| `400 provider and model are required` | the call omitted one of them | `GET /api/v1/models`; for the quickstart free model use `opencode`/`big-pickle` |
| `409 ... has no provider ...; it carries ...` | the instance does not carry that provider | use a carried provider, or create a new instance with it |
| `401 a bearer token is required` | a session cookie or Basic auth was sent to `/api/v1` | send `Authorization: Bearer oc_...` |
| `403` with a capability | the token's role may not prompt | mint a token with role `agent` or `operator` |
| `status: "timeout"` | the wait expired; the work may still be running | raise `timeoutSeconds` (max 3600) and read the transcript |
| `status: "error"` with `finish` | the agent stopped with an error | read `error`, then the session's messages |
| no assistant text | the agent produced no message | read the transcript; the session may still be running |

The prompt's `provider` and `model` are both required. The provider must be one
the instance carries; the model is only required to be non-empty. Neither
**changes the model for the call**: the agent runs the model written into the
instance at creation. Two different models need two instances. This is a current
limitation, not a permission problem.

Provider failures are reported by the broker and passed through the prompt:

- **`provider 'x' has no usable secret`** — the key was removed from the secret
  store, or the instance was created before the provider had one. Re-add the
  key; if the instance's configuration does not list the provider, create a new
  instance.
- **`upstream request failed`** — the provider endpoint is unreachable from the
  cluster (DNS, egress, or a private endpoint).
- **`upstream redirect refused`** — the endpoint answered with a redirect; use
  the final base URL.
- **`401`/`403` from the provider** — the key expired or the endpoint wants a
  different header. Use **Test connection** on the Providers tab.
- **`429`** — the provider is rate-limiting. Retry later or use another model.

The broker reloads the secret store about every five seconds. A rotated key
reaches a running instance without a restart; a new *provider* does not change
an existing instance's model list.

## A published app returns 502

Nothing answering means the app is not listening on an address an Ingress can
reach. Look inside the instance:

```bash
oc logs demo | tail -20
kubectl -n opencode-sandbox exec deploy/opencode-demo -c opencode -- netstat -tlnp
```

A fresh instance listens on **22** (sshd, when enabled), **4096** (the agent
server), and **127.0.0.1:8081** (the secret broker, loopback only). If your app
is not among them it is not running: start it from **Shell**, or ask the agent.

An app bound to `127.0.0.1` inside the container is **not** reachable from a
host: an Ingress reaches the pod's address, not its loopback. That is what a 502
usually means, and the fix is to listen on `0.0.0.0`:

```bash
python3 -m http.server 4321 --bind 0.0.0.0
./oc expose demo 4321 --name blog
./oc ports demo
```

A `404` instead of a `502` is a routing problem: the host is not the one the
console published, or the port was never exposed. A `200` with the wrong page is
the app's own routing (a base path or a dev server's host check), not the
Ingress.

The published ports live in a ClusterIP Service per instance
(`opencode-demo-web`). ClusterIP is on purpose: a NodePort Service would put the
app on the node's address, outside the console's password. The platform's own
ports — 22, 4096 and 8081 — cannot be published at all; the broker has no
inbound authentication and can substitute secret values, so it must never be
reachable this way.

## SSH or the Shell will not connect

| Symptom | Likely cause | What to do |
|---|---|---|
| `oc ssh` says the instance is not running | it is hibernated or still starting | `oc list`; `oc wake` a persistent instance |
| `Permission denied (publickey)` | the certificate endpoint is unavailable and the static key is not configured | `oc key demo`, then `ssh -i`; or use **Shell** |
| `Connection refused` on the SSH port | the instance was created with `ssh: false`, or sshd did not start | use **Shell**; SSH cannot be enabled after creation |
| host key changed | the instance was re-created under the same name, or its SSH key Secret was replaced | `ssh-keygen -R '[code.demo.example.com]:31002'`, then reconnect |
| the browser Shell stays blank | a blocked websocket/SSE path, or a role without `instances:shell` | sign in as operator; check the browser network panel and the console log |

`oc ssh` asks the console for a ten-minute certificate; the private key lives in
a temporary directory and is removed when ssh exits. The fallback is the static
key from `oc key`, which is a long-lived credential for one disposable
container. The console's **Shell** button does not need either: it relays the
instance's own PTY over the console session.

## Memory search fails

`GET /api/v1/rag/status` (Bearer token) reports both the store and the
embedding target. Read `embedding` first:

```json
{"embedding":{"ok":false,"provider":"arliai","model":"Qwen3-VL-Embedding-8B",
  "error":"..."}}
```

- **`401 a bearer token is required`** — the call used `-u` against `/api/v1`.
  Send a bearer token, or use `/api/rag/*` with Basic.
- **`embedding.ok: false`** — `RAG_PROVIDER` does not name a configured
  provider, its key is missing, or the endpoint is unreachable. Add the provider
  and key, then retry; the store itself still answers literal searches.
- **`409 version_conflict`** — an `ifVersion` write raced another writer. Read
  the document, reapply the change to the current version.
- **`413` or a size error** — a document is over 256 KiB. Split it.
- **Import refused for vectors** — the snapshot was made with a different
  `RAG_PROVIDER`, `RAG_MODEL` or dimensions. Use `allowModelMismatch=1` only if
  the text matters and the vectors may be recomputed.
- **A literal search works, a semantic one does not** — the embedding provider
  is the difference; the documents are present.

## The session archive is empty or behind

The archive syncs from each running instance over its event stream and falls
back to polling, with a reconcile about once a minute. A new instance has
nothing to archive until it has a session; a hibernated instance is not polled.
`POST /api/v1/history/sync` (operator or admin) asks for a sync now.

- **One instance missing** — check its archive switch; a create can disable it.
- **Destroyed instance still listed** — that is by design; its rows carry
  `sourceDeleted`.
- **Search returns `400`** — `q` is required, and a date that cannot be parsed
  is refused rather than ignored.
- **Restored archive refuses** — its schema is newer than this console. Restore
  the matching console version or the older snapshot; do not edit the database.
- **Store size is growing** — the archive keeps transcripts; export and prune
  with your own retention tooling. The console has no automatic retention job.

## CPU and RAM read zero

The figures are the last sample from metrics-server, refreshed about every 15
seconds. Without metrics-server the console shows `0`, and nothing else breaks.
Check:

```bash
kubectl top pods -n opencode-sandbox
kubectl -n kube-system get deploy metrics-server
```

A single `0` right after creation is the first sample not having arrived yet;
it is not a failure.

## The store or the disk is full

Both stores are files on the `<console>-memory` PVC (2Gi by default). An import
also needs room in the console pod's `/tmp` for one decompressed copy.

```bash
CONSOLE_NAME="${CONSOLE_NAME:-console}"
kubectl -n opencode-sandbox get pvc "${CONSOLE_NAME}-memory"
kubectl -n opencode-sandbox exec deploy/"${CONSOLE_NAME}" -c console -- \
  df -h /var/lib/opencode-console /tmp
```

Export the store, then enlarge the PVC if the StorageClass allows expansion, or
recreate it with a larger claim. Do not delete `rag.db` or `sessions.db` to
reclaim space; export, restore what you need, and keep the snapshot.

## An upgrade failed

An instance upgrade that does not become ready within 60 seconds (the default;
the API accepts up to 300) is put back on the previous version and the request
fails with `502 upgrade_failed`. Check
`oc versions`, then read the pod log for why the new version could not start:

```bash
./oc versions
./oc logs demo | tail -100
kubectl -n opencode-sandbox rollout status deploy/opencode-demo --timeout=60s
```

If the automatic restore also failed, the command says so. Put it back
explicitly with `./oc upgrade demo <previous-version>`; a downgrade is allowed
and is the rollback path. A hibernated instance is refused with `409`; wake it
first. A disposable instance's workspace is in its pod, so an upgrade that
replaces the pod is not a way to preserve files.

A console upgrade is a redeploy of a checkout, not an image pull. If the new
console does not answer, deploy the previous tag with `build-console.sh` and
`deploy.sh`; do not `kubectl rollout undo` the Deployment, because the code and
UI live in ConfigMaps and the pod template carries their hashes. A store written
by a newer schema may not be readable by the older console: restore the matching
snapshot.

## Logs and diagnostics to collect

```bash
# console
kubectl -n opencode-sandbox get deploy,po,svc,ingress,pvc
kubectl -n opencode-sandbox logs deploy/console -c console --tail=200
kubectl -n opencode-sandbox describe deploy/console

# one instance
kubectl -n opencode-sandbox describe pod -l app.kubernetes.io/instance=demo
kubectl -n opencode-sandbox logs deploy/opencode-demo -c opencode --tail=200
kubectl -n opencode-sandbox logs deploy/opencode-demo -c broker --tail=200

# the console's answer
./oc state
./oc versions
curl -s http://console.<domain>/healthz
```

`/api/audit` and **Audit** record who did what, including a failed upgrade and a
token revocation. The audit trail does not contain prompt text or secret values.

Do not paste a `Secret` manifest, a token, or a provider key into an issue. A
`kubectl describe` of a pod is safe; `kubectl get secret -o yaml` is not.
