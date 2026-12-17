<p align="center">
  <img src="docs/assets/brand/mark-512.png" width="56" height="56" alt="Atum">
</p>

<h1 align="center">Atum</h1>

<p align="center">
  Create. Experiment. Iterate.<br>
  Atum is a self-hosted, Kubernetes-native experimentation platform for AI agents.<br>
  Create isolated environments, explore ideas, preserve what works and discard what doesn't.
</p>

<p align="center">
  <img alt="MIT license" src="https://img.shields.io/badge/license-MIT-000000">
  <img alt="Node 22 or newer" src="https://img.shields.io/badge/node-%E2%89%A522-000000">
  <img alt="Version 2.0.0" src="https://img.shields.io/badge/version-2.0.0-000000">
</p>

> **Project maturity — experimental.** Atum is under active development
> and published as an experimental open-source project, not a stable
> production release. Automated tests and CI validation pass, but this
> rebranded version has **not** completed fresh-install or end-to-end
> runtime qualification on a live cluster. Run it in an environment you
> control, and see [feature status](docs/reference/feature-status.md) for
> exactly what is released, unreleased, and unverified. Note: the
> `atum.dev` Kubernetes annotation domain is a provisional technical
> identifier pending domain confirmation.

---

Atum is an independent product. OpenCode is its currently integrated agent
harness: each sandbox is a real OpenCode server — its own UI, its own API, its sessions,
its files, a shell, and a host for whatever it serves. Create one from the
console or the CLI, prompt it through the API, and throw it away when the work
is done. Nothing survives the pod unless you asked it to.

The console is the product, not a wrapper: one namespace, one pod, no cluster
credentials beyond that namespace, and no server-side runtime dependency. The UI
is bundled at build time and served as static files.

| | |
|---|---|
| **Instances** | one command each, disposable by default |
| **Console** | create, open, shell, files, logs, hosts, secrets, providers, people, usage, audit |
| **Hosts** | a subdomain per app an agent serves, opened in your own browser |
| **SSH** | a ten-minute certificate by default; a key or a one-file script when you need one |
| **Secrets and providers** | keys stay in a broker sidecar and never enter the agent's container |
| **API** | a public `/api/v1`, bearer tokens, an OpenAPI document, and a prompt in one call |
| **MCP** | the console's operations as tools, over stdio or HTTP, filtered by role |
| **Audit** | who did what, against which instance, through which door |

**Memory**, **session history** and **store backups** are implemented on `main`
and not yet in a tagged release. See
[feature status](docs/reference/feature-status.md) for the exact line between
released, unreleased, experimental and planned, and for the pages that carry an
*unreleased* status line.

---

## Quick start

On a machine with a Kubernetes cluster:

```bash
./install.sh
```

It inspects the machine, checks the cluster, prints the plan, installs, and
verifies the console answers. Running it again updates; it never deletes an
instance. `--check` stops after the checks, `--dry-run` after the plan.

No cluster? Docker and `kubectl` are enough — the installer puts a private
single-node k3d cluster inside Docker and installs the same stack into it:

```bash
./install.sh --backend docker
```

Both paths end at `http://console.<your-domain>`. Full walkthroughs:
[Kubernetes](docs/start/install-kubernetes.md) ·
[Docker](docs/start/install-docker-k3d.md) ·
[your first sandbox](docs/start/first-sandbox.md).

---

## What it looks like

A dashboard with a destination for every job, a card or compact table per
instance, a terminal, a file browser, and a panel for every credential the
deployment holds. Screenshots will be captured from a disposable demo
deployment by a script committed with it, never drawn by hand — see
[the screenshot workflow](docs/contributing/writing-docs.md). They land with the
demo environment; the documentation does not ship a placeholder.

---

## How it is put together

