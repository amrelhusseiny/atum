# Isolation, network and limits

**Status:** the isolation controls on this page are released in v2.0.0. The two
per-instance switches (**Memory tools**, **Session history kept**) ship with the
memory store and the archive, which are implemented on `main` and **not in a
tagged release** — see [feature status](../reference/feature-status.md).

## Security posture

| | |
|---|---|
| Console permissions | one namespace, no cluster scoped verbs; one `pods` rule (`get,list,delete`) |
| Broker permissions | `get` on exactly one secret and one configmap |
| Agent permissions | no service-account token, no mounted secret store; one publish token in its environment |
| Agent network | the internet, DNS, and the console only (by pod label) — every private range blocked, and instances cannot reach each other |
| Containers | root inside the container, no privilege escalation |
| Service accounts | token automount off, except a projected token in the broker only |
| Instance state | `emptyDir` by default — nothing survives the pod; a persistent instance keeps its sessions in a volume of its own |
| Instance passwords | shown in the console, never in a URL — the browser gets a session cookie |
| Response headers | CSP, nosniff, DENY framing, no-referrer, a permissions policy; a proxied file gets `default-src 'none'; sandbox` and cannot override the console's headers |

The console can create and delete workloads in its namespace.

![Security boundaries: untrusted browser, API and app pages cross an ingress; the console holds namespace authority, the users and token stores and the SSH CA; the Kubernetes API holds Secrets base64 encoded; the sandbox pod is untrusted code where the agent has no service-account token and only the broker holds values and a one-hour projected token.](../assets/diagrams/structural-trust.svg)

*Figure 1 — Trust boundaries. The diagram shows where authority and secret
values live; the red dashed boxes are separate trust boundaries, not separate
clusters.*

## Known limitation — no built-in IP allowlist

The console does not filter callers by source address. Restricting who can reach
it is the operator's job: put it on a private network or tailnet, or add an
Ingress middleware. A `CONSOLE_IP_ALLOWLIST` setting is **not implemented**;
earlier documentation described one, which was wrong. It is tracked in
[`ROADMAP.md`](../../ROADMAP.md).


## What a sandbox may do with the console

Every instance is created with two switches, both **on** by default and both
recorded on the instance:

| Switch | On | Off |
|---|---|---|
| **Memory tools** | the sandbox's agent gets `rag_put`, `rag_get`, `rag_get_many`, `rag_list`, `rag_search`, `rag_scan`, `rag_status`, over MCP | no console credential at all |
| **Session history kept** | the console copies this instance's sessions into the archive, and keeps them after destroy | nothing is copied, at any point — including the final sync before destroy |

```bash
curl -u "$USER:$PASS" -X POST https://console.example.com/api/v1/instances \
  -H 'content-type: application/json' \
  -d '{"name":"exp-1","provider":"commandcode","model":"deepseek/deepseek-v4-flash",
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


## What the container can and cannot do

The agent runs as **root** inside its container — it can install packages,
write anywhere in the filesystem and run whatever it likes. The container is
ephemeral, so none of that outlives the pod.

## Memory, and the crash you do not see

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

## The network

![Network flows: the browser and SSH client reach the ingress and node port; the console calls the agent on 4096 and bridges a terminal; the agent reaches the broker on loopback, DNS on 53, the console on 80 and 8080, and the internet on 443, while sibling instances are denied.](../assets/diagrams/structural-network.svg)

*Figure 2 — Network and traffic flows with the allowed ports. The numbered
arrows follow the paths described on this page; the sibling pod has no route
because no NetworkPolicy rule admits it.*

What it **cannot** do is reach the rest of your infrastructure. A
NetworkPolicy on the instance pods allows exactly three things:

| Allowed | Why |
|---|---|
| DNS (kube-system, port 53) | to resolve names |
| The console pod, ports 80 and 8080 | an instance calls the console to publish a port |
| The internet, minus every private range below | the model provider, npm, github |

Sibling instances are **not** allowed. An earlier policy allowed the whole
namespace, which let one instance reach another on port 4096; it is now scoped
to the console by pod label. The broker is reached over `127.0.0.1` inside the
pod, so it needs no network policy rule.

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
| the console pod | **reached** |
| the cluster API (`10.43.0.1`) | **blocked** |
| the node (its LAN address) | **blocked** |
| the cloud metadata service | **blocked** |

The agent cannot query the Kubernetes API, cannot reach the node, and cannot
reach another namespace. A sibling instance is outside the policy by
construction: no rule admits it. The broker reads the Secret from a mount that only
its own container has, so the network policy costs it nothing.

k3s enforces this — it bundles kube-router's NetworkPolicy controller, so no
extra CNI is needed.

---


## The limits, stated plainly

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
