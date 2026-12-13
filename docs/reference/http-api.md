# Console HTTP API

**Status:** Released in v2.0.0, with two exceptions: everything under
[Memory](#memory) and [Session history](#session-history) — including
`/api/v1/rag/*`, `/api/history/*` and `/api/v1/history/*` — is implemented on
`main` and **not in a tagged release**. See
[feature status](feature-status.md). Single-page reference: the console's
`/api` (session or Basic auth) and the public `/api/v1` (bearer token) on one
page. Split and generated in a later milestone.

The console exposes a small JSON API over HTTP. Point an agent at it and
you can create, inspect and destroy OpenCode instances remotely, without a
browser and without touching `kubectl`.

```
base url   https://console.<BASE_DOMAIN>     # e.g. https://console.example.com
browser    POST /api/login, then the HttpOnly session cookie
cli        HTTP Basic, user "opencode", password = the console password
encoding   application/json
```

The browser UI uses the login endpoint and an HttpOnly session cookie. CLI
clients can keep using HTTP Basic; the API accepts both. The shell, manifest,
service worker and icons are public so Chrome and iOS can install the PWA
before a session exists.

This file describes the console's own `/api`, the one the UI uses. The public,
token-authenticated surface is `/api/v1` (see
[use the HTTP API](../guides/use-the-api.md)), and MCP is `POST /mcp` at protocol
revision 2026-07-28 (see
[connect an agent over MCP](../guides/use-mcp.md)).

The password is the console's own — set it with:

```bash
./scripts/console-password.sh <password>
```

Everything is scoped to the console's namespace. The API can create and
delete workloads there, and nothing outside it.

---

## Endpoints

| Method | Path | Does |
|---|---|---|
| `GET` | `/healthz` | readiness; 503 while draining. **No auth.** |
| `GET` | `/livez` | liveness. **No auth.** |
| `GET` | `/` | the public PWA shell |
| `GET` | `/manifest.webmanifest` | the public PWA manifest |
| `GET` | `/sw.js` | the public service worker |
| `POST` | `/api/login` | browser username/password → HttpOnly session cookie |
| `POST` | `/api/logout` | clear the browser session |
| `GET` | `/api/state` | everything: instances, secrets, policy, settings |
| `GET` | `/api/models` | the model list the console offers |
| `GET` | `/api/system` | cpu, ram and pod count for this namespace |
| `GET` | `/api/audit` | the audit trail: `{events, records, limit}` |
| `POST` | `/api/instances` | create an instance |
| `DELETE` | `/api/instances/:name` | destroy an instance |
| `GET` | `/api/instances/:name/logs` | the instance's logs |
| `POST` | `/api/instances/:name/restart` | restart the instance's pod |
| `POST` | `/api/instances/:name/duplicate` | copy an instance |
| `POST` | `/api/instances/:name/hibernate` | stop the pod, keep every volume |
| `POST` | `/api/instances/:name/wake` | start it again from those volumes |
| `POST` | `/api/instances/:name/upgrade` | move to another OpenCode version, rolled back if it will not start |
| `GET` | `/api/versions` | the OpenCode versions seeded on the node |
| `GET` | `/api/secrets` | secret names and policy (never values) |
| `PUT` | `/api/secrets/:name` | create or update a secret |
| `DELETE` | `/api/secrets/:name` | remove a secret |
| `GET` | `/api/providers` | the provider definitions and the presets |
| `POST` | `/api/providers/test` | test a provider without saving it; returns the model list |
| `POST` | `/api/providers/refresh` | reread the model list for every provider |
| `POST` | `/api/providers/:id/refresh` | reread one provider's model list |
| `PUT` | `/api/providers/:id` | create or update a provider |
| `DELETE` | `/api/providers/:id` | remove a provider |
| `GET` | `/i/:name/open` | 302 to the instance, already signed in |
| `GET` | `/api/instances/:name/pair` | the pairing QR, as text |
| `POST` | `/api/instances/:name/pair` | roll the pod for a fresh pairing link |
| `DELETE` | `/api/instances/:name/pair` | stop exposing the instance |
| `GET` | `/api/instances/:name/ssh-key` | the private SSH key, for download |
| `GET` | `/api/instances/:name/connect` | a shell script that opens a shell on the instance |
| `GET` | `/api/instances/:name/ports` | the published ports |
| `POST` | `/api/instances/:name/ports` | publish an app: `{"port":4321,"name":"blog"}` |
| `DELETE` | `/api/instances/:name/ports/:port` | stop publishing it |
| `GET` | `/api/instances/:name/workspace` | the workspace tree, as json |
| `GET` | `/i/:name/workspace/*` | a file from the workspace |
| `POST` | `/api/instances/:name/terminal` | open a terminal inside the instance |
| `POST` | `/api/instances/:name/terminal/resize` | tell the pty its new size: `{"session","cols","rows"}` |
| `GET` | `/api/instances/:name/terminal?session=<id>` | the terminal's output, as server sent events |
| `POST` | `/api/instances/:name/terminal/input` | send keystrokes to the terminal |
| `DELETE` | `/api/instances/:name/terminal` | close the terminal session |

---

## Browser login

```bash
curl -s -c cookies.txt -H 'content-type: application/json' \
  -d '{"username":"opencode","password":"<console password>"}' \
  https://console.example.com/api/login
```

A correct login sets:

```text
oc_session=...; Path=/; Max-Age=2592000; HttpOnly; SameSite=Strict; Secure
```

The cookie is valid for 30 days, expires when the console password changes, and
is accepted anywhere HTTP Basic is accepted. `POST /api/logout` clears it.

An unauthenticated API request returns a JSON `401` and does **not** send a
browser Basic-auth challenge. Basic auth is still accepted when a client sends
it explicitly.

## `GET /healthz` and `GET /livez`

No authentication.

`/healthz` is the **readiness** probe: 200 `{"ok":true,"draining":false}` while
the console can take traffic, and **503** the moment it receives SIGTERM, so the
ingress stops routing to a draining pod before it is killed. A rollout therefore
does not drop a request.

`/livez` is the **liveness** probe: always 200 while the process is up. Point
liveness here, never at `/healthz` — a draining pod is not ready but is very
much alive, and a liveness probe on the readiness answer would restart it
mid-drain.

```json
{ "ok": true }
```

---

## `GET /api/state`

The one call that tells you everything. Poll it.

```bash
curl -s -u "$CONSOLE_USER:$PASSWORD" http://console.example.com/api/state
```

```json
{
  "instances": [
    {
      "name": "demo",
      "ready": true,
      "replicas": 1,
      "readyReplicas": 1,
      "restarts": 0,
      "phase": "Running",
      "nodePort": 31001,
      "host": "demo.example.com",
      "url": "http://demo.example.com",
      "username": "opencode",
      "password": "<generated>",
      "created": "2026-10-20T04:41:02.113Z",
      "version": "2.2.5",
      "image": "node:26.13.0-alpine",
      "model": "commandcode/deepseek/deepseek-v4-flash",
      "provider": "commandcode",
      "modelID": "deepseek/deepseek-v4-flash",
      "tunnel": false,
      "published": true,
      "exposed": false,
      "lastSession": "ses_…"
    }
  ],
  "secrets": [
    {
      "name": "GITHUB_TOKEN",
      "hosts": ["api.github.com"],
      "header": "Authorization",
      "prefix": "Bearer ",
      "description": "GitHub personal access token"
    }
  ],
  "policy": { "secrets": {}, "providers": {} },
  "namespace": "opencode-sandbox",
  "baseDomain": "example.com",
  "sshUser": "opencode",
  "models": ["opencode/big-pickle", "..."]
}
```

`username` and `password` are the instance's Basic auth credentials. Use
them to talk to the instance's own API directly.

---

## `GET /api/models`

```json
{ "models": ["opencode/big-pickle", "opencode/minimax-m3.1-flash-free", "..."] }
```

---

## `GET /api/usage`

**Unreleased in part.** The endpoint and its running-instance totals are in
v2.0.0. The `since`/`until` window and the archive-backed durable totals are
implemented on `main`, not in a tagged release; see
[feature status](feature-status.md).

Token consumption, per instance and per model, in a time window.

```bash
curl -s -u "$CONSOLE_USER:$PASSWORD" \
  'http://console.example.com/api/usage?since=2026-11-01&until=2026-11-28'
```

| query | meaning |
|---|---|
| `since` | inclusive start: ISO date or timestamp (midnight UTC), or `all`. Omitted means the beginning of the archive |
| `until` | exclusive end: ISO date or timestamp (midnight UTC). Omitted means now |
| `refresh=1` | bypass the 30 s cache |

```json
{
  "at": "2026-11-27T12:00:00.000Z",
  "range": { "since": "2026-11-01T00:00:00.000Z", "until": "2026-11-28T00:00:00.000Z", "all": false },
  "partial": true,
  "totals": { "instances": 2, "sessions": 21, "cost": 7.32, "tokens": { "input": 1, "output": 2 } },
  "instances": [{ "name": "daily-digest", "source": "archive", "cost": 4.44, "sessions": 1 }],
  "series": [{ "date": "2026-11-24", "cost": 4.44, "sessions": 1 }]
}
```

Cost, input, output and `sessions` are durable: they are read from the session
archive, so an instance that has been destroyed still answers. `reasoning`,
`cache`, `steps`, `prompts`, `tools` and `models` are only reported by a running
instance and are zero for an archived one. `source` says which side answered;
`partial` is true when the window reaches the present and a live reading is
included. A bad date, a day that does not exist, or `since` later than `until`
is a **400** naming the parameter.

---

## `GET /api/history/instances`

What the archive remembers, per instance. Destroyed sandboxes are included and
flagged: the archive exists to answer what a gone instance did.

```json
{ "instances": [
  { "name": "daily-digest", "destroyed": true, "sessions": 1, "messages": 3,
    "cost": 4.44, "keptSessions": 1, "lastUpdated": "2026-11-24T21:11:45.220Z" }
] }
```

## `GET /api/history/search`

Full-text search (SQLite FTS5) across every archived message. Returns the
snippet with the matched words between `[` and `]`, the instance and session it
came from, and whether that instance is gone.

| query | meaning |
|---|---|
| `q` | required. Words, a phrase or an id. Prefix-matched; FTS operators are text |
| `instance` | narrow to one instance |
| `since`, `until` | the same half-open window as usage (midnight UTC for a bare date) |
| `limit`, `offset` | page the matches; 20 per page, 100 maximum |

A missing `q` or a date that cannot be read is a **400** naming the parameter.

## `GET /api/history/instances/:name/sessions/:id`

One session's metadata, including `instanceDestroyed`. A session that is not in
the archive is a **404**.

## `GET /api/history/instances/:name/sessions/:id/export`

The transcript as a file. `format=md` (default) is Markdown for a person or a
fresh agent; `format=json` is the data, and `raw=1` adds the exact payload the
instance sent. The response is `text/markdown` or `application/json` with a
`content-disposition` filename — not the console's JSON envelope.

---

## `POST /api/instances`

Create an instance.

```bash
curl -s -u "$CONSOLE_USER:$PASSWORD" -X POST http://console.example.com/api/instances \
  -H 'content-type: application/json' \
  -d '{"name": "worker-1", "model": "opencode/big-pickle"}'
```

| Field | Required | Notes |
|---|---|---|
| `name` | yes | `^[a-z0-9]([-a-z0-9]*[a-z0-9])?$` — becomes the hostname |
| `model` | no | `provider/model`. Omit to use OpenCode's own default |
| `provider` | no | provider id. Required when `model` names a configured provider |
| `secrets` | no | array of named secrets the broker may use. Omit for the instance's own provider key plus all named secrets; when present, only those names and the own provider key are granted. Another provider's key is refused |
| `password` | no | Basic auth password. Generated if omitted |
| `waitSeconds` | no | 0–30. Wait for a ready replica before answering; the result then has `wait:{seconds,timedOut}` |

```json
{
  "name": "worker-1",
  "host": "worker-1.example.com",
  "url": "http://worker-1.example.com",
  "password": "<generated>",
  "version": "2.2.5",
  "image": "node:26.13.0-alpine",
  "documents": ["Secret/opencode-worker-1-auth", "..."]
}
```

Without `waitSeconds` the call returns as soon as the objects are created — the
pod is still starting. With it, the call blocks up to that many seconds and
returns the same instance with `ready` and `wait:{seconds,timedOut}`. The
instance gets its project and a first session automatically once it is up.

`409` if the name is taken, `400` if the name is invalid.

The body also takes:

| Field | Meaning |
|---|---|
| `memory` | the memory the container may use, `4Gi` by default. It is set when the container is created and cannot be changed afterwards: changing it means replacing the container, and with it the work. |
| `persistent` | `true` gives the instance volumes of its own for the sessions and the workspace, so they survive a replaced container. |

---

## `DELETE /api/instances/:name`

Destroy an instance and everything it stores.

```json
{ "name": "worker-1", "deleted": ["opencode-worker-1", "opencode-worker-1-auth", "..."] }
```

Deleting an instance that does not exist is a `200` with an empty `deleted`
array.

---

## `GET /api/instances/:name/logs`

```json
{ "logs": "server listening on http://0.0.0.0:4096\n..." }
```

The last 300 lines from the `opencode` container.

---

## `POST /api/instances/:name/restart`

Deletes the pod; the Deployment brings it back. All state is lost, as usual.

```json
{ "name": "worker-1", "restarted": 1 }
```

---

## `POST /api/instances/:name/duplicate`

Copy an instance. Same model and settings, new name, new password, its own
project and session.

```bash
curl -s -u "$CONSOLE_USER:$PASSWORD" -X POST \
  http://console.example.com/api/instances/worker-1/duplicate \
  -H 'content-type: application/json' \
  -d '{"name": "worker-2"}'
```

```json
{
  "name": "worker-2",
  "url": "http://worker-2.example.com",
  "password": "<generated>",
  "version": "2.2.5",
  "image": "node:26.13.0-alpine",
  "source": "worker-1"
}
```

---

## `GET /api/secrets`

Every value the console holds, as names and policy only — the named secrets
the agents read, and the **api keys of the providers**. Values are never
returned. `provider` names the provider a key belongs to, if any; changing
such a value here is what the next container gets.

```json
{
  "secrets": [
    {
      "name": "GITHUB_TOKEN",
      "hosts": ["api.github.com"],
      "header": "Authorization",
      "prefix": "Bearer ",
      "description": "GitHub personal access token",
      "provider": null
    },
    {
      "name": "COMMANDCODE_API_KEY",
      "hosts": ["api.commandcode.ai"],
      "header": "Authorization",
      "prefix": "Bearer ",
      "description": "Command Code api key",
      "provider": "commandcode"
    }
  ],
  "policy": { "secrets": {}, "providers": {} }
}
```

---

## `PUT /api/secrets/:name`

Create or update a secret.

```bash
curl -s -u "$CONSOLE_USER:$PASSWORD" -X PUT http://console.example.com/api/secrets/GITHUB_TOKEN \
  -H 'content-type: application/json' \
  -d '{
        "value": "ghp_...",
        "hosts": ["api.github.com", "github.com"],
        "header": "Authorization",
        "prefix": "Bearer ",
        "description": "GitHub personal access token"
      }'
```

| Field | Required | Notes |
|---|---|---|
| `value` | yes on create | **write-only.** Omit when editing to keep the current value |
| `hosts` | no | the only hosts this secret may be sent to. Empty = blocked everywhere |
| `header` | no | the header the value is injected into (default `Authorization`) |
| `prefix` | no | prepended to the value (default `Bearer `) |
| `description` | no | free text, shown in the console |

```json
{ "ok": true, "name": "GITHUB_TOKEN", "deleted": false }
```

The value is stored in a Kubernetes Secret and read by the broker sidecar
only. The containers can see the name and use the value through the broker,
but cannot read it back.

---

## `DELETE /api/secrets/:name`

```json
{ "ok": true, "name": "GITHUB_TOKEN", "deleted": true }
```

---

## `GET /api/providers`

A **provider** is an AI endpoint paired with a key. The key is stored in the
console's own secret (`opencode-secrets`), so it appears on the Secrets tab and
can be replaced there at any time. A container made with the provider gets a
config that points at the broker's loopback proxy with the placeholder key
`broker`; the real key stays in the broker and is injected into the outbound
request, so it never enters the ConfigMap.

```json
{
  "providers": [
    {
      "id": "anthropic",
      "label": "Anthropic",
      "secret": "ANTHROPIC_API_KEY",
      "baseURL": "https://api.anthropic.com",
      "header": "x-api-key",
      "prefix": "",
      "models": ["claude-opus-4-1", "claude-sonnet-4-5"],
      "package": "@opencode/ai/providers/anthropic",
      "inherit": false,
      "hasKey": true,
      "modelsAt": "2026-10-25T07:21:18.340Z"
    }
  ],
  "presets": { "anthropic": { "...": "..." } }
}
```

---

## `PUT /api/providers/:id`

Create or update a provider.

```bash
curl -s -u "$CONSOLE_USER:$PASSWORD" -X PUT http://console.example.com/api/providers/anthropic \
  -H 'content-type: application/json' \
  -d '{
        "apiKey": "sk-ant-...",
        "label": "Anthropic",
        "baseURL": "https://api.anthropic.com",
        "models": ["claude-opus-4-1", "claude-sonnet-4-5"]
      }'
```

| Field | Required | Notes |
|---|---|---|
| `apiKey` | yes, first time | the key itself. Written to the console's secret store; an absent value keeps the current key |
| `baseURL` | yes | the upstream API base the broker talks to, usually ending in `/v1`. A trailing `/chat/completions` is normalized away |
| `secret` | no | the name the key is kept under (default `<ID>_API_KEY`) |
| `models` | no | offered when creating an instance; leave it out or empty to use the endpoint's list |
| `label` | no | free text |
| `package` | no | the runtime package (`@opencode/ai/providers/openai-compatible` by default) |
| `inherit` | no | `true` for a catalog provider: keep its own per-model routing, route through the broker proxy (OpenCode Go) |

`models` is a snapshot: after a save, and whenever the list is older than ten
minutes, the console reads `<baseURL>/models` and replaces it. The response
includes a `refresh` object with `ok`, `status`, `error`, `hint`, `count` and
`models`. A failed refresh is reported to the form and keeps the stored list;
it is not converted into a successful save. Every instance created afterwards
carries the list as it is at that moment, with the endpoint's own names, and
the Claude-style models an endpoint marks as `/messages`-only get
`@opencode/ai/providers/anthropic-compatible` for themselves.

Then create an instance on it:

```bash
curl -s -u "$CONSOLE_USER:$PASSWORD" -X POST http://console.example.com/api/instances \
  -H 'content-type: application/json' \
  -d '{"name":"paid", "provider":"anthropic", "model":"claude-opus-4-1"}'
```

The instance's config then carries the broker proxy, not the key:

```json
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

A catalog provider gets the same loopback proxy and placeholder, while keeping
its own per-model routing:

```json
{
  "providers": {
    "opencode-go": {
      "name": "OpenCode Go",
      "settings": {
        "baseURL": "http://127.0.0.1:8081/proxy/opencode-go",
        "apiKey": "broker"
      }
    }
  }
}
```

---

## `POST /api/providers/test`

Test a provider with the values currently in the form, without saving or
returning the key. If `apiKey` is omitted and `id` names an existing provider,
the stored key is used. The response lists the models the endpoint returned,
so the console can fill the Models field instead of asking for them by hand.

```bash
curl -s -u "$CONSOLE_USER:$PASSWORD" -X POST \
  http://console.example.com/api/providers/test \
  -H 'content-type: application/json' \
  -d '{
        "id": "arliai",
        "baseURL": "https://api.arliai.com/v1",
        "header": "Authorization",
        "prefix": "Bearer ",
        "apiKey": "..."
      }'
