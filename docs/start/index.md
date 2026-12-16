# Start here

**Status:** navigation; each linked page carries its own status line.

Choose one install path, then create a sandbox. Each page assumes you finished
the one before it on that path.

1. **[Install on Kubernetes](install-kubernetes.md)** — a cluster you can reach,
   the installer, the checks it runs, and the console URL it ends at.
2. **[Install on Docker](install-docker-k3d.md)** — no cluster? The installer
   puts a single-node k3d cluster inside Docker and installs the same stack.
3. **[Your first sandbox](first-sandbox.md)** — create one, open it, prompt it,
   open a shell, and destroy it.

If something does not answer, [troubleshooting](../guides/troubleshoot.md) is
the runbook: the console, a pending or crash-looping instance, a failing prompt,
a 502 app, SSH, the stores and a failed upgrade.

After the first sandbox, [use the command line](../guides/use-the-cli.md) for
`atum` and `./atum-sandbox` from a terminal.

## Before you install

| You need | Why |
|---|---|
| `kubectl` and a reachable cluster, **or** Docker Engine with Compose v2 | the two supported backends |
| an Ingress controller | every instance and the console get a hostname |
| a default StorageClass, or `STORAGE_CLASS` set | the shared binary cache, and persistent instances |
| metrics-server | the cpu/ram indicator; the rest works without it |
| ports 80 and 443 free (Docker backend) | the k3d load balancer binds them |
| outbound access to the npm registry from the cluster | the OpenCode binary is seeded once into a shared cache |

The installer checks all of these and tells you which ones would stop an
install. `./install.sh --check` runs only the checks.
