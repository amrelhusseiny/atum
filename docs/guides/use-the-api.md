# Use the HTTP API

**Status:** Released in v2.0.0. Applies to `main`.

## The API

The console's UI talks to `/api/*`. **`/api/v1` is the public contract** — bearer
tokens, stable shapes, and a whole job in one call. Its spec is
`GET /api/v1/openapi.json`.

```bash
# a token, minted with the console password (shown once)
TOKEN=$(curl -s -u "$CONSOLE_USER:$PASSWORD" -X POST \
  -H 'content-type: application/json' -d '{"name":"ci","scopes":["read","write"]}' \
  http://console.<domain>/api/v1/tokens | jq -r .token)

# create, then run a prompt in build mode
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
require `provider` and `model`. An instance carries every configured provider;
a prompt naming a provider it does not carry is refused with `409`.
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
| `GET/DELETE /api/v1/instances/{name}` | one, or destroy it; `GET …?wait=30` waits for a ready replica |
| `POST /api/v1/instances/{name}/prompt` | prompt + wait; provider and model required, `agent` defaults to `build` |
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


## From another agent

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

The public contract is `/api/v1`; the OpenAPI document is served at
`https://console.<your-domain>/api/v1/openapi.json`. The console's own `/api/*`
— what the UI uses, with a session cookie or Basic auth — is documented in the
[HTTP API reference](../reference/api/index.md).

---
