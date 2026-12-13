# Troubleshoot a deployment

**Status:** Released in v2.0.0. Applies to `main`.

## When a port does not answer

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
ports — 22, 4096 and 8081 — cannot be published at all; the broker
has no inbound auth and can substitute secret values, so it must never be
reachable this way.
