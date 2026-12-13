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

Stop before changing anything:

```bash
./install.sh --backend docker --check
./install.sh --backend docker --dry-run
```

## Where it ends

```
console            http://console.localhost
an instance        http://code.<name>.localhost
an app it serves   http://<app>.<name>.localhost
```

The console password is printed once at the end of the install, and
`./scripts/console-password.sh` prints it again later.

## What is different from a cluster

Only the addressing. There is no public DNS, so the `*.localhost` names are
local to the machine running Docker. A browser on another device cannot reach
them; use a real cluster, a tailnet, or a TCP tunnel for that.

The cluster is disposable as a unit:

```bash
k3d cluster delete opencode
```

That removes the cluster, the console, every instance, the binary cache and both
stores. It is the fastest way to start over.

## What comes next

[Your first sandbox](first-sandbox.md).