```

Success:

```json
{
  "ok": true,
  "status": 200,
  "url": "https://api.arliai.com/v1/models",
  "elapsedMs": 184,
  "models": ["DeepSeek-V4.1-Flash-1017", "Qwen3.8-Flash-Next"],
  "count": 2
}
```

Failure:

```json
{
  "ok": false,
  "status": 404,
  "url": "https://api.arliai.com/v1/chat/completions/models",
  "elapsedMs": 92,
  "error": "Not Found",
  "hint": "Check the base URL path. It usually ends at /v1, not /v1/chat/completions."
}
```

The request is server-side, follows no redirects, and times out after 15
seconds. The API key is never included in the response.

---

## `POST /api/providers/:id/refresh`

Reread one provider's `<baseURL>/models`, replace its stored model list, and
record `modelsAt`. This is the per-provider **Refresh models** button.

```json
{
  "ok": true,
  "id": "arliai",
  "status": 200,
  "url": "https://api.arliai.com/v1/models",
  "elapsedMs": 165,
  "count": 168,
  "models": ["..."],
  "modelsAt": "2026-11-04T08:12:00.000Z"
}
```

A failure returns `ok:false`, the HTTP status, an error and a hint; the old
list stays in place.

---

## `POST /api/providers/refresh`

Reread every provider sequentially and return:

```json
{
  "results": [
    { "ok": true, "id": "commandcode", "count": 97, "models": ["..."] },
    { "ok": false, "id": "openrouter", "status": 429, "error": "Too Many Requests" }
  ]
}
```

---

## `DELETE /api/providers/:id`

```json
{ "ok": true, "id": "anthropic", "deleted": true }
```

---

## `GET /i/:name/open`

Not really an API call — it is what the console's **Open** button hits, and
it is the easiest way for a harness to get a signed-in session for an
instance.

**As JSON** — one call, get a usable token:

```bash
curl -s -H "Accept: application/json" -u "$CONSOLE_USER:$PASSWORD" \
  http://console.example.com/i/demo/open
