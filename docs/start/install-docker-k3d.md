# Install on Docker (k3d)

**Status:** released in v2.0.0. Applies to `main`.

If you have no Kubernetes cluster, this path puts a real single-node cluster
inside Docker and installs the same product into it. It is not a second
implementation: instances are pods, exactly as they are on a cluster.

## What it needs

| | |
|---|---|
| Docker | Engine, with the Compose v2 plugin (`docker compose version`) |
| `kubectl` | to point at the k3d cluster and run the same checks; the installer does not bundle it |
| Your user | able to talk to the Docker socket (`docker ps`) |
| Ports | **80** and **443** free on the host — the k3d load balancer binds them |
| Network | outbound access to Docker Hub (instance image) and the npm registry (the OpenCode binary) |
| Disk | room for the k3d node, the image cache and one shared binary cache |

## Install

```bash
./install.sh --backend docker
```

The installer, in order:

1. checks Docker and the Compose plugin, and that ports 80/443 are free;
2. installs `k3d` into `~/.local/bin` if it is missing, and tells you to keep
   that on `PATH`;
3. creates the cluster `opencode` with one server and no agents, publishing
   80/443 through its load balancer;
4. points `kubectl` at the `k3d-opencode` context;
5. runs the same checks, manifests and verification as the Kubernetes path.

The base domain defaults to `localhost`, and `<name>.localhost` resolves to
loopback in a browser. That is why no `/etc/hosts` editing is needed.

Check before installing:

```bash
./install.sh --backend docker --check
./install.sh --backend docker --dry-run
```

`--check` inspects Docker, the Compose plugin and ports 80/443 and changes
nothing. `--dry-run` prints the plan, but on this backend it first creates or
starts the `opencode` k3d cluster if it is missing or stopped, because the plan
reads that cluster. It still stops before building or installing the console.

## Where it ends

```
console            http://console.localhost
an instance        http://code.<name>.localhost
an app it serves   http://<app>.<name>.localhost
```

The console password is printed once at the end of the install, and
`./scripts/console-password.sh` prints it again later.

## Check it

The installer verifies the console, but these are the commands to repeat by
hand after a reboot or an upgrade:

```bash
kubectl config current-context       # k3d-opencode
k3d cluster list                     # opencode / 1 server
kubectl -n opencode-sandbox get deploy,po,ingress
curl -s http://console.localhost/healthz
# {"ok":true,"draining":false}
```

The k3d load balancer binds **80** and **443** on the host. If another process
holds either port, the k3d create fails and `install.sh` stops with
`the cluster could not be created - is port 80 free?`; stop that process or use
the Kubernetes path on a real cluster. `k3d` is installed into `~/.local/bin`
when it is missing; open a new shell (or add that directory to `PATH`) before
running `k3d` yourself.

## What is different from a cluster

Only the addressing. There is no public DNS, so the `*.localhost` names are
local to the machine running Docker. A browser on another device cannot reach
them; use a real cluster, a tailnet, or a TCP tunnel for that.

The cluster is disposable as a unit:

```bash
k3d cluster delete opencode
```

That removes the cluster, the console, every instance, the binary cache and both
stores. It is the fastest way to start over. It also removes the user store,
the API tokens, the providers and their keys, the audit trail and the SSH CA;
take a [backup](../guides/back-up-and-restore.md) first if any of that matters.

## What comes next

[Your first sandbox](first-sandbox.md).
