# Install on Kubernetes

**Status:** Released in v2.0.0. Applies to `main`.

## What this path needs

| | |
|---|---|
| `kubectl` | pointed at a cluster, with admin access or namespace-admin on an existing namespace (the installer creates the namespace when it may, then Services and Ingresses inside it; the NodePort range is cluster-wide) |
| An Ingress controller | every console, instance and published app gets a hostname; k3s ships Traefik |
| A default StorageClass, or `STORAGE_CLASS` set to one | the binary cache always needs a claim, and so does a persistent instance |
| metrics-server | optional, but the cpu/ram indicator reads zero without it |
| Free NodePorts | 31000–31099 by default; change `NODE_PORT_MIN`/`NODE_PORT_MAX` if that range is taken |
| DNS or a reachable address | `<node-ip>.nip.io` works without owning a domain; otherwise pass `--domain` |
| Outbound network | the cluster pulls `node:26.13.0-alpine` and seeds the OpenCode binary from the npm registry once |

The full target requirements, including air-gapped mirrors and multi-node
storage caveats, are in [supported environments](../reference/supported-environments.md).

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

## What success looks like

The installer ends with a summary like this (the password is generated unless
you passed one):

```
  OpenCode Sandbox is up
  --------------------------------------------
  Console   http://console.example.com
  Login     alex / <generated>

  Next:
    cat > ~/.ocrc <<'RC'
    OC_CONSOLE=http://console.example.com
    OC_USER=alex
    OC_PASSWORD=<generated>
    RC

    ./oc list
    ./oc create demo --model opencode/big-pickle
```

`./scripts/console-password.sh` prints the same login later; it reads the
`<console>-auth` Secret, so it keeps working after a redeploy.

Check the parts independently:

```bash
curl -s http://console.example.com/healthz
# {"ok":true,"draining":false}

curl -s -u "$CONSOLE_USER:$CONSOLE_PASSWORD" \
  http://console.example.com/api/version
# {"version":"2.0.0"}

kubectl -n opencode-sandbox get deploy,po,ingress
kubectl -n opencode-sandbox rollout status deploy/console --timeout=120s
```

`/healthz` answers as soon as the process can serve, and returns `503` while a
pod is draining. `/livez` is liveness only. `/api/version` is authenticated:
without a session or Basic credentials it answers `401`, by design.

## If the install stops

`--check` exits `1` when a finding would stop an install, and `0` when it
would not. On this path, `--dry-run` prints the plan and exits without changing
anything. The checks that stop an install are: no reachable cluster, no
Ingress class, no permission to create the namespace when it is missing, and no
node address for the hostnames. The checks that only warn are: no
metrics-server, no default StorageClass, a crowded NodePort range, a domain
that does not resolve from the machine running the installer, and a console
served over plain HTTP (credentials cross the network readable).

A warning is not a failure, but it predicts a specific symptom: without
metrics-server the cpu/ram read `0`; without a StorageClass the binary-cache
claim usually stays `Pending`, so the first create cannot seed and times out (a
persistent instance also stays `Pending`); a domain that does not resolve makes
the console unreachable from your browser even though the pod is healthy.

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

The ones that stop an install: no cluster, no ingress class, no permission to
create a missing namespace, no node address for the hostnames. The ones that
only warn: missing metrics-server (cpu/ram read 0), no default StorageClass
(the binary cache and persistent instances stay `Pending`), a taken port range,
a domain that does not resolve from here, and a console on plain HTTP.
