# How secrets are kept out of the container

**Status:** Released in v2.0.0. Applies to `main`.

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
  loopback proxy with a placeholder key (see
  [secrets and providers](../guides/secrets-and-providers.md)).
- The Secret is mounted only into the broker container, never into the
  agent's. The broker reads those files first and falls back to the Kubernetes
  API, using a service-account token projected into the broker alone. The
  agent's container has no service-account token.
- Containers in a pod have separate mount namespaces, so there is no path to
  the value from the agent's container.
- The only channel between them is the pod's network namespace — the broker's
  HTTP API — and the broker **never returns a value**. It substitutes one into
  an outbound request and returns the response.

![Secret retrieval and reload: an admin writes a value and its allowlist into the Secret and policy ConfigMap; the broker reloads every five seconds or on a loopback call; the agent lists names and asks the broker to fetch, and the broker checks the host allowlist, substitutes the value, scrubs the response and never returns the value.](../assets/diagrams/runtime-secrets.svg)

*Figure 1 — Storing, retrieving and reloading a secret. The broker is the only
component that holds a value, and the value never crosses back to the agent.*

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