```

```json
{
  "name": "demo",
  "url": "http://demo.example.com",
  "host": "demo.example.com",
  "token": "<session token>",
  "username": "opencode",
  "password": "<generated>"
}
```

The token works in **two** places, and one place it does not:

| Use | Header | Works |
|---|---|---|
| Basic auth | `Authorization: Basic base64("opencode:<token>")` | yes |
| Session cookie | `Cookie: opencode_session=<token>` | yes |
| Bearer token | `Authorization: Bearer <token>` | **no** |

```bash
# as the basic auth password
curl -s -u "opencode:$TOKEN" http://demo.example.com/api/info
```

**As a browser** — the default is a `302` to a pairing URL that signs the
browser in with a cookie:

```
Location: http://demo.example.com/auth/connect/<code>
```

A harness does not need the redirect — use the JSON form above, or just take
the credentials from `/api/state`.

---

## `GET /api/instances/:name/pair`

The pairing link and the QR, as the instance printed them.

```json
{
  "exposed": true,
  "state": "ready",
  "url": "https://<tunnel-host>/auth/connect/<pairing-code>",
  "output": "  ==> exposing the server through a remote tunnel\n\n  https://...\n\n  ████████...\n"
}
```

The link carries a bearer pairing code: it is a credential for as long as the
instance runs, so it is printed in the response and not logged. `state` is
`off`, `starting` or `ready`.

---

## `POST /api/instances/:name/pair`

Roll the pod, which hands out a **fresh** pairing link and a new tunnel.

```json
{ "name": "demo", "exposed": true }
```

> The instance is exposed to the internet while this is on. The traffic is end
> to end encrypted and access still requires the instance password, but the
> server is reachable from anywhere while the container runs. Set
> `OPENCODE_EXPOSE=false` in `config.env` to keep instances on the cluster
> network only.

---

## `DELETE /api/instances/:name/pair`

Stop exposing the instance. The pod rolls without the tunnel.

```json
{ "name": "demo", "exposed": false }
```

---

---

## `GET /api/instances/:name/ssh-key`

The instance's **private SSH key**, as a download.

```bash
curl -s -u "$CONSOLE_USER:$PASSWORD" \
  http://console.example.com/api/instances/demo/ssh-key \
  -o opencode-demo.key
