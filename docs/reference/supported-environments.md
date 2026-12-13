# Supported environments

**Status:** Released in v2.0.0. Applies to `main`.

## Portability

The code carries nothing from one machine to another: no paths, no
credentials, no cluster address. What the target needs:

1. `kubectl` with admin (or namespace-admin) access, pointed at a cluster —
   the Docker path creates the cluster (k3d) but still drives it with `kubectl`
2. an ingress controller (k3s ships Traefik)
3. metrics-server, for the cpu/ram numbers
4. a default StorageClass, only if you want persistent instances
5. node ports 31000–31099 free (or change the range)
6. pods able to pull `node:26.13.0-alpine` and reach the npm registry
7. a hostname that resolves to the cluster (`<node-ip>.nip.io`, or your own
   with `--domain`; on a roaming host, pin it to a stable address — see
   [give a roaming host a stable address](../guides/stable-address.md))

What git cannot carry is the cluster's **state**: providers and their keys,
named secrets, the instances themselves. A fresh install has an empty
Providers tab; add a key there (or on the Secrets tab) and the next container
carries it.


## Portability of a deployment

Everything target specific lives in `config.env`. Nothing is hardcoded — no
IP, no namespace, no storage class, no ingress class, no image registry. The
complete list of keys, with defaults, is generated in
[configuration](../reference/configuration.md).

`CONSOLE_IP_ALLOWLIST` does not exist. Restrict access to the console at the
network or ingress layer; see
[isolation and network](../explanation/isolation-and-network.md#known-limitation--no-built-in-ip-allowlist).

`scripts/detect.sh` fills in what it can: the node's address for
`BASE_DOMAIN`, the default ingress class, the default storage class. Point
`BASE_DOMAIN` at your own DNS and the nip.io convenience disappears.

Moving to another cluster is three commands:

```bash
./scripts/detect.sh && ./scripts/build-console.sh && ./scripts/deploy.sh
```

## Two caveats

- **The cache PVC is node local** under `local-path`, so on a multi node
  cluster every instance lands on the node that holds the cache. It works, but
  it concentrates scheduling. Point `STORAGE_CLASS` at NFS or CephFS to spread
  it.
- **The npm registry has to be reachable** once, for the 97.5 MB binary. For
  an air gapped cluster, point `NPM_REGISTRY` at a mirror.

---
