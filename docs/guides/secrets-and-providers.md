# Manage secrets and providers

**Status:** Released in v2.0.0. Applies to `main`.

## Add a provider in the console

1. Open **Providers** and choose a preset, or **Custom (OpenAI-compatible)**.
2. Enter the API base URL. For an OpenAI-compatible endpoint this is the part
   before `/chat/completions`, usually ending in `/v1` — for example
   `https://api.example.com/v1`. A pasted completion URL is normalized, but a
   wrong path is reported rather than saved as if it worked.
3. Paste the key. It is written to the console's secret store and never read
   back through any API.
4. Press **Test connection**. The form reports the HTTP status, the latency and
   the model count, and fills the Models field from the endpoint's `/models`
   response.
5. Save. A save also refreshes the list; a failed refresh is returned to the
   form instead of becoming a silent success.

The model list is not typed by hand. It is read from the provider, free models
first, and only models that can call tools are kept. Refresh it when the
endpoint adds or retires models; an already-running container keeps the list it
was created with.

## Providers: the key stays in the broker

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
for all of them. Models an endpoint adds or retires need no edit here: refresh the list and the
next container carries it. A running container keeps the list it was created
with.

Replace a key on the **Secrets** or **Providers** tab and the broker reloads it
within a few seconds, so a running container uses the new value without being
recreated.

A new instance carries **every configured provider**, and is granted **every
key**. That is what puts each provider in the instance's configuration; it is
not a per-prompt model switch. A prompt runs the model fixed at creation — see
[the API guide](use-the-api.md#the-api) — so changing models means a new
instance.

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

## Add or rotate a provider through the API

The console form and the API write the same store. A provider id is a lowercase
DNS label; the key is optional on an update, because an absent value means
"keep the current key":

```bash
curl -sS -u "$CONSOLE_USER:$CONSOLE_PASSWORD" -X PUT \
  -H 'content-type: application/json' \
  -d '{"label":"Example","baseURL":"https://api.example.com/v1",
       "apiKey":"<provider-key>","models":["example-small"]}' \
  http://console.example.com/api/providers/example
```

A successful save returns `{"ok":true,"id":"example","deleted":false,...}` and a
`refresh` block. `refresh.ok` is the provider's model-discovery result: a
`false` there means the provider is stored but the endpoint did not answer as
expected, so the next instance carries the last known list. Test before saving
if you want the failure without a write:

```bash
curl -sS -u "$CONSOLE_USER:$CONSOLE_PASSWORD" -X POST \
  -H 'content-type: application/json' \
  -d '{"baseURL":"https://api.example.com/v1","apiKey":"<provider-key>"}' \
  http://console.example.com/api/providers/test
# {"ok":true,"status":200,"elapsedMs":...,"models":[...],"count":N}
```

`POST /api/providers/{id}/refresh` rereads one provider; `POST
/api/providers/refresh` rereads all of them. Rotating a key is the same `PUT`
with a new `apiKey`; the broker reloads its secrets every five seconds, so a
running instance uses the new value without being recreated.

Removing a provider with `DELETE /api/providers/{id}` does **not** remove the
key from the secret store. Delete the secret named in the provider record
(`DELETE /api/secrets/<secret>`) if you want the value gone as well.

## Named secrets

A named secret is for a credential an agent should use but not read — a Git
token, a package-registry token, an internal API key. It is stored write-only
and injected only into requests whose host matches its allowlist:

```bash
curl -sS -u "$CONSOLE_USER:$CONSOLE_PASSWORD" -X PUT \
  -H 'content-type: application/json' \
  -d '{"value":"<token>","hosts":["api.github.com"],
       "header":"Authorization","prefix":"Bearer "}' \
  http://console.example.com/api/secrets/GITHUB_TOKEN
# {"ok":true,"name":"GITHUB_TOKEN","deleted":false}
```

`GET /api/secrets` lists the names, their allowed hosts and their descriptions,
never the values. `atum secrets` prints the same names and hosts. An update that
omits `value` keeps the existing value and changes only the hosts, header or
prefix, so editing an allowlist cannot silently blank a credential.

The allowlist is a host check, not a path or method check: a secret allowed for
`api.github.com` can be substituted into any request the broker makes to that
host. Keep the list narrow and rotate the value if a host is compromised.

## What can go wrong

| Symptom | Likely cause | What to do |
|---|---|---|
| `Test connection` is `401` or `403` | the key is wrong, expired, or the endpoint wants a different header | check the key and the preset's header; try the provider's own console |
| `404` from `/models` | the base URL includes a path the endpoint does not serve | use the API base, usually ending in `/v1`, not `/chat/completions` |
| The model list is empty | the endpoint offers no tool-capable models, or the response is not the expected OpenAI shape | try the provider's own model list; only tool-capable models are carried |
| A save succeeds but `refresh.ok` is false | the provider is stored; discovery failed | fix the URL/key, then **Refresh models** |
| A running instance cannot see a new model | its config was written at creation | create a new instance, or use a model the existing config carries |
| The broker answers `404 has no usable secret` | the provider is not in the instance's grant, or the host is not allowlisted | recreate the instance with the provider, or fix the secret's hosts |
| A secret is not substituted | host, header or prefix does not match the request | check the policy on the Secrets tab |

The operator responsibility is larger than the UI suggests: every instance
carries every configured provider and is granted every key. One prompt-injected
agent can spend every provider you have. Keep the deployment single-user, keep
the key list small, and use a v1 create's `secrets` field or a narrow named
secret when an agent does not need everything.