chmod 600 opencode-demo.key
ssh -i opencode-demo.key -p 31001 root@demo.example.com
```

The key is generated when the instance is created, and only the public half
ever reaches the pod. The container's sshd accepts that key and nothing
else — password logins are refused.

---

## The published ports

An instance can serve a page — a server the agent started, or a file it
wrote. The console publishes those ports and proxies them, so **nothing new
is exposed**: no hostname, no node port, and the console's password stays
the only key.

The ports live in a ClusterIP service per instance (`opencode-demo-web`). A
NodePort service would give every port a node port as well, which would put
the app on the node's address — outside the console's password.

### `GET /api/instances/:name/ports`

```bash
curl -s -u "$CONSOLE_USER:$PASSWORD" \
  http://console.example.com/api/instances/demo/ports
```

```json
{ "name": "demo", "ports": [{ "port": 3000, "label": "" }] }
```

### `POST /api/instances/:name/ports`

Publishes a port. The app must listen on `0.0.0.0` inside the pod.

```bash
curl -s -u "$CONSOLE_USER:$PASSWORD" -X POST \
  http://console.example.com/api/instances/demo/ports \
  -H 'content-type: application/json' -d '{"port":3000}'
```

The ports the platform uses are refused with `400`: the sshd (`22`), the
OpenCode server (`4096`) and the secret broker (`8081`). The broker has no
inbound auth and can substitute secret values, so it must never be reachable
this way.

### `DELETE /api/instances/:name/ports/:port`

```bash
curl -s -u "$CONSOLE_USER:$PASSWORD" -X DELETE \
  http://console.example.com/api/instances/demo/ports/3000
