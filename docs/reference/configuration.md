# Configuration

**Status:** generated from the source; do not edit by hand.

`config.env` is written by `scripts/detect.sh` and read by the deploy
scripts. It is **not** in the repository: it describes one cluster. An empty
value means "detect it". The table is parsed from `config.env.example`, so the
file and this page cannot disagree.

| Key | What it does | Default |
|---|---|---|
| `BASE_DOMAIN` | Base domain for instance hostnames. Empty = auto-detect <node-ip>.nip.io | empty (detected) |
| `NAMESPACE` | Namespace that holds the instances, the console, the broker and the cache. | `opencode-sandbox` |
| `CONSOLE_USER` | Console login user, also accepted by HTTP Basic. Empty = the user who ran detect.sh (falling back to `opencode`). | empty (detected) |
| `SSH_USER` | The user shown in the SSH tunnel command. | empty (detected) |
| `INGRESS_CLASS` | IngressClass for the instance + console ingresses. Empty = cluster default. | empty (detected) |
| `EXPOSE_CLASS` | IngressClass for published app hosts. Empty = INGRESS_CLASS. | empty (detected) |
| `STORAGE_CLASS` | StorageClass for the OpenCode binary cache PVC. Empty = cluster default. | empty (detected) |
| `NODE_IMAGE` | Public image used for every container (runtime + app payload). | `node:26.13.0-alpine` |
| `INSTANCE_IMAGE` | Optional: a prebuilt instance image (sshd, tmux and socat already inside), so an instance starts without installing them. Build it with ./scripts/build-image.sh <registry/image:tag>. Empty = use NODE_IMAGE. | empty (detected) |
| `NODE_PORT_MIN` | NodePort range used to expose instances directly. | `31000` |
| `NODE_PORT_MAX` | Upper bound of that range, inclusive. | `31099` |
| `CONSOLE_NAME` | Name of the console deployment / service / ingress. | `console` |
| `NPM_REGISTRY` | Base URL of the npm registry used to fetch the OpenCode binary. Point this at a mirror for air-gapped clusters. | `https://registry.npmjs.org` |
| `OPENCODE_EXPOSE` | Expose each instance through a remote tunnel for as long as it runs. Off by default - turn it on per instance from the console, or here to make every new instance exposed. | `false` |
| `CONSOLE_TLS_SECRET` | Optional: a TLS secret for the console's host. Create it (or let cert-manager / the Tailscale operator create it) and put its name here; the console's Ingress is then served over https beside http - nothing is redirected, so a client that still says http keeps working. `./scripts/tls.sh` mints a private CA and a leaf already in the shape this expects. | empty (detected) |
| `CONSOLE_CA_FILE` | Where tls.sh writes the CA and where mcp.sh/eval.sh look for it. Default: ~/.opencode-sandbox-ca.crt | empty (detected) |

## Console environment

What the console's Deployment sets, parsed from `cluster/console.yaml`. The
values come from `config.env` at deploy time; this table is here so an operator
can see the full set in one place. Variables the code reads but the manifest
does not set (test hooks, `KUBERNETES_SERVICE_*`) are deliberately absent.

| Variable | Value in the manifest |
|---|---|
| `PORT` | `8080` |
| `RAG_DB` | `/var/lib/opencode-console/rag.db` |
| `SESSIONS_DB` | `/var/lib/opencode-console/sessions.db` |
| `RAG_PROVIDER` | `{{RAG_PROVIDER}}` |
| `RAG_MODEL` | `{{RAG_MODEL}}` |
| `NAMESPACE` | `{{NAMESPACE}}` |
| `BASE_DOMAIN` | `{{BASE_DOMAIN}}` |
| `INGRESS_CLASS` | `{{INGRESS_CLASS}}` |
| `NODE_IMAGE` | `{{NODE_IMAGE}}` |
| `INSTANCE_IMAGE` | `{{INSTANCE_IMAGE}}` |
| `CONSOLE_VERSION` | `{{CONSOLE_VERSION}}` |
| `NPM_REGISTRY` | `{{NPM_REGISTRY}}` |
| `CACHE_PVC` | `opencode-bin-cache` |
| `STORAGE_CLASS` | `{{STORAGE_CLASS}}` |
| `OPENCODE_EXPOSE` | `{{OPENCODE_EXPOSE}}` |
| `NODE_PORT_MIN` | `{{NODE_PORT_MIN}}` |
| `NODE_PORT_MAX` | `{{NODE_PORT_MAX}}` |
| `SSH_USER` | `{{SSH_USER}}` |
| `OC_EXPOSE_CLASS` | `{{EXPOSE_CLASS}}` |
| `OC_EXPOSE_DOMAIN` | `{{BASE_DOMAIN}}` |
| `OC_CONSOLE_HOST` | `{{CONSOLE_NAME}}.{{BASE_DOMAIN}}` |
| `OC_CONSOLE_SCHEME` | `{{CONSOLE_SCHEME}}` |
| `CONSOLE_USER` | `{{CONSOLE_USER}}` |
| `CONSOLE_PASSWORD` | from a Secret |
| `NODE_EXTRA_CA_CERTS` | `/var/run/secrets/kubernetes.io/serviceaccount/ca.crt` |
## Notes

The console and new instances run Node 26. Existing instances keep the image
they were created with until they are deliberately recreated; the old
`node:22-alpine` path remains supported for those pods and for rollback.
`NODE_IMAGE` is pinned to a patch release so a floating major tag cannot
change the production runtime underneath a redeploy. `make check-image`
builds the optional prebuilt instance image against the same base.

`./scripts/detect.sh --redetect-domain` ignores a hand-set domain and derives
it again; `./scripts/console-password.sh` shows or rotates the console's
login. `./scripts/new.sh`, `list.sh` and `rm.sh` are thin wrappers around
[`oc`](cli-oc.md), which is the console's API for the terminal — see
[connect to a sandbox](../guides/connect-to-a-sandbox.md#the-command-line).
