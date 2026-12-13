# Start here

**Status:** navigation; each linked page carries its own status line.

Three pages, in order. Each one assumes you finished the previous one.

1. **[Install on Kubernetes](install-kubernetes.md)** — a cluster you can reach,
   the installer, the checks it runs, and the console URL it ends at.
2. **[Install on Docker](install-docker-k3d.md)** — no cluster? The installer
   puts a single-node k3d cluster inside Docker and installs the same stack.
3. **[Your first sandbox](first-sandbox.md)** — create one, open it, prompt it,
   open a shell, and destroy it.

If something does not answer, [troubleshooting](../guides/troubleshoot.md) starts
with the three things that are almost always wrong.

## Before you install

| You need | Why |
|---|---|
| `kubectl` and a reachable cluster, **or** Docker Engine with Compose v2 | the two supported backends |
| an Ingress controller | every instance and the console get a hostname |
| a default StorageClass | only for persistent instances and the binary cache |
| metrics-server | the cpu/ram indicator; the rest works without it |
| ports 80 and 443 free (Docker backend) | the k3d load balancer binds them |
| outbound access to the npm registry from the cluster | the OpenCode binary is seeded once into a shared cache |

The installer checks all of these and tells you which ones would stop an
install. `./install.sh --check` runs only the checks.