```

### `GET /i/:name/port/:port/*`

The page itself. The console fetches it from the instance and streams it
back, rewriting root relative urls (`/assets/x.js`) so the app's assets and
api calls keep working. The console's own `Authorization` and `Cookie`
headers are **not** forwarded — the app never sees the console's password.

```bash
curl -s -u "$CONSOLE_USER:$PASSWORD" \
  http://console.example.com/i/demo/port/3000/
```

A port that is not published answers `404`. An app that does not answer
gives `502`, and one that takes too long gives `504` (30 s).

The app's own policy is adjusted on the way through: `X-Frame-Options` is
dropped, `frame-ancestors` is set to the console, and the hash of the small
script that keeps the app's own urls inside the proxy is allowed. Without
that, an app that says `frame-ancestors 'none'` — most of them — would show
nothing at all.

### `GET /i/:name/local/:port/*`

The same, but through an **ssh tunnel** into the instance, so a port that is
not published is reachable too — and an app that listens on `127.0.0.1`
inside the container, which no service can reach.

```bash
curl -s -u "$CONSOLE_USER:$PASSWORD" \
  http://console.example.com/i/demo/local/8080/
```

The console opens the tunnel when it is first needed, keeps it for ten
minutes after the last request, and closes it again. The ports the platform
uses (22, 4096, 8081) are refused here as well: `400`.

---

## The terminal

A real shell inside the instance, over the OpenCode server's own PTY. The
console holds the websocket and relays it, so a harness can drive it too.

### `POST /api/instances/:name/terminal`

Opens a PTY in the instance's workspace and returns a session. It accepts
`{"cols":120,"rows":40}` and sizes the pty to them.

```bash
curl -s -u "$CONSOLE_USER:$PASSWORD" -X POST \
  http://console.example.com/api/instances/demo/terminal \
  -H 'content-type: application/json' -d '{"cols":120,"rows":40}'
```

```json
{ "session": "t_3z55fpnv", "ptyID": "pty_01", "title": "Terminal" }
```

The size matters: a full-screen TUI draws its layout from the rows and the
columns the pty reports, and without an explicit size it draws for 80x24
whatever the panel is. `stty size` inside the shell is the check.

### `POST /api/instances/:name/terminal/resize`

Tells the pty its new size, `{"session","cols","rows"}`, which the console
forwards to the instance's own `PUT /api/pty/{id}`. The console's panel sends
this when the window, the visual viewport, or the panel itself changes.

```bash
curl -s -u "$CONSOLE_USER:$PASSWORD" -X POST \
  http://console.example.com/api/instances/demo/terminal/resize \
  -H 'content-type: application/json' \
  -d '{"session":"t_3z55fpnv","cols":140,"rows":45}'
```

### `GET /api/instances/:name/terminal?session=<id>`

The output, as server sent events. Each `data:` field is a JSON string with
the raw terminal output, escape sequences and all — write it straight into
xterm.js.

```
data: "opencode-demo:/workspace# \u001b[6n"

event: control
data: {"cursor":0}

event: close
data:
```

`event: control` carries the instance's control messages (the cursor
position). They are not terminal output and must not be painted.

### `POST /api/instances/:name/terminal/input`

Sends keystrokes. `data` is the raw string the terminal produced: a
character, a control sequence, a paste.

```bash
curl -s -u "$CONSOLE_USER:$PASSWORD" -X POST \
  http://console.example.com/api/instances/demo/terminal/input \
  -H 'content-type: application/json' \
  -d '{"session":"t_3z55fpnv","data":"ls -la\r"}'
```

### `DELETE /api/instances/:name/terminal`

Closes the session and the PTY behind it. A session with no listener for a
minute is closed anyway, so a page that crashes does not hold a shell forever.

```bash
curl -s -u "$CONSOLE_USER:$PASSWORD" -X DELETE \
  http://console.example.com/api/instances/demo/terminal \
  -H 'content-type: application/json' \
  -d '{"session":"t_3z55fpnv"}'
```

---

## Hibernate and wake

`POST /api/instances/:name/hibernate` scales the instance's Deployment to zero
replicas. The pod and its RAM go away; the Deployment, Service, Ingress,
Secrets, ConfigMap, NodePorts and persistent volumes stay, and the console shows
**Asleep**. `POST /api/instances/:name/wake` scales it back to one and waits for
readiness.

Hibernate is refused with `409` unless the workspace and the session history
are both persistent volume claims. A disposable instance keeps them in the pod,
so sleeping it would delete its work, and the refusal says so and says what to
do instead — create a persistent instance and move the work there. An existing
instance cannot be converted, because its volumes are fixed when its pod is
created.

Sleeping closes any shells the console had open in that instance. Sleeping twice
and waking twice are no-ops, and the volumes are read back on wake.

The same two actions exist on `/api/v1/instances/:name/hibernate` and
`/api/v1/instances/:name/wake`, and instances carry `hibernated` and
`hibernatedAt` in the list.

---

## Upgrading an instance

`POST /api/instances/:name/upgrade` with `{"version": "2.2.7"}`. Omit the
version to take the newest one already seeded on the node.

The version is seeded into the shared cache first, then the binary mount and
`OPENCODE_VERSION` are patched and the pod is replaced. The call waits up to
`waitSeconds` (5–300, default 60) for the instance to become ready.

If it does not become ready, the previous version is put back and the call
fails with `502`:

```json
{
  "error": "demo did not become ready on 9.9.9; it was put back on 2.2.7. ..."
}
```

That is the point of the route: a version that cannot start must not leave a
working instance down. A **downgrade** is allowed — it is the rollback path.

Refused with `409` when the instance is asleep (wake it first), already runs the
requested version, or the value is not a version. The version becomes a
directory name and a mount subpath, so it is validated strictly.

`GET /api/versions` answers what can be targeted:

```json
{ "versions": ["2.1.2", "2.2.7", "2.3.0"], "newest": "2.3.0",
  "inUse": { "2.1.2": 2, "2.2.7": 2 } }
```

The same pair exists on `/api/v1/instances/:name/upgrade` and
`/api/v1/versions`, and as the MCP tools `console_upgrade_instance` and
`console_versions`.

---

## Health

Every instance in `/api/state` carries a diagnosis, not just numbers:

```json
{ "health": { "state": "crashloop", "since": "…", "reason": "crash looping: 3 restarts, last Error" } }
```

The states are `ok`, `starting`, `degraded`, `crashloop`, `down` and `asleep`.
`starting` exists so a fresh pod does not flash red for its first few seconds;
`asleep` exists so a deliberately stopped instance is not reported as broken.
Transitions are recorded in the audit trail as `instance.health.<state>`.

---

## Memory

A small document store with embeddings. Flat, with tags; written on demand, never
indexed automatically.

### `PUT /api/v1/rag/documents/:id`

```json
{ "text": "Deploy with make deploy; it rolls the pod and waits.",
  "title": "Deploying", "tags": ["docs","ops"], "source": "handbook",
  "scope": "team-a", "ifVersion": 1 }
```

`text` is required and limited to 256 KiB. The text is chunked and embedded.
**Only the chunks whose text changed are re-embedded**, so re-saving an unchanged
document costs nothing — the answer says `unchanged: true` and `embedded: 0`.
A first write is version 1; an overwrite archives the replaced text under the
number it held and increments `version`.

`scope` is a namespace label; a new document defaults to `shared`, and an
existing document keeps its scope. A put cannot move one between scopes
(`409 scope_conflict`). `ifVersion` is optimistic concurrency: `0` creates only
if the id is absent, `N` replaces only version `N`, and a stale write is
`409 version_conflict` with `expected` and `actual`. A put may also return
`similarTo`, a warning about near-identical documents in the same scope; they
are never merged.

```json
{ "id": "deploy-notes", "scope": "team-a", "version": 2, "archived": 1,
  "chunks": 1, "embedded": 1, "reused": 0, "dimensions": 4096,
  "unchanged": false, "similarTo": [] }
```

### Reading documents

`GET /api/v1/rag/documents/:id` returns the text, `scope`, current `version`
and the archived version list. `GET /api/v1/rag/documents/:id/versions/:n`
returns an archived copy; asking for the current number returns the live text
with `current: true`. An optional `?scope=` makes a mismatched read a 404.

`POST /api/v1/rag/documents/batch` takes `{ "ids": ["a","b","c"] }` — up to 50 —
and returns full documents in that order plus `missing` for ids that do not
exist. One request instead of one per id.

### `POST /api/v1/rag/search`

```json
{ "query": "how do I release a version?", "mode": "hybrid", "limit": 3,
  "tags": ["ops"], "anyTag": false, "minScore": 0.3, "scope": "team-a" }
```

`mode` is one of:

- `hybrid` (default) — exact id/title (weighted), literal and semantic lists
  fused by reciprocal rank. This is the mode to use for an identifier.
- `semantic` — cosine similarity over the vectors.
- `literal` — an exact substring scan; no embedding request.

Returns document pointers with the matching passages, not the whole text — that
is what `GET /documents/:id` is for.

```json
{ "query": "…", "mode": "hybrid", "scope": "*", "scoreKind": "rrf",
  "matches": 2, "truncated": false, "margin": 0.0161, "weak": false,
  "weakReason": "",
  "results": [ { "id": "release", "title": "Releasing", "tags": ["ops"],
                 "scope": "shared", "version": 3, "score": 0.0645,
                 "scoreKind": "rrf", "exact": false,
                 "matches": [{ "ordinal": 0, "text": "…" }] } ] }
```

Scores are **not probabilities and are not comparable across modes**. Cosine
scores are model- and corpus-dependent; literal scores are hit counts; `hybrid`
scores are reciprocal-rank sums. Every result names its `scoreKind`, and the
response reports `margin` (the gap between the first two results) and `weak`
(the gap is too small to choose) instead of claiming a calibrated threshold.

`limit` is 1–50 (default 8). `tags` matches a document carrying **any** of them
by default; pass `anyTag: false` to require all of them. `minScore` drops weaker
cosine matches. `scope` narrows the namespace; omitting it reads all scopes.
`caseSensitive` applies to literal matching, which is case-insensitive by
default.

### `POST /api/v1/rag/scan`

```json
{ "term": "RAG_SCHEMA_VERSION", "scope": "team-a", "context": 80, "limit": 20 }
```

Finds every literal occurrence of `term`, with character offsets and a
printable `snippet` per hit, without an embedding request. `limit` is 1–50
documents; `context` is 0–400 characters around each hit.

Errors on this API are always `{code, message, hint}`.

### Who may do what

| Role | read | write | delete |
|---|---|---|---|
| `admin`, `operator` | yes | yes | yes |
| `viewer` | yes | no | no |
| `agent` | yes | yes | **no** |

Delete is its own capability so that an agent, which may legitimately write, cannot
erase what another agent wrote.

The same surface exists on the console's own API under `/api/rag/*`, and as the
MCP tools `rag_put`, `rag_get`, `rag_get_many`, `rag_list`, `rag_search`,
`rag_scan`, `rag_delete` and `rag_status`.

### Backup and restore

A whole-store operation, not a document one. It needs the `admin` role: `backup:read`
to export, `backup:write` to import. A write-scoped API token maps to `operator`
and holds neither capability.

`GET /api/v1/rag/export` returns `application/gzip` with a
`content-disposition: attachment; filename="rag-<stamp>.db.gz"`: a consistent
SQLite snapshot made with `VACUUM INTO` while the store is open. It holds the
documents, chunks, vectors and versions, and its `meta` table records the
embedding provider, model and dimensions.

`POST /api/v1/rag/import?mode=merge|replace` accepts that file, gzipped or raw
(the gzip magic is detected), up to `BACKUP_MAX_BYTES` (2 GiB by default). It
checks SQLite integrity, the schema version and the expected tables, then copies
with SQL:

- `merge` (default) inserts only ids the store does not already have.
- `replace` lets the backup win for the ids it contains; those documents' old
  chunks are removed first. A document the backup does not mention is untouched.

Vectors are refused when the backup's provider, model or dimensions differ from
this console's (`409 model_mismatch` / `409 dimension_mismatch`), because 4096
floats from one model and 4096 from another are not comparable.
`?allowModelMismatch=1` overrides the check for a text-only restore; the text is
valid, the vectors will not rank correctly. The answer is
`{ok, mode, imported:{documents,chunks,versions,added}, source:{provider,model,dimensions}}`.

Both operations also exist on the console mount (`/api/rag/export`,
`/api/rag/import`), which accepts the console session or HTTP Basic; `/api/v1`
is bearer-only.

---

## Session history

A copy of every instance's OpenCode sessions, kept after the sandbox that
produced them is destroyed. The engine syncs on its own — each running
instance's event stream, with polling as the fallback — so these routes read
what it holds; `POST /api/v1/history/sync` is the operator's nudge when waiting
is not an option.

### `POST /api/v1/instances` with the two switches

`memoryTools` and `archive` are decided at creation, both default `true`, and
both are echoed in the answer (`memoryEnabled`, `archiveEnabled`) and in the
instance list (`memory`, `archive`). `memoryTools: false` mints no console
credential for the sandbox and puts no `mcp` block in its config;
`archive: false` keeps its sessions out of the central archive for good —
including the full sync that runs immediately before a destroy.

`POST /api/instances/:name/duplicate` inherits both switches from its source,
and reads them as `false` if the source's deployment cannot be read: a copy can
be granted them deliberately, but never by omission.

### `GET /api/v1/history/status`

`{instances, alive, destroyed, sessions, deletedSessions, messages, bytes,
lastSync}` plus an `engine` row per instance: the mode it is in (`events` or
`poll`), when its sync last succeeded, and the last error if it did not.

### `GET /api/v1/history/instances/:name/sessions`

Live sessions first, then those the instance left behind (`sourceDeleted:
true`), each with `id`, `title`, `agent`, `created`, `updated`, `messages`,
`cost`, `tokensIn`, `tokensOut`. `?limit=` (1–200, default 50), `?offset=`.

### `GET /api/v1/history/instances/:name/sessions/:id/messages`

The transcript, oldest first, with a cursor: `{data, total, nextCursor}`. Each
message carries `id`, `type` (as the instance spelled it), `time`, and `text` —
the readable part. `?raw=1` also includes the exact payload the instance sent.
Available for destroyed instances too; that is the point.

### `POST /api/v1/history/sync`

Sync every running instance now, or one with `{"name":"demo"}`. Requires the
operator role: it talks to every running instance, and an agent has no business
triggering that.

### Who may do what with the archive

| Role | read the archive | trigger a sync |
|---|---|---|
| `admin`, `operator` | yes | yes |
| `viewer`, `agent` | yes | no |

### Backup and restore the archive

`GET /api/v1/history/export` returns a gzipped SQLite snapshot
(`sessions-<stamp>.db.gz`) of `instances`, `sessions` and `messages`, with the
archive's `user_version`. Admin only (`backup:read`).

`POST /api/v1/history/import?mode=merge|replace` accepts it back, gzipped or
raw, up to `BACKUP_MAX_BYTES`. The schema is checked: an older backup is
migrated, a newer one is refused with `409 schema_newer`. Copying is by
`(instance, session, message)`; `sync_state` is not imported, because it says
what this console's engine did, not what the archive holds. The existing FTS
triggers index the imported messages, and `source_deleted` survives.

- `merge` (default) keeps local rows and adds missing ids.
- `replace` lets the backup win for the ids it contains.

Both are admin-only (`backup:write`) and neither deletes a row the backup never
mentioned. The console mounts are `/api/history/export` and
`/api/history/import` (session or Basic); `/api/v1` is bearer-only. A
per-session Markdown/JSON export is still available at
`/api/v1/history/instances/{name}/sessions/{id}/export`.

---

## The audit trail

Every action that changes something, or hands out a credential, is recorded. The
record carries who, what, the instance it touched, and the door it came through.

```json
{ "at": "2026-11-14T18:34:00.517Z", "actor": "alex",
  "action": "instance.shell", "detail": "opened a shell",
  "target": "demo", "via": "console" }
```

`GET /api/audit` answers `{ events, records, limit }`. `records` is the trail as
objects; `events` is the same trail as the flat lines it has always been, so a
reader that parsed the string form keeps working. `GET /api/v1/audit` answers
`{ events }`.

The console's Activity panel searches this trail and pages it (25 rows in the
desktop table, 10 cards on a phone) without another request: it reads the
trail once and narrows it in the page, because the console bounds the trail
itself. A client doing the same thing should read `/api/audit` once and filter
locally rather than polling.

The trail is kept in the `opencode-audit` Secret and restored when the console
starts, so a rollout does not erase it. A refused action is recorded too — an
attempt to sleep a disposable instance is `instance.hibernate.refused` with its
reason and a `409` status. A secret's value is never in the trail; only that the
key changed.

---

---

## Errors

Every failure is `{"error": "..."}` with a status code:

| Code | When |
|---|---|
| `400` | invalid instance name, missing secret value |
| `401` | missing or wrong session cookie / Basic auth |
| `404` | unknown route |
| `409` | an instance with that name already exists |
| `500` | anything unexpected — the message is in `error` |
| `502` | the instance did not answer |

---

## A harness in practice

```python
import os, time, base64, json, urllib.request

BASE  = "http://console.example.com"
AUTH  = base64.b64encode(f"opencode:{os.environ['CONSOLE_PASSWORD']}".encode()).decode()

def call(path, method="GET", body=None, accept="application/json"):
    req = urllib.request.Request(
        BASE + path, method=method,
        data=json.dumps(body).encode() if body else None,
        headers={"authorization": f"Basic {AUTH}", "accept": accept,
                 "content-type": "application/json"},
    )
    with urllib.request.urlopen(req) as r:
        return json.loads(r.read() or "{}")

# create and wait
inst = call("/api/instances", "POST", {"name": "harness", "model": "opencode/big-pickle"})
while True:
    state = call("/api/state")
    mine = next(i for i in state["instances"] if i["name"] == "harness")
    if mine["ready"]:
        break
    time.sleep(2)

# talk to the instance directly
headers = {"authorization": "Basic " + base64.b64encode(
    f"{mine['username']}:{mine['password']}".encode()).decode()}
req = urllib.request.Request(mine["url"] + "/api/info", headers=headers)
print(json.loads(urllib.request.urlopen(req).read()))

# or get a session token for the instance, usable as the basic auth password
tok = call("/i/harness/open")
req = urllib.request.Request(mine["url"] + "/api/info", headers={
    "authorization": "Basic " + base64.b64encode(
        f"opencode:{tok['token']}".encode()).decode()})
print(json.loads(urllib.request.urlopen(req).read()))

# clean up
call("/api/instances/harness", "DELETE")
```

The same thing in shell:

```bash
PASSWORD=<the console password>
C=http://console.example.com
AUTH="opencode:$PASSWORD"

curl -s -u "$AUTH" -X POST $C/api/instances \
  -H 'content-type: application/json' \
  -d '{"name":"harness","model":"opencode/big-pickle"}'

curl -s -u "$AUTH" $C/api/state | jq '.instances[] | {name, ready, url}'

curl -s -u "$AUTH" -X DELETE $C/api/instances/harness
```

### Driving the instance itself

The console hands you the instance's credentials, so a harness can skip the
console entirely for anything the instance exposes — sessions, prompts, the
terminal:

```bash
# the instance's own API, using the credentials from /api/state
curl -s -u "opencode:$INSTANCE_PASSWORD" http://demo.example.com/api/session

# a one-shot task inside the container
kubectl -n opencode-sandbox exec deploy/opencode-demo -- opencode run "your prompt"
```

Secrets, though, stay behind the broker. The harness never sees a value —
it can only ask the broker to use one:

```bash
curl -s -X POST http://127.0.0.1:8081/fetch \
  -H 'content-type: application/json' \
  -d '{"url":"https://api.github.com/user","secret":"GITHUB_TOKEN"}'
```
