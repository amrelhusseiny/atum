# OpenCode Sandbox

Disposable **OpenCode V2** agent servers — on a Kubernetes cluster, or on
Docker — with a purpose-built web console to start, monitor and destroy them.

- **Fast** — an instance is live in about **5 seconds**, and its OpenCode binary
  comes from a shared, version-keyed cache.
- **Fully integrated** — every instance is an OpenCode server: its
  own UI, its own API, sessions, files, a shell. The `build` agent runs with
  every tool allowed, so a prompt can run unattended.
- **Disposable** — every volume is an `emptyDir`. Delete the pod and the
  sessions, the database and the workspace are gone. An instance that is
  meant to keep its work can ask for volumes of its own.
- **Configured** — a provider's key stays in the broker, so the agent talks to
  the endpoint through a loopback proxy from the first prompt. Replace the key
  in the console and the next container carries the new one. Named secrets go
  through the same broker allowlist, so they never enter a container at all.
- **Portable** — no machine specific anything. Point it at another cluster,
  or at Docker, and it works.
- **An API and an MCP server** — tokens, one call to run a prompt and read the
  answer, and fourteen MCP tools so an agent can drive it.

### What you get

| | |
|---|---|
| **Instances** | disposable OpenCode servers, one command each, live in seconds |
| **Console** | a dashboard: create, open, shell, files, logs, hosts, secrets, providers |
| **Hosts** | one subdomain per app an agent serves, on your own browser |
| **SSH** | a ten-minute certificate by default; a key or a one-file script when you need one |
| **Providers** | OpenAI-compatible endpoints with the model list read from the endpoint |
| **API** | `/api/v1`, bearer tokens, a spec, and a job in one call |
| **MCP** | the console's tools over stdio or HTTP, so an agent can discover models and drive instances |
| **Usage** | tokens, cost and sessions from the archive plus live instances, in a time window |
| **History** | every archived transcript, searchable and readable — including from a destroyed sandbox |
| **Disposable** | delete the container and its sessions, files and hosts are gone |

---

## Quick start

On a machine with a cluster, one command does all of it:

```bash
./install.sh
```

It looks at the machine, checks what it needs, prints the plan, installs, and
then proves the console answers. It is safe to run again: it updates, it never
deletes an instance.

```bash
./install.sh --check        # look only: what is here, what is missing, why
./install.sh --dry-run      # the plan, nothing changed
./install.sh --yes          # no questions
```

No cluster? Docker is enough:

```bash
./install.sh --backend docker
```

