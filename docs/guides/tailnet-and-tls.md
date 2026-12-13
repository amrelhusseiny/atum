# Run on a tailnet and serve TLS

**Status:** Released in v2.0.0. Applies to `main`.

## On the tailnet instead

The same Ingress works with the **Tailscale Kubernetes operator**
(`ingressClassName: tailscale`), which gives it a MagicDNS name and a real
certificate, reachable from your tailnet and nowhere else:

```
http://<instance>-<port>.<your-tailnet>.ts.net
```

Set `EXPOSE_CLASS=tailscale` in `config.env` and redeploy. The operator is the
official project, needs a tailnet OAuth client, and is installed once:

```bash
helm repo add tailscale https://pkgs.tailscale.com/helmcharts
kubectl create namespace tailscale
# the OAuth client: Services Read/Write, Devices Core Read/Write, Keys Auth Keys
# Read/Write, tagged tag:k8s-operator
kubectl -n tailscale create secret generic operator-oauth \
  --from-literal=client_id=... --from-literal=client_secret=...
helm install operator tailscale/tailscale-operator -n tailscale
```

Then the hosts are private to the tailnet, over https, with no dependence on
the node's address or on nip.io.


## TLS for the console

The console's host is often private — a tailnet address, a LAN name — so no
public ACME challenge can reach it. `./scripts/tls.sh` asks cert-manager for a
small private CA and a leaf for the console's host, then writes the CA to
`~/.opencode-sandbox-ca.crt`:

```bash
./scripts/tls.sh
echo 'CONSOLE_TLS_SECRET=console-tls' >> config.env
./scripts/deploy.sh
```

The ingress gets `spec.tls` **beside** its existing http rule. Nothing is
redirected, so a client that still says `http://` keeps working; https is
opt-in per client until every one has been moved:

```bash
# ~/.ocrc for the oc CLI and mcp.sh
OC_CONSOLE=https://console.example.com
OC_CA=$HOME/.opencode-sandbox-ca.crt
```

Trust the CA on each client — the certificate is real, the signer is just not
public:

```bash
# Linux
sudo cp ~/.opencode-sandbox-ca.crt /usr/local/share/ca-certificates/
sudo update-ca-certificates

# macOS
sudo security add-trusted-cert -d -r trustRoot \
  -k /Library/Keychains/System.keychain ~/.opencode-sandbox-ca.crt

# Node, OpenCode and anything else that does not read the system store
export NODE_EXTRA_CA_CERTS=$HOME/.opencode-sandbox-ca.crt

curl --cacert ~/.opencode-sandbox-ca.crt https://console.example.com/healthz
```

`mcp.sh` and `eval.sh` read `CONSOLE_CA_FILE` (or `OC_CA`) and set
`NODE_EXTRA_CA_CERTS` and `CURL_CA_BUNDLE` themselves. A browser needs the CA
in its own store: Chromium on Linux uses `~/.pki/nssdb`
(`certutil -d sql:$HOME/.pki/nssdb -A -t "C,," -n "Sandbox CA" -i <ca>`), and
macOS uses the Keychain command above.

Only when every client is on https should a redirect be added — a Traefik
`redirectScheme` middleware, or a `web` → `websecure` redirect on the
controller. Until then **http is the rollback**:

```bash
# drop the certificate, keep the console
unset CONSOLE_TLS_SECRET          # and remove it from config.env
kubectl -n opencode-sandbox patch ingress console --type merge \
  -p '{"spec":{"tls":null}}'
```

Dropping it does not take the console down: http keeps serving, and https
falls back to the ingress controller's default certificate — which a client
that verifies certificates will reject, so move those clients back to http.

The CA and its key live in the `cert-manager` namespace as
`opencode-sandbox-ca`; keep that secret — deleting it invalidates every leaf it
signed. The leaf renews itself, and the API reference advertises `https://` as
soon as the certificate exists (`servers[0].url`).

## HTTP/3 at the edge

The public site serves **HTTP/3 over QUIC** from Traefik, with HTTP/2 and
HTTP/1.1 as fallbacks. Traefik terminates QUIC and forwards to the console over
HTTP/1.1 inside the cluster. The browser UI, the API, the SSE terminal and the
remote MCP endpoint all use the same HTTPS origin.

The deployment repository owns the Traefik `HelmChartConfig`
(`ports.websecure.http3.enabled` with `advertisedPort: 443`). It adds UDP 443 to
the Service and a `lb-udp-443` hostPort, so the LAN and Tailscale addresses both
accept QUIC. `Alt-Svc: h3=":443"` is advertised on HTTP/2.

0-RTT is deliberately **not** used for unsafe methods: early data is replayable
and has bypassed IP allow-lists in Traefik advisories. The API uses bearer
tokens, and any future 0-RTT policy must return **425 Too Early** for
`POST`/`PUT`/`PATCH`/`DELETE` carrying `Early-Data: 1`. Classic WebSocket is not
carried over HTTP/3; the browser terminal uses SSE, and the console→instance
terminal is an internal HTTP/1.1 WebSocket.

```bash
curl --http3 --cacert ~/.opencode-sandbox-ca.crt \
  -o /dev/null -w '%{http_version}\n' https://console.example.com/healthz   # 3
curl --http2 --cacert ~/.opencode-sandbox-ca.crt -sSI \
  https://console.example.com/healthz | grep -i alt-svc                     # h3=":443"
```

Rollback is one value: set `http3.enabled: false` (or remove the
HelmChartConfig). HTTP/2 and HTTP/1.1 keep serving. The UDP buffer, MTU and
Tailscale notes belong in your own deployment repository, beside the
`HelmChartConfig` they describe.

---
