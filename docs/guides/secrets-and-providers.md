# Manage secrets and providers

**Status:** Released in v2.0.0. Applies to `main`.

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
key**, so a prompt can use any provider without recreating the instance — the
model is a choice, not a creation-time lock. In one deployment, an instance
created on Command Code answered from OpenCode Go.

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