That installs [k3d](https://k3d.io) and puts a private single-node cluster
inside Docker, then installs the same stack into it. Everything works the same
— instances, hosts, ssh, files, shell — because it is the same product; the
whole thing is disposable with `k3d cluster delete opencode`.

> Running instances as plain Docker containers, without Kubernetes inside,
> would be a second implementation of the product: its own storage,
> provisioning and routing. It is not built. k3d is the honest shortcut.

Useful flags:

| Flag | Does |
|---|---|
| `--backend k8s\|docker` | where the instances run (default: detected) |
| `--domain <domain>` | the base domain for hostnames |
| `--redetect-domain` | ignore `config.env` and derive the domain again |
| `--namespace <name>` | the k8s namespace (default `opencode-sandbox`) |
| `--console-user` / `--console-password` | the console's login |
| `--no-build` | use the committed UI instead of building it |

`config.env` is written by the installer and **is not in the repository** —
it describes one cluster, and a repo pulled elsewhere must not inherit its
address. `config.env.example` shows the shape.

### Speed

Measured on a single-node k3s cluster, ten instances:

| | before | now |
|---|---|---|
| the page, first load | 805 KB uncompressed, no caching | **227 KB gzipped, ETag** |
| the page, repeat load | 805 KB again | **304, nothing** |
| a refresh (⟳) | 348 ms of cluster calls | **~28 ms** |
| a deploy where nothing changed | re-sent the payload | **~2 s, nothing sent** |

What did it: the UI is sent as the gzip the ConfigMap already holds, with an
ETag; `/api/state` asks the cluster once per *kind* instead of once per
instance and no longer probes each pod for its version; the ssh config is
written when the set changes, not on every read; the payload ConfigMap is only
sent when its bytes change.

### Working on it

```bash
make check       # everything that can be checked without a cluster
make check-image # build and smoke the optional instance image (needs docker)
make eval        # the cluster suite, against a deployment you can reach
make             # the list
```

A deploy is a rolling update with `maxSurge: 1` and `maxUnavailable: 0`: the new
pod becomes Ready first, then the old one drains. Draining means `/healthz`
answers 503 so the ingress stops routing to it, the open shells are closed, and
only then does the listener stop. Measured at 270/270 successful requests across
two rollouts. The console stays at **one replica** on purpose — terminals, the
login throttle and the audit ring are per-pod, so a second copy would answer 404
for a shell it did not open.

`make check` runs `scripts/check.sh`: shell and node syntax, the unit tests
(`console/test` — broker, providers, instances, installer, v1 and the pure
helpers), the coverage thresholds, the UI build, every manifest rendered and
parsed, a scan for credentials (with and without a Git worktree), and
shellcheck when it is installed. It is what CI runs on every push — no cluster
needed. `make check-image` is separate because it needs a Docker daemon; CI
runs it on amd64 and arm64.

The current version is `2.0.0` (tag `v2.0.0`). A release is `make release`: it
tags `v$(cat VERSION)` and the workflow builds the UI, checks it matches the
tag, takes the notes from `CHANGELOG.md`, and publishes a tarball.
`CONTRIBUTING.md` has the ground rules.

### The API

The console's UI talks to `/api/*`. **`/api/v1` is the public contract** — bearer
tokens, stable shapes, and a whole job in one call. Its spec is
`GET /api/v1/openapi.json`.

```bash
# a token, minted with the console password (shown once)
TOKEN=$(curl -s -u "$CONSOLE_USER:$PASSWORD" -X POST \
  -H 'content-type: application/json' -d '{"name":"ci","scopes":["read","write"]}' \
  http://console.<domain>/api/v1/tokens | jq -r .token)

# create, run a prompt in build mode, read the answer
# Both calls require the pair; GET /api/v1/models lists what has a key.
curl -s -H "authorization: Bearer $TOKEN" -X POST \
  -H 'content-type: application/json' \
  -d '{"name":"exp-1","model":"deepseek/deepseek-v4-flash","provider":"commandcode","waitSeconds":30}' \
  http://console.<domain>/api/v1/instances

curl -s -H "authorization: Bearer $TOKEN" -X POST \
  -H 'content-type: application/json' \
  -d '{"text":"run the tests and report","provider":"commandcode","model":"deepseek/deepseek-v4-flash","agent":"build","wait":true,"timeoutSeconds":900}' \
  http://console.<domain>/api/v1/instances/exp-1/prompt
```

`GET /api/v1/models` is the discovery call: it returns only providers with a
key on file, their models, and the two agent modes. Create and prompt both
require `provider` and `model`; a prompt whose pair does not match the
instance is refused with `409`, so a caller cannot silently use another model.
`agent` is `build` (may change files) or `plan` (reads and proposes only).

The `build` agent runs with every tool allowed, so there is no permission
prompt to answer; pass `format` for validated JSON back
(`{"type":"json_schema","schema":{…}}`). Tokens are named and scoped, hashed at
rest, and a token cannot mint another — that needs the console password.
Add `"ttlSeconds":86400` to a mint request for a short-lived token; expired
tokens are refused and pruned on the next read.

The **proxy** is what makes an agent independent of ssh: `POST
/api/v1/instances/demo/opencode/api/session` reaches the instance's own API with
the console's credentials, so an MCP server or a script can make sessions, send
prompts, read files and answer permission requests without a shell, a key or a
route to the pod.

| | |
|---|---|
| `GET /api/v1/instances?view=summary&query=` | cheap list with model, last session, `tunnel`/`published`; ETag |
| `GET /api/v1/models` | providers with a key on file, their models, and the agent modes |
| `POST /api/v1/instances` | create from a spec; provider + model required, optional `waitSeconds` and `secrets` |
| `GET/DELETE /api/v1/instances/{name}` | one, or destroy it (`?wait=30` waits for a ready replica) |
| `POST /api/v1/instances/{name}/prompt` | prompt + wait; provider, model and `agent` required |
| `GET …/messages`, `…/logs`, `…/files` | transcript page (session optional), log tail, workspace |
| `POST …/expose`, `DELETE …/expose/{port}` | give an app a host, or remove it |
| `POST …/hibernate`, `POST …/wake` | stop the pod to free RAM and keep its volumes, or start it again; refused with `409` unless the workspace and sessions are claims |
| `GET /api/v1/usage` · `…/instances/{name}/usage` | tokens, cost, steps, tool calls — total and per instance |
| `GET /api/v1/audit` | certificates issued, keys downloaded, tokens |
| `ANY /api/v1/instances/{name}/opencode/*` | the instance's own OpenCode api, through the console |
| `GET /api/v1/` | the same reference, rendered |

The read calls answer different questions, on purpose:

| Call | What it returns |
|---|---|
| `…/logs` | the container's **stdout/stderr** — startup, crashes, server lines. It does not contain prompts. |
| `…/messages` | the session **transcript**, oldest first, with `limit` (default 50, max 200) and `cursor`; `session` is optional and defaults to the newest, and `nextCursor` pages forward. |
| `…/usage` | token, cost and step **counters**, read from the agent's own stats. |
| `…/files` | the workspace listing. |

A prompt answer carries its outcome in one place: `status` (`completed`,
`timeout`, `error`), `finish`, `error`, `tokens`, `cost` and `elapsedMs`. A
quota or agent failure is an `error` result, not a silent completed one. Create
accepts `waitSeconds` too, so create-and-wait is one call.

`GET …/instances/{name}?wait=30` blocks until the deployment has a ready
replica (30 seconds at most) and returns `wait:{seconds,timedOut}`. The memory
figure is the last metrics sample; it is `0` until metrics-server's first
sample, which is taken every 15 seconds. `version` is the OpenCode version in
both create and get; `image` is the container image. `tunnel` is OpenCode's
Pair tunnel, `published` says whether `ports` has an app; `exposed` remains as
a deprecated alias of `tunnel`. The list also carries `lastSession`, recorded
on the deployment when a session is used.

Every v1 failure is the same shape:

```json
{ "error": { "code": "not_found", "message": "no such instance 'demo'", "hint": "use GET /api/v1/instances to list the instances" } }
```

The MCP tools return that same object as their `structuredContent`, with
`isError: true`; a missing instance is a 404 everywhere, not a mixture of empty
logs and empty deletes.

The transport follows the HTTP contract too: creates and exposures carry a
`Location`, the instance list carries an `ETag` and `Cache-Control: private,
no-cache` (a conditional GET answers 304), a wrong method is 405 with `Allow`,
and `HEAD`/`OPTIONS` work on the documented paths. An asynchronous prompt
(`wait:false`) is **202 Accepted** with a Location to the transcript.

### Usage

The **Usage** tab answers from two sources with one number.

Cost, input, output and the session count come from the **session archive** as
well as from running instances, so they survive a restart or a destroy.
Reasoning, cache, steps, prompts and the per-model split are only reported by a
live OpenCode server (`/api/experimental/session/stats`); the panel labels those
as running-instances-only rather than showing a confident zero.

```
input 7.2M · output 344k · reasoning 440k · cache read 187.5M · cost $7.32 · steps 1,478
per instance: where the tokens went, live or archived
```

A window is part of the query: `?since=` and `?until=` take an ISO date or
timestamp, a bare date is midnight UTC, `until` is exclusive (so a one-day
report ends on the next date), and omitting both means **all time**. Days are UTC, and a session's cost is attributed to its
last activity — the only timestamp stored beside the number.

A destroyed instance keeps its spend because the archive keeps its session rows
(`source_deleted`). Before this, the total was a snapshot of *ready* instances:
after a laptop restart that left them not-ready, or after a destroy, the tab read
zero while the archive still held the numbers. The archive is the durable half;
the live reading is merged in so a session present in both stores is counted
once, never twice.

The same data is at `GET /api/v1/usage?since=…&until=…` (totals, per instance,
per model, and a daily series) and `GET /api/v1/instances/{name}/usage`, and in
the MCP server as `console_usage` — so an experiment can report what it spent.

### An MCP server

`./scripts/mcp.sh` speaks MCP over stdio: it mints a token with the console
password, runs the server, and revokes the token when it exits. Point a client
at it and the console becomes fourteen tools — discovery, list, create, get,
prompt, transcript, logs, files, expose, usage, destroy, sleep, wake, audit.

```json
{ "mcpServers": {
    "sandbox": { "command": "/path/to/opencode-sandbox/scripts/mcp.sh" }
} }
```

Call `console_models` first; it returns the provider/model pairs with a key on
file and the `build`/`plan` modes. Then create with one pair and pass the same pair
to `console_run_prompt`; a mismatch is refused. `console_run_prompt` waits by
default and returns the last assistant message plus `status`, `tokens`, `cost`
and `elapsedMs`, so "run this experiment and report" is one tool call. `session`
is optional on `console_messages` (it uses the newest), `create_instance`
accepts `waitSeconds`, `expose` accepts `remove:true`, and `instance`/`name`
are interchangeable in the tool arguments. (`console_expose` keeps `name` for
the app subdomain and uses `instance` for the target.) `console_expose` gives
the result a hostname the user can open.

#### Over HTTP, without installing anything

The console speaks MCP itself at `https://console.example.com/mcp`, revision
`2026-07-28`: one `POST` endpoint, no local process. Mint a token (the console's
Tokens panel, or `POST /api/v1/tokens` with `"write"` if the client will create
or destroy), then point the client at the URL:

```json
{ "mcp": {
    "sandbox": {
      "type": "remote",
      "url": "https://console.example.com/mcp",
      "oauth": false,
      "headers": { "Authorization": "Bearer oc_…" },
      "timeout": 900000
    }
} }
```

`"oauth": false` matters: without it a client that sees a `401` may try to
discover an authorization server, and this endpoint authenticates with the
console's own bearer tokens. The token is named, scoped and revocable; a
read-only token sees only the read tools, and asking for a write tool is a
`403`.

The client must also trust the console's certificate. On a private CA (see
[TLS](#tls-for-the-console)), export the CA **before starting the client** —
OpenCode, Node and Bun read it at startup, not per connection:

```bash
export NODE_EXTRA_CA_CERTS=$HOME/.opencode-sandbox-ca.crt
```

A client whose process was already running when the certificate appeared keeps
the old trust store until it is restarted.

| | |
|---|---|
| `server/discover` | implemented, with `supportedVersions`, capabilities and identity |
| handshake | none — `initialize` is gone; a legacy probe gets `-32022` |
| results | every one carries `resultType`; lists carry `ttlMs` + `cacheScope` |
| headers | `MCP-Protocol-Version`, `Mcp-Method`, `Mcp-Name` are checked against the body (`-32020`) |
| `Origin` | checked against the console's host (`403` when it is foreign) |
| streams | `GET`/`DELETE` are `405`; a long tool call answers on a request-scoped SSE stream with keepalives |
| sessions | none; state is the instance's own session id, passed as a tool argument |

Results are JSON in a text block. Object results also carry
`structuredContent`; arrays stay text-only, because some clients validate that
field as an object and reject the call otherwise.

A request by hand:

```bash
curl -s https://console.example.com/mcp \
  -H "Authorization: Bearer $TOKEN" \
  -H "MCP-Protocol-Version: 2026-07-28" \
  -H "Mcp-Method: tools/list" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list",
       "params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}'
```

`console_run_prompt` still waits by default, which is why the example sets
`timeout` — the server keeps the stream alive, but the client's own deadline is
the one that fires first. It also requires the instance's `provider` and
`model`, plus `agent: "build"` or `"plan"`. Pass `"wait": false` to get the
session back immediately and read the answer with `console_messages` instead.

OAuth is the next rung, not this one: today the endpoint takes the same tokens
`/api/v1` takes. When it lands, the 401 grows a `resource_metadata` link and
the tool code does not change.

### Evals

`scripts/eval.sh` exercises the whole thing against a live deployment — the
front door and its auth, the page and its caching, the refresh budget,
providers, discovery, creating an instance with and without `waitSeconds`,
files, terminal (including that the pty is told its size and that a resize
reaches it), logs, destroy, build and plan prompts, inline tokens/cost, the
session default, structured errors, the API proxy, the audit trail (a route
writes a record, the door is recorded, and the trail is persisted), sleep and
wake end to end (a refusal and its reason, the claims kept, the work surviving
the round trip, and a shell closed by the sleep), the MCP server over stdio and
HTTP (including its error envelope and aliases), HTTP/2 and HTTP/3 negotiation
with HTTP/1.1 fallback, and that the instances that were already there are
untouched:

```bash
./scripts/eval.sh                  # everything, against a live deployment
```

It creates `eval-…` instances of its own and destroys them, and never touches
an instance it did not create. Run it after a change; it is the difference
between "it deployed" and "it works".

### What the installer checks

Every check says what it found and, when something is missing, what to do:

```
==> Checking the cluster
  ok   namespace opencode-sandbox exists
  ok   ingress class: traefik
  ok   metrics-server: present
  ok   node ports: 84 of 100 free in the range
  ok   domain: example.com (from config.env)
  ok   the domain resolves
```

The ones that stop an install: no cluster, no ingress class, no permission in
the namespace, no node address for the hostnames. The ones that only warn:
missing metrics-server (cpu/ram read 0), no default StorageClass (persistent
instances stay Pending), a taken port range, a domain that does not resolve
from here.

### Configuration

Everything target-specific lives in `config.env`, which `scripts/detect.sh`
writes. Empty means "detect it".

| key | what it does | default |
|---|---|---|
| `BASE_DOMAIN` | the domain under which hosts are created | `<node-ip>.nip.io` |
| `NAMESPACE` | where the console and its instances live | `opencode-sandbox` |
| `CONSOLE_NAME` | the console's deployment, service and ingress name | `console` |
| `CONSOLE_USER` | the console login user, also accepted by HTTP Basic | the user running the installer |
| `SSH_USER` | the user shown in the ssh examples | the same |
| `INGRESS_CLASS` | which controller serves the hosts | the cluster default |
| `STORAGE_CLASS` | where a persistent instance's volumes go | the cluster default |
| `NODE_IMAGE` | the image an instance runs | `node:26.13.0-alpine` |
| `INSTANCE_IMAGE` | an optional prebuilt image (see below) | empty |
| `NODE_PORT_MIN` / `MAX` | the range NodePorts are picked from | `31000`–`31099` |
| `NPM_REGISTRY` | where the OpenCode binary and the packages come from | npmjs.org |
| `CONSOLE_TLS_SECRET` | a certificate secret for the console's host (see [TLS](#tls-for-the-console)) | empty (http) |
| `CONSOLE_CA_FILE` | where `tls.sh` writes the CA, and `mcp.sh`/`eval.sh` look for it | `~/.opencode-sandbox-ca.crt` |
| `OPENCODE_EXPOSE` | expose every new instance through OpenCode's tunnel | `false` |

The console and new instances run Node 26. Existing instances keep the image
they were created with until they are deliberately recreated; the old
`node:22-alpine` path remains supported for those pods and for rollback.
`NODE_IMAGE` is pinned to a patch release so a floating major tag cannot change
the production runtime underneath a redeploy. `make check-image` builds the
optional instance image against the same base.

`./scripts/detect.sh --redetect-domain` ignores a hand-set domain and derives it
again; `./scripts/console-password.sh` shows or rotates the console's login.

### Portability

The code carries nothing from one machine to another: no paths, no
credentials, no cluster address. What the target needs:

1. `kubectl` with admin (or namespace-admin) access — **or** Docker + compose
2. an ingress controller (k3s ships Traefik)
3. metrics-server, for the cpu/ram numbers
4. a default StorageClass, only if you want persistent instances
5. node ports 31000–31099 free (or change the range)
6. pods able to pull `node:26.13.0-alpine` and reach the npm registry
7. a hostname that resolves to the cluster (`<node-ip>.nip.io`, or your own
   with `--domain`; on a roaming host, pin it to a stable address — see
   **A host that changes networks** below)

What git cannot carry is the cluster's **state**: providers and their keys,
named secrets, the instances themselves. A fresh install has an empty
Providers tab; add a key there (or on the Secrets tab) and the next container
carries it.

**Moving a console.** The two stores are files on the `<console>-memory` PVC:
`/var/lib/opencode-console/rag.db` and `sessions.db`. On the old console use
**Memory → Backup → Export** for each, or stop the console and copy the files
(`VACUUM INTO` if it must stay up); on the new one, import them in the same
place, or copy them into the new PVC before the first start. The session archive
does not depend on the instances; memory vectors need the same embedding model
and dimensions on both sides. Nothing else — providers, keys, instances — is in
those files.

**A host that changes networks.** Kubernetes expects a node to keep its address
for the life of the cluster. On a laptop that moves between Wi-Fi networks, k3s
keeps the address it saw at startup: the in-cluster `kubernetes` service then
points at an address that no longer exists, and the console shows no instances
while `/api/state` waits for timeouts. Give k3s a fixed identity on a dummy
interface, and advertise the stable address clients actually use separately:

```ini
# /etc/systemd/system/k3s-node-ip.service
[Unit]
Description=Stable dummy IP for k3s node identity
Before=k3s.service

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/bin/sh -c 'ip link show dummy0 >/dev/null 2>&1 || ip link add dummy0 type dummy; ip addr replace 192.0.2.10/32 dev dummy0; ip link set dummy0 up'

[Install]
WantedBy=multi-user.target
```

```yaml
# /etc/rancher/k3s/config.yaml
node-ip: "192.0.2.10"
advertise-address: "192.0.2.10"
node-external-ip: "198.51.100.10"   # a stable overlay address, for example
flannel-iface: "dummy0"
tls-san:
  - "192.0.2.10"
  - "198.51.100.10"
```

Enable the unit and restart k3s once. The node then reports the dummy address as
its InternalIP and the stable address as its ExternalIP; `BASE_DOMAIN` should be
pinned to the ExternalIP (the scripts prefer ExternalIP when auto-detecting).
Changing Wi-Fi no longer changes the address of the API, the nodes or Flannel.

The console is then at `http://console.<your-domain>`. The browser shows its
own login screen and keeps an HttpOnly session cookie; HTTP Basic auth remains
available on the API for curl, scripts and CI.

```bash
./scripts/console-password.sh              # show the login and the password
./scripts/console-password.sh <password>   # change the password
```

The user is `CONSOLE_USER` in `config.env`; the password lives in a Kubernetes
Secret, and the console is rolled whenever either changes, so what the script
prints is always what the running console accepts.

---

## Ways to work

### The console

`http://console.<your-domain>` — a dashboard with four tabs.

**Instances** — every instance as a card: state, node port, restarts, the
memory it is using, age, and the **OpenCode version it is actually running**.
Open the web UI, tail the logs, open a **shell**, restart, **duplicate** or
destroy it, all in place. The toggle in the masthead switches between
**cards** and a **compact table** when you want more on screen; the choice is
remembered.

**Restart** replaces the pod. The session history and the files live in the
instance's data and workspace directories, so they go with the pod — unless
the instance was created **persistent**, which gives it volumes of its own
and keeps both across a restart, a rollout or an eviction. The console says
which of the two happened.

The console is **not a live view**: it reads the cluster when it opens and
when you press ⟳. The masthead says when it last did, and how busy the
namespace is — the cpu and the memory the instances are using. Those two are
the exception: they read themselves every ten seconds, because a counter
nobody can watch is not a counter. The node's own totals are cluster scoped,
and the console is not allowed to read them, so the indicator is what the
console can see: the workloads it manages.

Each card also shows the instance's **username and password** with a copy
button, and the way in from another machine: **Connect** downloads one script
that opens a shell, and **Key** downloads the key for `~/.ssh/config` or scp.

**Secrets** — add, edit and remove credentials. Values are **write-only**:
the API never returns them, not even to the console's own UI.

**Providers** — pair an AI endpoint with a key, then pick it when creating an
instance. The key is stored in the console and stays in the broker; the
container points at the broker's loopback proxy, so the agent is configured
from the first prompt without holding the key. Presets for **OpenCode Go**,
**Command Code**, Anthropic, OpenAI, Google, Groq and OpenRouter, plus
**Custom (OpenAI-compatible)** for any other endpoint. Replace a key on either
tab; the next container gets the new one. Containers already running keep the
key they were made with.

The provider form has **Test connection**. It reads the model list from the
endpoint, fills the Models field, and reports the HTTP status, latency and a
hint when authentication or the URL is wrong. **Refresh models** on the
Providers page does the same for one provider or for all of them. Saving also
refreshes the list; a failed refresh is reported instead of becoming a silent
success.

Use the **API base URL**, usually ending in `/v1` — not the full
`/chat/completions` endpoint. A pasted completion URL is normalized, but a
wrong path is still shown as an error rather than saved as if it worked.

A provider's **model list is read from the endpoint itself** (`<baseURL>/models`),
not typed in by hand, and every container made with it carries that list as it
is at that moment — free ones first, the Claude family routed to its own
protocol, and only the models that can call tools. Models an endpoint adds or retires need no console
edit and no release here.

**New instance** — a name, a provider and a model, and it is live. Instances
are OpenCode servers: the card says which release it actually runs, and **Open**
takes you to its UI already signed in.

The console's **Files** and **Shell** panels use the instance's own APIs
(`/api/fs/*` and `/api/pty`), so there is nothing extra running in the
container.

**Help** — the manual, in the console. What the card's chips mean, what each
button does, how a host is published (by the agent or by `oc expose`), what the
Secrets tab stores, how providers and their models work, and what is
disposable. It is written for the person in front of the screen, not for a
release note.

### A shell in the container
The **Shell** button opens a real terminal **inside** the instance, over the
OpenCode server's own PTY. The console holds the websocket to the instance
and relays it to the browser over server sent events, with the keystrokes
posted back. You get a root shell in `/workspace` without leaving the
console.

The terminal behaves like a terminal:

- **It is the right size.** The pty is opened at the size of the panel and told
  every time that changes — a rotation, a resized window, a dialog that grows —
  so a full-screen TUI works. `stty size` in the shell reports the real rows and
  columns, and the TUI redraws for them instead of drawing an 80x24 layout.
- **Select text and it is copied.** The selection is on the clipboard the
  moment you drag over it, and the header says `copied`.
- **Right click for the menu.** The browser's own menu opens, with **Copy**
  and **Paste** on it, exactly like a terminal emulator. Paste puts the
  clipboard into the shell.
- **The paste button** in the header pastes without a menu.
- **It is a window on a desktop.** Drag the header to move it, any edge or
  corner to resize it, and `A−`/`A+` to change the text size. Its geometry and
  zoom are remembered; double-click the header to recentre, `Escape` closes.
- **It can leave the tab.** The arrow in the header opens the same live shell
  in a window of its own (`/shell/<name>`), carrying the session id with it.
  The PTY, its scrollback and whatever is running stay in place, because the
  relay already replays its buffer and accepts more than one listener. The
  opener hands the shell over and closes its own panel; closing the pop-out
  ends the shell.

The right click paste works on a console served over plain `http://`, which
needs a little work: a page may only read the clipboard in a [secure
context](https://developer.mozilla.org/docs/Web/Security/Secure_Contexts), and
`document.execCommand("paste")` is blocked, so over `http://` the page cannot
take the clipboard by itself. The browser may — but only on a real user
gesture, and only into a text field. So the right click is pointed at a tiny
field that sits under the cursor, carrying the terminal's selection: the
menu belongs to that field, its **Copy** copies the selection and its
**Paste** hands the clipboard over in a paste event, which goes straight into
the shell.

Serve the console over `https://` and the page can read the clipboard
itself, so the paste button in the header becomes a single click with no
menu at all.

### A host of its own, for your own browser

The console does not render the apps any more. Each app gets a **subdomain**
of its own instead, and you use your own browser: its own origin, its own
cookies and storage, websockets and HMR — no proxy, nothing rewritten.

```
blog.demo.example.com    →  the app on port 4321
api.demo.example.com     →  the app on port 8080
code.demo.example.com    →  the OpenCode UI itself
```

The port is a setting, not part of the name: publishing another port under
the same name re-points that host. The name is yours to pick — a DNS label,
unique inside the container — so one container can serve as many apps as you
want.

```bash
# from the host
oc expose demo 4321 --name blog
oc ports demo                  # every app with its url

# from inside the container, with the token it was created with
curl -s -X POST -H "authorization: Bearer $PUBLISH_TOKEN" \
     -H 'content-type: application/json' -d '{"port":4321,"name":"blog"}' \
     "$CONSOLE_URL/api/instances/$INSTANCE_NAME/ports"
```

Every instance carries an **`AGENTS.md`** in `/workspace` that tells the agent
exactly this, so an agent that builds an app knows how to show it to you —
and knows to ask first.

The answer carries the url and a **probe**: whether the app answers on the
pod's own address. An app that answers only on `127.0.0.1` or `::1` is not
reachable by an Ingress — the reply says so, and the fix is one flag:
`npm run dev -- --host 0.0.0.0`.

The host is removed when the port is unexposed and when the instance is
destroyed. Nothing is allocated per host beyond the Ingress itself.

#### On the tailnet instead

The same Ingress works with the **Tailscale Kubernetes operator**
(`ingressClassName: tailscale`), which gives it a MagicDNS name and a real
certificate, reachable from your tailnet and nowhere else:

```
http://<instance>-<port>.<your-tailnet>.ts.net
```

Set `EXPOSE_CLASS=tailscale` in `config.env` and redeploy. The operator is the
official project, needs a tailnet OAuth client, and is installed once:

```bash
helm repo add tailscale https://pkgs.tailscale.com/helmcharts
kubectl create namespace tailscale
# the OAuth client: Services Read/Write, Devices Core Read/Write, Keys Auth Keys
# Read/Write, tagged tag:k8s-operator
kubectl -n tailscale create secret generic operator-oauth \
  --from-literal=client_id=... --from-literal=client_secret=...
helm install operator tailscale/tailscale-operator -n tailscale
```

Then the hosts are private to the tailnet, over https, with no dependence on
the node's address or on nip.io.

#### When a port does not answer

Nothing answer means the app is not listening on an address an Ingress can
reach. Look inside the instance:

```bash
oc logs demo | tail -20
kubectl -n opencode-sandbox exec deploy/opencode-demo -- netstat -tlnp
```

A fresh instance listens on **22** (sshd), **4096** (the agent — the OpenCode
server), and **127.0.0.1:8081** (the secret broker, loopback only). If your app
is not among them it is not running: start it from **Shell**, or ask the agent.

An app that binds `127.0.0.1` inside the container is **not** reachable from a
host: an Ingress reaches the pod's address, not its loopback. That is what a
502 means, and the fix is `--host 0.0.0.0`.

The published ports live in a ClusterIP service per instance
(`opencode-demo-web`). ClusterIP on purpose: a NodePort service would put the
app on the node's address, outside the console's password. The platform's own
ports — 22, 4096, 4097, 4098 and 8081 — cannot be published at all; the broker
has no inbound auth and can substitute secret values, so it must never be
reachable this way.

### Opening an instance signs you in automatically

**Open** opens a **new tab**, already signed in. The console mints a pairing
code on the instance and redirects the browser to it:

```
browser  ->  GET /i/<name>/open            (the console)
         ->  POST /api/pair                (the instance, with its credentials)
         ->  302  http://code.<name>.<domain>/auth/connect/<code>
         ->  Set-Cookie: opencode_session   ->  the app, signed in
```

The password never appears in a URL, in the browser history, or in a shared
link. The session cookie lasts 30 days.

### The look

The interface borrows its visual language from [ondine.sh](https://ondine.sh/):
a light **desk** background, a white **sheet** on it, black ink, sharp
corners with no rounding, hairline rules, a dotted rule under the masthead,
outlined rectangular buttons, a solid black active tab, and a deep green
primary action.

| | |
|---|---|
| paper / desk / tint | `#ffffff` / `#ececec` / `#f3f3f3` |
| ink / muted / faint | `#000000` / `#4d4d4d` / `#c8c8c8` |
| accent | `#00704a` |
| signal | `#e4202b` |
| chip | `#fff3a8` |
| link | `#0047ab` |

The type is the same stack: a grotesque sans for text, a mono for labels,
values and code. The mark — a black box with a white prompt and a green
underscore — doubles as the favicon, so the tab carries the identity too.

**Dark mode** is a toggle in the masthead. It follows the system preference
until you pick one, and the address bar on mobile follows along.

### Installable

The console is a **PWA**. Chrome/Edge show an install affordance, and iOS
Safari can add it from **Share → Add to Home Screen**. The manifest, icons and
service worker are public; the app itself shows the standard login screen and
the API remains protected by an HttpOnly session cookie. HTTP Basic stays
available for CLI clients.

The interface keeps working offline; the API always goes to the cluster, so
you never see stale state — and neither does the shell itself: the panel comes
from the network first, so a redeploy reaches the browser on the next reload
instead of leaving you with yesterday's console.

Phones use the native shape and spacing rules: a bottom tab bar, safe-area
padding, 44pt touch targets on iOS and 48dp on Android. Desktop keeps the
sharp editorial corners; an installed Chrome window gets a subtle radius. The
palette, ink borders, hard shadows and mono labels stay the same.

### Sleep and wake

A **persistent** instance can be put to sleep. That scales its pod to zero: the
container and its RAM go away, while the Deployment, Service, Ingress, Secrets,
NodePorts and both volumes stay. **Wake** starts it again and it reads its own
files and session history back off the volumes.

Disposable instances cannot sleep. Their workspace and sessions live in the pod,
so scaling to zero would delete them; the console refuses, says why, and says
what to do instead: create a persistent instance and move the work there. There
is no in-place conversion, because an instance's volumes are fixed when its pod
is created. Only a persistent instance shows a working **Sleep** button; the
card also says `disposable` so the state is visible before you try.

Sleeping closes any shells the console had open in that instance, and sleeping
twice (or waking twice) is a no-op rather than a second scale. The volumes are
kept while it sleeps, and the work is read back on wake — the eval writes a
marker in the workspace, sleeps, wakes, and requires it to still be there.

### Upgrading an instance

An instance pins its OpenCode build at creation. **Upgrade** moves it: the
version is seeded into the shared cache first, then the binary mount and
`OPENCODE_VERSION` are patched and the pod is replaced. The page offers it when
the node has a newer build than the instance runs; the CLI is `oc upgrade <name>
[version]`.

The part that matters is what happens when it goes wrong. The call waits for the
new pod to become ready and, if it never does, **puts the previous version back
and fails with `502`**, saying which way it went. A version that cannot start
does not leave a working instance down.

- A **downgrade** is allowed on purpose: it is the rollback path, so an operator
  can name the old version without a second mechanism.
- Omitting the version takes the newest one already on the node.
- It refuses rather than guesses: an asleep instance (wake it first), the
  version it already runs, and anything that is not a version — the value
  becomes a directory name and a mount subpath, so `../../etc` is not a version.
- An instance created before `OPENCODE_VERSION` existed gets the env var
  appended, so the console and the pod agree afterwards.

On a persistent instance the work and the session history survive, because they
are on volumes; on a disposable one they do not, because they never did. The
eval checks the work survives on a persistent instance.

The binary cache keeps the OpenCode version every running instance is pinned to.
Pruning only removes versions nothing is using, so a restart never finds its
binary gone.

### Access: people, roles and tokens

The console used to have one credential, so every caller was equally powerful. It
now has users, and a token is a user's authority narrowed and handed to an agent.

| Role | Can |
|---|---|
| **admin** | everything: instances, secrets, providers, tokens and users |
| **operator** | run instances — create, destroy, prompt, shell. Never a key or a person |
| **viewer** | read instances, usage and the audit trail; change nothing |
| **agent** | an MCP client: read instances and run prompts. No create, destroy, shell or files |

The **Access** tab (admin only) manages both halves: the people who sign in, and
the tokens that act for them. A token records its owner, its role, an optional
instance allowlist ("only `daily-digest`") and when it was last used. A token can
never exceed its owner — an admin may mint a narrow token, but an operator cannot
mint an admin one — and a token can never mint another token.

**One rule, three doors.** The console API, the public v1 API and MCP all build
the same actor and ask the same capability table (`console/lib/access.js`), so
they cannot drift apart. A route with no entry is refused with a 500 rather than
allowed, and `make check` fails if any route lacks one.

**Break-glass.** The `CONSOLE_PASSWORD` account still works, is always admin, and
is the way back in if the user store is damaged. It cannot be removed from the UI.
The last admin cannot be deleted, demoted or disabled — that refusal is the
feature that stops you locking yourself out.

A token minted before roles existed keeps working: its `read`/`write` scopes map
to `viewer`/`operator`.

### Memory: a document store with embeddings

The console keeps a small **memory** — documents you put there deliberately, with
tags, embedded so they can be found by meaning rather than by keyword. It is
written **on demand**, through the API or the MCP tools; nothing is indexed
automatically.

```bash
# store or replace a document
curl -u "$USER:$PASS" -X PUT \
  https://console.example.com/api/v1/rag/documents/deploy-notes \
  -H 'content-type: application/json' \
  -d '{"text":"Deploy with make deploy; it rolls the pod and waits.",
       "title":"Deploying","tags":["docs","ops"],"source":"handbook",
       "scope":"team-a"}'

# search by meaning, and by the literal token when that is what you mean
curl -u "$USER:$PASS" -X POST \
  https://console.example.com/api/v1/rag/search \
  -H 'content-type: application/json' \
  -d '{"query":"how do I release a version?","mode":"hybrid","limit":3}'
```

MCP exposes the same store as `rag_put`, `rag_get`, `rag_get_many`, `rag_list`,
`rag_search`, `rag_scan`, `rag_delete` and `rag_status`, so an agent can write to
memory, find an exact identifier and search by meaning.

| | |
|---|---|
| Store | one SQLite file (`rag.db`) at `/var/lib/opencode-console/rag.db` on the `<console>-memory` PVC, not in an instance |
| Shape | flat, with **tags** and a **scope** namespace — no collections |
| Search | `hybrid` (default: exact id/title, literal and semantic fused), `semantic` (cosine), or `literal` (an exact substring, with offsets) |
| Scores | **not probabilities and not comparable across modes**: every result carries `scoreKind`, and the response carries `margin`/`weak` instead of inventing a calibrated threshold |
| Vectors | 4096 dimensions, float32 BLOBs (16 KiB each) |
| Embeddings | through a configured provider (`RAG_PROVIDER`, default `arliai`, model `Qwen3-VL-Embedding-8B`) |
| Cost control | a put re-embeds only the chunks whose text changed; an identical re-put makes no request at all |
| Versions | a first write is version 1; every change increments the current version and archives the replaced copy under the number it held; the newest 50 are kept, so a re-save loop cannot grow the volume without end |
| Concurrency | `ifVersion` makes a put conditional: `0` creates only when absent, `N` replaces only version `N`; a stale write is `409 version_conflict` |
| Duplicates | a put may return `similarTo`, a warning about near-identical documents in the same scope — they are **never merged** |
| Reads | `GET /documents/:id`, `POST /documents/batch` (up to 50 full documents in one call), `POST /search` and `POST /scan` |
| Size | 256 KiB per document, 20 inputs per embedding request |

A **scope** is a namespace label such as `team-a`. Writes default to `shared`,
an existing document keeps its scope, and a put cannot move one between scopes.
Reads default to every scope; pass `scope` to narrow, or `scope:"*"` explicitly
for all. It is a filter, not an authorization boundary: a token that may read
memory may read every scope.

**Who may do what:** an `agent` token may read and write memory but **not
delete**; a `viewer` may search and read only; `operator` and `admin` may do all
three. Delete is separate from write on purpose — an agent that is prompt-injected
can overwrite a document, but it cannot erase one.

The **Memory** tab reports documents, chunks, size, the last write and whether the
embedding provider is reachable. Writing one document is the API's and the MCP
tools' job; the Backup block below is the one whole-store operation on the page.

#### Backup and move

The store is one file: `/var/lib/opencode-console/rag.db` on the
`<console>-memory` PVC. The Memory tab's **Backup** block (admin only) exports a
consistent snapshot — `VACUUM INTO`, not a copy of a live WAL file — as
`rag-<stamp>.db.gz`, and imports one back. `merge` adds ids the store does not
have; `replace` lets the file win for the ids it contains; neither deletes a
document the file never mentioned. The snapshot carries the vectors, so the
target must use the same `RAG_PROVIDER`, `RAG_MODEL` and dimensions
(`RAG_DIMENSIONS`, default 4096); a mismatch is refused, because vectors from
another model are not comparable. `GET /api/v1/rag/export` and
`POST /api/v1/rag/import?mode=merge|replace` are the same operation for a script
(bearer token); the button uses `/api/rag/export` and `/api/rag/import`, which
accept the console session or Basic auth. The snapshot and the import's check
and merge run in a worker thread, so a large store does not stop the console
answering; the pod's `/tmp` needs room for one copy of the store (the snapshot
for an export, the decompressed database for an import).

To move by hand, stop the console before copying `rag.db` (with WAL active,
copying only that file can miss the last writes), or use the export. The PVC is
`ReadWriteOnce`; copy the file across clusters, not the volume.

### Session history: the archive that outlives the sandbox

The console keeps a **copy of every instance's OpenCode sessions** — metadata and
full transcripts — pulled from the instance over its own API. The engine keeps
itself current: it subscribes to each running instance's event stream and falls
back to polling, so nothing has to be scheduled or asked for. OpenCode's own
database cannot be centralised (the option does not exist in the shipped
binary), so the console holds a replica instead.

**Destroying a sandbox does not delete what was said in it.** The final sync
runs before the deletion — full, best-effort, with a timeout — and the rows
stay, marked `sourceDeleted`. An instance re-created under the same name starts
a fresh life; its old history stays marked.

```bash
# what the archive holds, and how fresh it is
curl -u "$USER:$PASS" https://console.example.com/api/v1/history/status

# an instance's sessions - live ones first, then those it left behind
curl -u "$USER:$PASS" https://console.example.com/api/v1/history/instances/demo/sessions

# a transcript, oldest first, kept after the sandbox is gone
curl -u "$USER:$PASS" \
  "https://console.example.com/api/v1/history/instances/demo/sessions/ses_1/messages?limit=50"
```

Search is full-text — SQLite FTS5 over every archived message — with the matched
words between `[` and `]`:

```bash
# every instance the archive remembers, destroyed ones included
curl -u "$USER:$PASS" https://console.example.com/api/v1/history/instances

# a word, a phrase or an id; narrow it to one instance and a window
curl -u "$USER:$PASS" \
  "https://console.example.com/api/v1/history/search?q=token%20expired&instance=demo"

# one session's metadata, then the same session as a file
curl -u "$USER:$PASS" \
  https://console.example.com/api/v1/history/instances/demo/sessions/ses_1
curl -u "$USER:$PASS" -o demo.md \
  "https://console.example.com/api/v1/history/instances/demo/sessions/ses_1/export?format=md"
```

A search with no `q` is a **400**, and so is a date it cannot read: an empty
result set must mean "no match", never "your query was ignored". `format=json`
exports the data, and `raw=1` adds the exact payload the instance sent.

| | |
|---|---|
| Store | one SQLite file (`sessions.db`) on the console's volume, separate from the memory store's on purpose |
| Sync | event stream primary, polling fallback, reconciled once a minute |
| Cost | a poll lists sessions and refetches only the ones the instance says changed |
| Read | `history:read` — every role may read the archive |
| Nudge | `POST /api/v1/history/sync` — operator and above, since it talks to every running instance |

The **Memory** tab reports both stores: documents and vectors on one side,
sessions, messages, live and kept instances, store size and the engine's state
on the other — and its **Backup** block exports and imports each one. The
**History** tab is where a transcript is actually read: search every archived
message, open a session, and export it as Markdown or JSON. The same routes are
under `/api/history/*` and `/api/v1/history/*`.

#### Backup and move

`sessions.db` is on the same `<console>-memory` PVC, separate from `rag.db`.
The same Backup block exports a `sessions-<stamp>.db.gz` snapshot and imports
one back; `GET /api/v1/history/export` and
`POST /api/v1/history/import?mode=merge|replace` are the scripted form. The
import checks the schema version (an older backup is migrated, a newer one is
refused), preserves `sourceDeleted`, lets the existing FTS triggers index the
messages, and does not copy `sync_state` (that describes this console's engine).
`merge` keeps local rows and adds missing ids; `replace` lets the file win for
the ids it contains. A per-session `.md`/`.json` export is still the right tool
for one transcript; the snapshot is the whole archive. Like memory, the
snapshot and merge run off the event loop, and one store copy of free space in
the pod's `/tmp` is enough for an import.

### What a sandbox may do with the console

Every instance is created with two switches, both **on** by default and both
recorded on the instance:

| Switch | On | Off |
|---|---|---|
| **Memory tools** | the sandbox's agent gets `rag_put`, `rag_get`, `rag_get_many`, `rag_list`, `rag_search`, `rag_scan`, `rag_status`, over MCP | no console credential at all |
| **Session history kept** | the console copies this instance's sessions into the archive, and keeps them after destroy | nothing is copied, at any point — including the final sync before destroy |

```bash
curl -u "$USER:$PASS" -X POST https://console.example.com/api/v1/instances \
  -H 'content-type: application/json' \
  -d '{"name":"exp-1","provider":"arliai","model":"Qwen3-VL-Embedding-8B",
       "memoryTools":true,"archive":false}'
```

The memory tools arrive as a **local MCP server** shipped into the instance
(`/opt/opencode-tools/console-memory-mcp.mjs`, launched from its `opencode.json`).
The console's own remote `/mcp` speaks a newer protocol revision than OpenCode
2.2.7's client, so a sandbox could not use it; the local server is the transport
that client does speak.

Each sandbox gets a **token of its own** — role `sandbox`, which holds `rag:read`
and `rag:write` and nothing else. It cannot list instances, prompt another
sandbox, read the archive or delete anything. It is revoked when the instance is
destroyed.

### Light and dark

Each instance carries a **state** and a **reason**, computed by the console
rather than left for the reader to infer from a row of numbers:

| State | Means |
|---|---|
| `ok` | ready, and has been |
| `starting` | a fresh pod, not ready yet — not a fault |
| `degraded` | ready, but it crashed and recovered; an OOM is worth saying even once |
| `crashloop` | ready right now, but restarting over and over |
| `down` | no ready replica |
| `asleep` | deliberately stopped, not broken |

A transition is written to the audit trail (`instance.health.down`,
`instance.health.ok`, …), so "when did this break" is answerable from the trail
rather than from a screenshot someone happened to take. `starting` is not
recorded: every create and restart passes through it.

### The command line

```bash
./scripts/new.sh demo --model opencode/minimax-m3.1-flash-free
./scripts/list.sh
./scripts/rm.sh demo
```

Both paths render the **same** manifest template
(`opencode/manifests.yaml`), so the CLI and the GUI can never drift apart.

### From an editor

There is nothing to forward. `oc open demo` prints the instance's URL and its
credentials, and `oc ssh demo` prints the ssh command — or run the card's
**Connect** script, which needs no arguments and no key to chmod.

For Zed: open the remote project on the host, then in its terminal run the
Connect script and `opencode` inside the instance. The client and the server
are then the same version, because they are the same binary.

### The `oc` CLI

`scripts/new.sh`, `list.sh` and `rm.sh` are wrappers around it: creation,
listing and destruction all go through the console, so there is one code path
and nothing rendered to disk.

The console's API wrapped for the terminal. It needs no kubectl and no
kubeconfig, just the console's URL and password:

```bash
cat > ~/.ocrc <<'RC'
OC_CONSOLE=http://console.example.com
OC_USER=<the console user>
OC_PASSWORD=<the console password>
RC

./scripts/console-password.sh      # prints it
```

oc list                                  # the instances
oc create demo --provider commandcode --model deepseek/deepseek-v4-flash
oc open demo                              # the web UI url
oc ssh demo                               # the ssh command
oc key demo                               # download the private key
oc password demo                          # the instance password
oc logs demo                              # the container logs
oc restart demo
oc destroy demo
oc secrets
```

### From another agent

The console has a public API, so an agent can create, inspect and destroy
instances without a browser and without `kubectl`:

```bash
# mint a scoped token with the console password
TOKEN=$(curl -s -u "$CONSOLE_USER:$PASSWORD" -X POST \
  -H 'content-type: application/json' \
  -d '{"name":"agent","scopes":["read","write"]}' \
  https://console.example.com/api/v1/tokens | jq -r .token)

curl -s -H "authorization: Bearer $TOKEN" -X POST \
  -H 'content-type: application/json' \
  -d '{"name":"worker-1","provider":"commandcode","model":"deepseek/deepseek-v4-flash"}' \
  https://console.example.com/api/v1/instances
```

The public contract is `/api/v1` — the OpenAPI document is at
[`/api/v1/openapi.json`](https://console.example.com/api/v1/openapi.json) and
the examples are in [The API](#the-api). [`API.md`](API.md) documents the
console's internal `/api/*`, which the UI uses and agents do not need.

---

## How it is put together

```
                                  your browser
                                   │
             console.<domain>      │   code.<name>.<domain>
                                   │   <app>.<name>.<domain>
                                   ▼
        ┌──────────────────────────────────────────────────┐
        │ the console                                     │
        │ one pod · unprivileged · no keys of its own     │
        │                                                 │
        │ /api/…               the control plane          │
        │ /i/:name/open        to the instance's host     │
        │ /i/:name/workspace/… a file from the workspace  │
        └──────────────────────────────────────────────────┘
                     │ kubectl
                     │ one namespace
                     ▼
        ┌────────────────────────┐
        │ kubernetes            │      the secret VALUES live here,
        │ the api server        │      and only the broker reads them
        └────────────────────────┘
                    │
                    ▼
        ┌───────────────────────────────────────────────────┐
        │ the instance pod                                  │
        │                                                   │
        │ the agent  :4096  the OpenCode server              │
        │ files      :4097  read only, /workspace           │
        │ shell      :4098  a pty for the console's Shell   │
        │ broker     :8081  substitutes a named secret      │
        │ sshd       :22                                    │
        │ your app   :8080  must bind 0.0.0.0               │
        └───────────────────────────────────────────────────┘
```

Two things are worth reading twice. The **app host** is separate from the
console's own host and from the instance's, so an app has an origin of its
own and cannot reach the console's API. And a published port is reached by
an Ingress at the pod's address, not its loopback — which is why an app has
to bind `0.0.0.0` and an app on `127.0.0.1` answers 502.

```
namespace: opencode-sandbox
│
├── Deployment  console                     node:26.13.0-alpine + ConfigMap payload
│
├── Deployment  opencode-<name>             one per instance
│   ├── container: opencode                the agent server
│   └── container: broker                  holds the secret VALUES
│
├── Service     opencode-<name>             ClusterIP + NodePort
├── Ingress     opencode-<name>             <name>.<BASE_DOMAIN>
├── Secret      opencode-<name>-auth        the instance password
├── ConfigMap   opencode-<name>-config      the OpenCode settings
│
├── Secret      opencode-secrets            the secret VALUES
├── ConfigMap   opencode-secrets-policy     names, allowlists and providers
├── ConfigMap   opencode-secrets-available  the names the agents can see
│
├── PVC         opencode-bin-cache          version keyed OpenCode binaries
└── Job         opencode-cache-<version>    the seeder
```

### The binary cache

OpenCode V2 is not published as a container image, so the binary has to come
from somewhere. A seeder job downloads it **once** into a shared, version
keyed PVC:

```
/cache/2.2.5/bin/opencode
```

Every instance mounts that directory read-only. So the 97.5 MB download happens
once, not once per instance, and a new instance is live in seconds.

The seeder always resolves the **newest published release** from the npm
registry, so the next instance you create picks up a new OpenCode
automatically. Running instances keep the version they started with.

The download itself is parallelised: the tarball is fetched in 16 ranged
requests and reassembled, and it is extracted with a small pure Node tar
reader — no `curl`, no `tar`, no `npm install`.

An earlier design installed the CLI with `npm install` on every pod start.
That cost 49 seconds per launch. The cache removes the install entirely, which
is why a new instance is ready in about five seconds.

---

## Secrets: names are visible, values are not

If an API key sits in the OpenCode container's environment, the agent's shell
can read it — `env`, `cat /proc/self/environ`, a shell script, a stray
`printenv`. Masking it does not help; the value is genuinely reachable.

So the values live somewhere else.

```
opencode-<name> pod
├── container: opencode    sees only the NAMES
│     /etc/opencode/available-secrets.txt
│     talks to http://127.0.0.1:8081
└── container: broker      holds the VALUES
      reads the Secret through the Kubernetes API
      with a token projected into this container only
```

**Why the value is unreachable from the agent:**

- This is about **named secrets and provider keys alike**. A provider's key is
  no longer written into the container: the config points at the broker's
  loopback proxy with a placeholder key (see *Providers* below).
- The Secret is never mounted anywhere. The broker reads it through the
  Kubernetes API, using a service account token that is projected into the
  broker container alone. The OpenCode container has no token at all.
- Containers in a pod have separate mount namespaces, so there is no path to
  the value from the agent's container.
- The only channel between them is the pod's network namespace — the broker's
  HTTP API — and the broker **never returns a value**. It substitutes one into
  an outbound request and returns the response.

**How an agent uses a secret:**

```bash
cat /etc/opencode/available-secrets.txt
# GITHUB_TOKEN
# GITLAB_TOKEN

curl -X POST http://127.0.0.1:8081/fetch \
  -H 'content-type: application/json' \
  -d '{"url":"https://api.github.com/user",
       "secret":"GITHUB_TOKEN",
       "header":"Authorization",
       "prefix":"Bearer "}'
# -> the broker makes the call with the real token and returns GitHub's response
```

**The allowlist.** Each secret has a list of hosts it may be sent to. A
request to anything else is refused:

```json
{"error": "secret 'GITHUB_TOKEN' is not allowed for host 'evil.example.com'",
 "allowed": ["api.github.com", "gitlab.com"]}
```

**Responses are scrubbed.** If a destination echoes the request back, the
value is replaced with `[redacted]` before the response is returned.

### Providers: the key stays in the broker

A **provider** pairs an endpoint with a key. The key is stored in the console;
the container's config points at the broker's loopback proxy and carries only a
placeholder. The broker injects the real key into the outbound request and
streams the response back, so a copied ConfigMap contains no provider
credential.

```jsonc
{
  "model": "commandcode/deepseek/deepseek-v4-flash",
  "providers": {
    "commandcode": {
      "name": "Command Code",
      "package": "@opencode/ai/providers/openai-compatible",
      "settings": {
        "baseURL": "http://127.0.0.1:8081/proxy/commandcode",
        "apiKey": "broker"
      },
      "models": { "deepseek/deepseek-v4-flash": { "name": "deepseek-v4-flash" } }
    }
  }
}
```

A **catalog** provider — OpenCode Go — keeps OpenCode's own per-model routing
and gets the same loopback `baseURL` override plus the placeholder key.

A **custom OpenAI-compatible** provider uses the same block: choose
**Custom (OpenAI-compatible)**, give it an id such as `arliai`, and use the API
base, for example `https://api.arliai.com/v1`. The console sends the key to the
provider's `/models` endpoint for testing and discovery, and the broker sends
it to `/chat/completions`; a full `/v1/chat/completions` value is normalized to
`/v1`.

The **model list is read from the endpoint** (`<baseURL>/models`) when the page
asks and again on every create: free models first, the endpoint's own names,
and only the models that can call tools. **Test connection** fills the Models
field from that response, and **Refresh models** rereads it for one provider or
for all of them. Models an endpoint adds or retires need no edit here.

Replace a key on the **Secrets** or **Providers** tab and the next container
carries the new broker configuration; containers already running keep the key
they were made with.

A new instance carries **every configured provider**, and is granted **every
key**, so a prompt can use any provider without recreating the instance — the
model is a choice, not a creation-time lock. Verified: an instance created on
Command Code answering from OpenCode Go.

This is a deliberate trade for a single-user sandbox. It means one instance can
spend any key it holds, so an agent that is prompt-injected can bill every
provider you have. The alternative — granting only the chosen provider's key —
makes "all providers available" a lie, because the broker answers
`404 has no usable secret` for a provider whose key it was not given. If this
ever serves more than one person, restore the per-provider grant
(`computeSecretGrant`), which is still there and still tested.

A v1 create may pass `secrets` to narrow the grant: an explicit list grants only
those names (plus the instance's own provider key), and an empty list grants only
that key.

Instances created before this keep the provider they were made with; the config
is written at creation and is not retrofitted.

**Named secrets are the other thing.** They never enter a container: the
broker sidecar holds them and substitutes each one into allowlisted requests,
so an agent can use `GITHUB_TOKEN` without being able to read it.

---

## What the container can and cannot do

The agent runs as **root** inside its container — it can install packages,
write anywhere in the filesystem and run whatever it likes. The container is
ephemeral, so none of that outlives the pod.

### Memory, and the crash you do not see

The container holds the server **and** the agent's own tooling — an install, a
build, a test suite — and it is their memory that fills the cgroup. A
container that crosses its limit is killed whole: the server dies in the
middle of a request, the agent sees the call disappear, and the pod comes
back to do it again.

So the limit is **4 GiB by default** and it is **yours to set when the
instance is created** — on the *New instance* form, or with
`oc create --memory 8Gi`. The card shows what the agent is using right now —
the last 15-second metrics sample, or 0 before the first — and says
**OOMKilled** when the kernel took the container out. A number close to the
limit is the next crash.

It cannot be changed afterwards. A limit is set when the container is
created, so changing one means replacing the container — and with it the
workspace and the session history. Rather than offer a button that can
throw your work away, the console does not offer one: an instance that
needs more room is created with more room, and an instance that was created
**persistent** keeps its work across anything that replaces its container.

### The network

What it **cannot** do is reach the rest of your infrastructure. A
NetworkPolicy on the instance pods allows exactly three things:

| Allowed | Why |
|---|---|
| DNS (kube-system) | to resolve names |
| The same namespace | the other containers, including the broker and the console |
| The internet | the model provider, npm, github |

Everything private is excepted:

```
10.0.0.0/8        the pod CIDR (10.42.0.0/24) and the service CIDR (10.43.0.0/16)
172.16.0.0/12     the node and the LAN
192.168.0.0/16
127.0.0.0/8
169.254.0.0/16    the cloud metadata service
100.64.0.0/10     Tailscale
198.18.0.0/15, 224.0.0.0/4, 240.0.0.0/4
```

Verified inside a running instance:

| Target | Result |
|---|---|
| the internet | **reached** (200) |
| DNS | **works** |
| the console in the same namespace | **reached** |
| the cluster API (`10.43.0.1`) | **blocked** |
| the node (its LAN address) | **blocked** |
| the cloud metadata service | **blocked** |

The agent cannot query the Kubernetes API, cannot reach the node, and cannot
reach another namespace. The broker reads the Secret from a mount that only
its own container has, so the network policy costs it nothing.

k3s enforces this — it bundles kube-router's NetworkPolicy controller, so no
extra CNI is needed.

---

## Reaching an instance

The instance is exposed twice, because the host does not resolve cluster DNS.

| Path | URL |
|---|---|
| Ingress | `http://code.<name>.<BASE_DOMAIN>` |
| NodePort | `http://<node-ip>:<nodePort>` |
| In cluster | `kubectl -n opencode-sandbox port-forward svc/opencode-<name> 4096` |

The client authenticates with `OPENCODE_PASSWORD`, so you can drive an
instance from anywhere the URL resolves:

```bash
# the instance's own API
curl -s -u "opencode:$PASSWORD" http://code.demo.example.com/api/session

# the client, straight to the instance - no tunnel, no port forward
OPENCODE_PASSWORD="$PASSWORD" opencode --server http://code.demo.example.com
```

### SSH into the container

Every instance runs its own sshd, **keys only** — the password is never
accepted. Two ways in, one of them deliberately short-lived:

**A certificate that expires.** The console holds an SSH CA; on request it
signs a certificate good for **ten minutes**, with an ephemeral key that is
deleted when ssh exits. Nothing long-lived is written down, and the instance
trusts the CA rather than a key:

```bash
./oc ssh demo                    # certificate, connect, clean up
./oc ssh demo ls -la /workspace  # a command, and out
```

**The static key**, for `~/.ssh/config`, scp and editors. The card's
**Connect** panel offers it behind a warning, because it is a long-lived
credential for one disposable container and it lands in your Downloads folder:

```bash
ssh -i opencode-demo.key -p <sshPort> root@<your-domain>
```

What the console never does: hand out a private key in a shell script, or serve
one over plain http. Both were true once; the script is gone and
`CONSOLE_TLS_SECRET` puts the console behind a certificate.

Every issue of a certificate, and every key download, is written to the audit
log — `GET /api/audit` — so a control plane that hands out shells can say who
asked.

An instance can be created **without ssh** (`ssh: false`): no sshd runs and the
key opens nothing. The console's Shell and the browser terminal cover most of
what ssh is for.

| | |
|---|---|
| `PasswordAuthentication` | `no` |
| `KbdInteractiveAuthentication` | `no` |
| `PermitRootLogin` | `prohibit-password` |
| `PubkeyAuthentication` | `yes` |
| `AuthorizedKeysFile` | `/root/.ssh/authorized_keys` |

Or run a task inside the container:

```bash
kubectl -n opencode-sandbox exec deploy/opencode-<name> -- opencode run "your prompt"
kubectl -n opencode-sandbox exec deploy/opencode-<name> -- opencode models
```

The web UI has a real terminal built in (the server advertises
`persistentPty`), so the browser can do everything the CLI can.

### TLS for the console

The console's host is often private — a tailnet address, a LAN name — so no
public ACME challenge can reach it. `./scripts/tls.sh` asks cert-manager for a
small private CA and a leaf for the console's host, then writes the CA to
`~/.opencode-sandbox-ca.crt`:

```bash
./scripts/tls.sh
echo 'CONSOLE_TLS_SECRET=console-tls' >> config.env
./scripts/deploy.sh
```

The ingress gets `spec.tls` **beside** its existing http rule. Nothing is
redirected, so a client that still says `http://` keeps working; https is
opt-in per client until every one has been moved:

```bash
# ~/.ocrc for the oc CLI and mcp.sh
OC_CONSOLE=https://console.example.com
OC_CA=$HOME/.opencode-sandbox-ca.crt
```

Trust the CA on each client — the certificate is real, the signer is just not
public:

```bash
# Linux
sudo cp ~/.opencode-sandbox-ca.crt /usr/local/share/ca-certificates/
sudo update-ca-certificates

# macOS
sudo security add-trusted-cert -d -r trustRoot \
  -k /Library/Keychains/System.keychain ~/.opencode-sandbox-ca.crt

# Node, OpenCode and anything else that does not read the system store
export NODE_EXTRA_CA_CERTS=$HOME/.opencode-sandbox-ca.crt

curl --cacert ~/.opencode-sandbox-ca.crt https://console.example.com/healthz
```

`mcp.sh` and `eval.sh` read `CONSOLE_CA_FILE` (or `OC_CA`) and set
`NODE_EXTRA_CA_CERTS` and `CURL_CA_BUNDLE` themselves. A browser needs the CA
in its own store: Chromium on Linux uses `~/.pki/nssdb`
(`certutil -d sql:$HOME/.pki/nssdb -A -t "C,," -n "Sandbox CA" -i <ca>`), and
macOS uses the Keychain command above.

Only when every client is on https should a redirect be added — a Traefik
`redirectScheme` middleware, or a `web` → `websecure` redirect on the
controller. Until then **http is the rollback**:

```bash
# drop the certificate, keep the console
unset CONSOLE_TLS_SECRET          # and remove it from config.env
kubectl -n opencode-sandbox patch ingress console --type merge \
  -p '{"spec":{"tls":null}}'
```

Dropping it does not take the console down: http keeps serving, and https
falls back to the ingress controller's default certificate — which a client
that verifies certificates will reject, so move those clients back to http.

The CA and its key live in the `cert-manager` namespace as
`opencode-sandbox-ca`; keep that secret — deleting it invalidates every leaf it
signed. The leaf renews itself, and the API reference advertises `https://` as
soon as the certificate exists (`servers[0].url`).

### HTTP/3 at the edge

The public site serves **HTTP/3 over QUIC** from Traefik, with HTTP/2 and
HTTP/1.1 as fallbacks. Traefik terminates QUIC and forwards to the console over
HTTP/1.1 inside the cluster. The browser UI, the API, the SSE terminal and the
remote MCP endpoint all use the same HTTPS origin.

The deployment repository owns the Traefik `HelmChartConfig`
(`ports.websecure.http3.enabled` with `advertisedPort: 443`). It adds UDP 443 to
the Service and a `lb-udp-443` hostPort, so the LAN and Tailscale addresses both
accept QUIC. `Alt-Svc: h3=":443"` is advertised on HTTP/2.

0-RTT is deliberately **not** used for unsafe methods: early data is replayable
and has bypassed IP allow-lists in Traefik advisories. The API uses bearer
tokens, and any future 0-RTT policy must return **425 Too Early** for
`POST`/`PUT`/`PATCH`/`DELETE` carrying `Early-Data: 1`. Classic WebSocket is not
carried over HTTP/3; the browser terminal uses SSE, and the console→instance
terminal is an internal HTTP/1.1 WebSocket.

```bash
curl --http3 --cacert ~/.opencode-sandbox-ca.crt \
  -o /dev/null -w '%{http_version}\n' https://console.example.com/healthz   # 3
curl --http2 --cacert ~/.opencode-sandbox-ca.crt -sSI \
  https://console.example.com/healthz | grep -i alt-svc                     # h3=":443"
```

Rollback is one value: set `http3.enabled: false` (or remove the
HelmChartConfig). HTTP/2 and HTTP/1.1 keep serving. The UDP buffer, MTU and
Tailscale notes belong in your own deployment repository, beside the
`HelmChartConfig` they describe.

---

## Portability

Everything target specific lives in `config.env`. Nothing is hardcoded — no
IP, no namespace, no storage class, no ingress class, no image registry.

```
BASE_DOMAIN=            # empty = auto-detect <node-ip>.nip.io
NAMESPACE=opencode-sandbox
INGRESS_CLASS=          # empty = the cluster default
STORAGE_CLASS=          # empty = the cluster default
NODE_IMAGE=node:26.13.0-alpine
NODE_PORT_MIN=31000
NODE_PORT_MAX=31099
CONSOLE_NAME=console
SSH_USER=               # shown in the tunnel command; empty = whoever ran detect.sh
OPENCODE_EXPOSE=true    # expose each instance through a remote tunnel while it runs
NPM_REGISTRY=https://registry.npmjs.org
CONSOLE_IP_ALLOWLIST=   # optional CIDR list
```

`scripts/detect.sh` fills in what it can: the node's address for
`BASE_DOMAIN`, the default ingress class, the default storage class. Point
`BASE_DOMAIN` at your own DNS and the nip.io convenience disappears.

Moving to another cluster is three commands:

```bash
./scripts/detect.sh && ./scripts/build-console.sh && ./scripts/deploy.sh
```

### Two caveats

- **The cache PVC is node local** under `local-path`, so on a multi node
  cluster every instance lands on the node that holds the cache. It works, but
  it concentrates scheduling. Point `STORAGE_CLASS` at NFS or CephFS to spread
  it.
- **The npm registry has to be reachable** once, for the 97.5 MB binary. For
  an air gapped cluster, point `NPM_REGISTRY` at a mirror.

---

## Layout

```
.
├── config.env                 target specific settings (ignored)
├── API.md                     the console's HTTP API, for other agents
├── SECURITY.md                private reporting, assumptions and limits
├── CODE_OF_CONDUCT.md         the community rules
├── CONTRIBUTING.md            the two gates and the ground rules
├── ROADMAP.md                 wanted, and not built
├── CHANGELOG.md  VERSION      release notes and the version
├── LICENSE                    MIT
├── THIRD-PARTY.md             the licences of what the bundle contains
├── sandbox                    the terminal helper
├── opencode/
│   └── manifests.yaml         the instance template - the single source of truth
├── cluster/
│   ├── base.yaml              namespace, PVC, the broker and installer code, RBAC
│   ├── cache-job.yaml         the seeder job
│   └── console.yaml           the console deployment and its Role
├── installer/
│   ├── install.mjs            resolves the newest version, seeds the cache
│   └── fetch.mjs              parallel ranged download + a pure Node tar reader
├── broker/
│   └── broker.js              the secret broker
├── console/
│   ├── server.js              routing, static, terminals, pairing, tokens
│   ├── lib/
│   │   ├── core.js            config, the kubernetes client, audit
│   │   ├── auth.js            browser session and public-shell rules
│   │   ├── providers.js       presets, policy, live discovery
│   │   ├── instances.js       lifecycle, ports, ssh, usage
│   │   ├── sshca.js           the ssh certificate authority
│   │   ├── units.js           names, hosts, sizes, the template
│   │   └── v1.js              the public API, OpenAPI, the proxy
│   ├── src/                   React + Vite + Tailwind + Framer Motion + xterm
│   ├── public/                the mark, the manifest and the service worker
│   ├── dist/                  the built shell, styles and lazy terminal chunk
│   ├── make-icons.mjs         renders the PNG icons for the manifest
│   └── package.json
├── mcp/
│   └── console-mcp.mjs        MCP over stdio, zero dependencies
├── scripts/
│   ├── detect.sh  deploy.sh  build-console.sh  build-image.sh
│   ├── console-password.sh  tls.sh
│   ├── check.sh  eval.sh      the two gates
│   ├── mcp.sh                 mint a token, run the MCP server
│   └── new.sh  list.sh  rm.sh
├── oc                         the command line client
└── install.sh                 one command to put it all on a cluster
```

---

## The console stack

React 19, Vite 7, Tailwind CSS 4, Framer Motion, lucide-react. It builds to a
small shell (`app.js`, `style.css` and the HTML bootstrap, about 150 KB gzipped)
plus a lazy `TerminalPanel.js` chunk for xterm (about 86 KB gzipped) that is
fetched only when a Shell is opened. All files are mounted from ConfigMaps; no
CDN, no external requests, no runtime dependencies. The container runs a stock
public image and the app is declarative data.

To change the UI:

```bash
cd console && npm install && npm run dev     # develop
cd .. && ./scripts/build-console.sh          # rebuild and publish
```

The built artefact is committed, so a redeploy needs neither node nor npm.

---

## Security posture

| | |
|---|---|
| Console permissions | one namespace, no cluster scoped verbs; one `pods` rule (`get,list,delete`) |
| Broker permissions | `get` on exactly one secret and one configmap |
| Agent permissions | no service account token, no mounted secrets |
| Agent network | the internet, DNS, and the console only (by pod label) — every private range blocked, and instances cannot reach each other |
| Containers | root inside the container, no privilege escalation |
| Service accounts | token automount off, except a projected token in the broker only |
| Instance state | `emptyDir` by default — nothing survives the pod; a persistent instance keeps its sessions in a volume of its own |
| Instance passwords | shown in the console, never in a URL — the browser gets a session cookie |
| Response headers | CSP, nosniff, DENY framing, no-referrer, a permissions policy; a proxied file gets `default-src 'none'; sandbox` and cannot override the console's headers |

The console can create and delete workloads in its namespace. Restrict it to
your network with `CONSOLE_IP_ALLOWLIST`, or with an ingress middleware.

### The audit trail

Every action that changes something, or hands out a credential, is recorded:
instance create/destroy/restart/expose/pair/shell, sleep and wake (including a
refusal and its reason), ssh keys and certificates, providers, secrets, api
tokens, sign in and out, and every MCP tool that writes. A record carries who,
what, against which instance, and through which door:

```json
{ "at": "2026-11-14T18:34:00.517Z", "actor": "alex",
  "action": "instance.shell", "detail": "opened a shell",
  "target": "demo", "via": "console" }
```

It is kept in the `opencode-audit` Secret rather than in the console's memory,
so a rollout does not erase it — the console restores it on boot.

The **Activity** tab is the readable view. It is **searchable** across who,
what, the instance and the door — every word has to match, so `alex destroy`
finds alex's destroys rather than every line that mentions alex — and it
**pages** by the screenful (25 rows in the desktop table, 10 cards on a phone)
so a few hundred events stay readable. Group by resource, filter by actor, and
`Export` downloads what the filter shows, not the whole trail. The same records
are on `/api/audit` and `/api/v1/audit`, and in `kubectl logs` as flat `audit:`
lines.

| Where | Shape |
|---|---|
| `GET /api/audit` | `{ events: string[], records: [...], limit }` — `events` keeps the old flat lines |
| `GET /api/v1/audit` | `{ events: string[] }` |
| `kubectl logs` | `audit: <time>  <actor>  <action> [<target>]  <detail>` |

The value of a secret is never in the trail; only that the key changed.

### The headers, and what a proxied file may do

Every response carries a Content-Security-Policy, `X-Content-Type-Options:
nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, a
`Permissions-Policy` that denies the camera, the microphone and geolocation, and
`Cross-Origin-Opener-Policy: same-origin`. The page policy is `'self'` for
everything, with two deliberate concessions: inline scripts (one boot block
applies the stored theme before first paint) and inline styles (the UI sets a
few style attributes). It is pinned by a test that fails if a second inline
script appears, so the concession cannot quietly grow.

The **file proxy is stricter, and for a reason.** `/i/:name/workspace/*` serves
a file out of an instance onto the console's origin — and the console is the
thing that runs that instance's code. So a proxied file is served with
`default-src 'none'; sandbox`, and the console's own security headers win over
whatever the instance sent. The instance still decides the `Content-Type` (a png
is a png); it does not decide the policy. The Files panel only lists and
downloads, never renders inline, so nothing depends on loosening it.

### The limits, stated plainly

- The agent can **act as** the identity of a secret, against allowlisted
  hosts. That is the point of giving it access; the allowlist bounds it, it
  does not abolish it. Only allowlist hosts that do not echo request headers.
- Kubernetes Secrets are **base64, not encrypted at rest**. This stops the
  *agent* from reading them. It does not stop a cluster admin, or anyone with
  access to etcd. Encrypting etcd is a k3s configuration change that needs
  root on the host; an external vault is the stronger answer.
- The console can read and write the secret values — it is the manager. Its
  API never returns them, but the identity behind it can.

---

## Contributing and security

`CONTRIBUTING.md` covers the two gates a change has to pass. Report a suspected
vulnerability privately through `SECURITY.md` — not in a public issue, and
never with a live credential in the text. Participation is covered by
`CODE_OF_CONDUCT.md`. The project is MIT licensed; see `LICENSE`.