![Overview: an operator reaches the console through an ingress; the console manages a sandbox pod in the same namespace; the pod's agent calls a loopback broker for secret values and reaches the internet directly.](docs/assets/diagrams/overview.svg)

*Figure 1 — The console is the management plane; the sandbox pod is the
execution plane. Blue is management, green is execution, purple is security,
orange is external and grey is infrastructure. The red dashed line is the
namespace trust boundary.*

The console holds no cluster-wide permission. Its own credentials — the SSH
certificate authority, the session key and the user and token stores — stay in
its namespace.
An instance's provider key lives in the broker sidecar: the agent sees a
loopback proxy, the broker makes the outbound call, and the allowlist decides
which hosts a secret may be sent to. Read
[architecture](docs/explanation/architecture.md) and
[isolation and network](docs/explanation/isolation-and-network.md).

---

## Supported environments

| | Supported | Notes |
|---|---|---|
| Kubernetes | any conformant cluster | tested on k3s and k3d; needs an Ingress controller |
| Docker | Engine + Compose v2, and `kubectl` | a real cluster inside Docker (k3d), not plain containers |
| Architectures | linux/amd64, linux/arm64 | the instance image is built on both in CI |
| Node | 22 and 26 | the console's `engines` field and the CI matrix |
| Instance base image | `node:26.13.0-alpine` | pinned to a patch release |
| Storage | the cluster's default StorageClass | only for persistent instances; ReadWriteOnce |
| Ingress | default class, Traefik, nginx, Tailscale | the Tailscale path needs its operator |
| Metrics | metrics-server | the cpu/ram indicator only |
| Browsers | current Chrome, Edge, Safari, Firefox | installable as a PWA on Chrome, Edge and iOS Safari |

Details and caveats: [supported environments](docs/reference/supported-environments.md).

---

## Security, stated plainly

- The console is one unprivileged pod with namespace-scoped RBAC — it can
  create and delete workloads in its own namespace and nothing else.
- The agent's container has no service-account token and no mounted secret
  store. It is given one credential of its own, the publish token for its
  instance, as an environment variable. Only the broker has a projected
  service-account token, scoped to one Secret and one ConfigMap; it holds the
  values and returns responses, never a value.
- A NetworkPolicy blocks private ranges, the node, the API server and sibling
  instances, and allows the console and the internet.
- Console API tokens are hashed, named, scoped and revocable; roles are
  enforced by one capability table for the browser, the public API and MCP.
- Kubernetes Secrets are base64, not encryption. An etcd reader or a cluster
  administrator can read them; keeping them out of the agent's container is what
  the broker and the mount rules above do. Encrypting etcd is a cluster
  decision.

| | |
|---|---|
| **Known limitation** | the console has **no built-in source-IP allowlist**; restrict access at the network or ingress layer |
| **Operator responsibility** | TLS for the console, a strong console password, and network placement |
| **Reporting** | [SECURITY.md](SECURITY.md) — privately, never in a public issue |

Full posture, controls and limits: [isolation and network](docs/explanation/isolation-and-network.md).

---

## Documentation

| | |
|---|---|
| [Start](docs/start/index.md) | install it, then create and use a sandbox |
| [Guides](docs/guides/index.md) | one page per task: ports, SSH, secrets, people, backups |
| [Reference](docs/reference/index.md) | API, generated MCP tools, CLI, configuration, roles |
| [Explanation](docs/explanation/index.md) | architecture, isolation, the broker, memory, the archive |
| [Contributing](docs/contributing/index.md) | the gates, the layout, the release process |

Version history is in [CHANGELOG.md](CHANGELOG.md); what is wanted and not
built is in [ROADMAP.md](ROADMAP.md).

---

## What this is not

- **Not plain Docker.** Instances are pods. The Docker path installs a real
  cluster inside Docker because a second, container-only implementation would
  be a second product.
- **Not multi-tenant.** One team, one namespace, one trust boundary.
- **Not highly available.** The console runs as one replica on purpose:
  terminals, the login throttle and the audit ring live in the process.
- **Not a secret vault.** It is a broker with an allowlist and an honest
  statement of what that does and does not protect.

---

## Contributing and licence

Two commands decide whether a change is ready: `make check` (no cluster needed)
and `make eval` (against a deployment you can reach). Read
[CONTRIBUTING.md](CONTRIBUTING.md) and
[the development guide](docs/contributing/development.md).

MIT licensed — see [LICENSE](LICENSE). Third-party notices are in
[THIRD-PARTY.md](THIRD-PARTY.md).

**Affiliation.** Atum is an independent project. It is not
affiliated with, endorsed by, or sponsored by the OpenCode project or its
maintainers. “OpenCode” refers to the upstream software this sandbox runs; all
trademarks remain with their owners.
