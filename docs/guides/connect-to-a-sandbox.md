# Connect to a sandbox

**Status:** Released in v2.0.0. Applies to `main`.

## Opening an instance signs you in automatically

**Open** opens a **new tab**, already signed in. The console mints a pairing
code on the instance and redirects the browser to it:

```
browser  ->  GET /i/<name>/open            (the console)
         ->  POST /api/pair                (the instance, with its credentials)
         ->  302  http://code.<name>.<domain>/auth/connect/<code>
         ->  Set-Cookie: opencode_session   ->  the app, signed in
```

The password never appears in a URL, in the browser history, or in a shared
link. The session cookie lasts 30 days.


## Reaching an instance

The instance is exposed twice, because the host does not resolve cluster DNS.

| Path | URL |
|---|---|
| Ingress | `http://code.<name>.<BASE_DOMAIN>` |
| NodePort | `http://<node-ip>:<nodePort>` |
| In cluster | `kubectl -n atum port-forward svc/atum-<name> 4096` |

The client authenticates with `OPENCODE_PASSWORD`, so you can drive an
instance from anywhere the URL resolves:

```bash
# the instance's own API
curl -s -u "opencode:$PASSWORD" http://code.demo.example.com/api/session

# the client, straight to the instance - no tunnel, no port forward
OPENCODE_PASSWORD="$PASSWORD" opencode --server http://code.demo.example.com
```


## The command line

`scripts/new.sh`, `list.sh` and `rm.sh` are thin wrappers around `atum`:
creation, listing and destruction all go through the console, so there is one
code path and nothing is rendered to disk. The console renders every instance
from the same manifest template (`instance/manifests.yaml`), so the CLI and the
UI cannot drift apart.

```bash
./scripts/new.sh demo --model opencode/minimax-m3.1-flash-free
./scripts/list.sh
./scripts/rm.sh demo
```

`atum` needs no kubectl and no kubeconfig, just the console's URL and password.
Keep them in `~/.atumrc`:

```bash
cat > ~/.atumrc <<'RC'
ATUM_CONSOLE=http://console.example.com
ATUM_USER=<the console user>
ATUM_PASSWORD=<the console password>
RC

./scripts/console-password.sh      # prints it
```

```bash
atum list                                  # the instances
atum create demo --provider commandcode --model deepseek/deepseek-v4-flash
atum open demo                             # the web UI url
atum ssh demo                              # a shell over ssh (ten-minute certificate)
atum key demo                              # download the private key
atum password demo                         # the instance password
atum logs demo                             # the container logs
atum restart demo
atum destroy demo
atum secrets
```

Every verb is listed in the generated [`atum` reference](../reference/cli-atum.md).


## From an editor

There is nothing to forward. `atum open demo` prints the instance's URL,
`atum password demo` its password, and `atum ssh demo` opens a shell over ssh — or
run the card's **Connect** script, which needs no arguments and no key to
chmod.

For Zed: open the remote project on the host, then in its terminal run the
Connect script and `opencode` inside the instance. The client and the server
are then the same version, because they are the same binary.
