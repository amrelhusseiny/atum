# Install on Kubernetes

**Status:** Released in v2.0.0. Applies to `main`.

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

No cluster? Docker and `kubectl` are enough:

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


## What the installer checks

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
