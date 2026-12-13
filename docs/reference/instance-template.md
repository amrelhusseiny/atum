# The instance template

**Status:** released in v2.0.0. Derived from `opencode/manifests.yaml`.

An instance is not assembled by code. It is one template file, filled with a
few values and applied. The console and the installer render the same file;
`scripts/new.sh` and `oc` go through the console, so there is one definition.

`opencode/manifests.yaml` is the source of truth for what a sandbox is. This
page is a reading guide; when the two disagree, the template is right.

## What the template creates

| Object | Name | Purpose |
|---|---|---|
| Deployment | `opencode-<name>` | the pod, and the labels everything else selects on |
| Service | `opencode-<name>` | ClusterIP, plus NodePorts for the agent and SSH |
| Ingress | `opencode-<name>` | `code.<name>.<domain>` |
| Secret | `opencode-<name>-auth` | the instance password |
| ConfigMap | `opencode-<name>-config` | the OpenCode settings the pod reads |
| Secret | `opencode-<name>-token` | the token the sandbox uses for its own publish call (written by the console at create time, mounted by the template) |
| Ingress(es) | `opencode-<name>-<app>` | one per published port, e.g. `opencode-demo-blog` |

## Containers

| Container | Runs as | Port | Role |
|---|---|---|---|
| `opencode` | root, `allowPrivilegeEscalation: false` | 4096 | the agent server; the file API and the shell pty use the same port, and `sshd` runs here too (22) |
| `broker` | non-root, uid 1000 | 8081 | holds secret values; substitutes them into outbound requests |

There is no separate SSH sidecar: `sshd` runs inside the `opencode` container,
configured from the `sshd-config` volume, and trusts the console's CA through
`TrustedUserCAKeys`.

The agent container never mounts the secret store. The broker reads exactly one
Secret and one ConfigMap — the ones named in its service account's RBAC — and
refuses to return a value.

## Volumes

| Volume | Kind | Holds |
|---|---|---|
| workspace | `emptyDir` by default, PVC when persistent | the work itself |
| data | `emptyDir` by default, PVC when persistent | the instance's OpenCode sessions and database |
| cache | PVC, read-only mount | the shared, version-keyed OpenCode binary |
| config | ConfigMap | settings |
| tmp | `emptyDir` | scratch space |

An `emptyDir` belongs to the pod: replacing the pod destroys it. That is the
definition of a disposable instance, and the reason sleep is refused for one.

## Ports

| Port | Who reaches it |
|---|---|
| 4096 | the console's proxy and the instance's Ingress; the file API and shell pty are on it too |
| 8081 | the broker, over loopback only |
| 22 | NodePort, for SSH |
| 8080 | whatever the agent serves; must bind `0.0.0.0` |

Publishing is refused for the platform's own ports — 22, 4096 and 8081 — because
each of them either is unauthenticated or can substitute a secret value.

An app published on 8080 that binds `127.0.0.1` answers `502` through its
Ingress. That is the single most common "my app does not work" report.

## Probes and lifecycle

The template carries readiness and liveness probes for the agent and the
broker. The agent's `securityContext` sets `allowPrivilegeEscalation: false` but
keeps root's default capabilities: dropping them all would take
`CAP_DAC_OVERRIDE` away and leave root unable to write outside its own files.
The broker drops `ALL`, runs non-root as uid 1000, and is the only container
with a projected service-account token. After creation the console changes only
two things on the Deployment: the replica count (sleep and wake) and the image
with its version annotation (upgrade). It never rewrites the template onto a
running pod, because that would be a different instance.

## What is intentionally absent

- No service-account token in the agent container.
- No host mounts, no `hostNetwork`, no privileged mode.
- No cluster-scoped object: everything is namespaced.
- No PVC unless the caller asked for `persistent`.
