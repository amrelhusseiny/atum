# Use the command line

**Status:** Released in v2.0.0. Applies to `main`.

There are two command-line clients, and they answer different questions:

| Tool | Talks to | Needs | Use it when |
|---|---|---|---|
| `atum` | the console's HTTP API | the console URL and a console login | you are on a laptop, in CI, or anywhere the console is reachable |
| `./atum-sandbox` | `kubectl`, directly | a kubeconfig and the repository checkout | you are on the machine that runs the cluster, or debugging below the console |

`atum` is the normal client. `./atum-sandbox` is the kubectl-side helper; it can read
instance Secrets and open a TUI without going through the console, so it is
useful when the console itself is the thing that is broken.

The complete verb list is generated from the scripts in the
[`atum` reference](../reference/cli-atum.md) and the
[`sandbox` reference](../reference/cli-atum-sandbox.md). This page is the workflow:
configuration, a first instance, and what the output means.

## Configure `atum`

`atum` sources `~/.atumrc` (or `$ATUM_CONFIG`) when the file exists, then uses
`ATUM_CONSOLE`, `ATUM_USER` and `ATUM_PASSWORD`:

```bash
cat > ~/.atumrc <<'RC'
ATUM_CONSOLE=http://console.example.com
ATUM_USER=alex
ATUM_PASSWORD=<the console password>
RC
chmod 600 ~/.atumrc
```

`ATUM_USER` is the break-glass user the installer printed by default, and
`./scripts/console-password.sh` prints the login if you no longer have it. Basic
auth also accepts a person or service account created in **Access**, with that
account's role, so `atum` is only as privileged as the credential you give it. The
file is sourced, so a value assigned there replaces the same variable in the
environment. A pipeline should have no config file, or point `ATUM_CONFIG` at a
path that does not exist:

```bash
ATUM_CONFIG=/nonexistent \
ATUM_CONSOLE=https://console.example.com \
ATUM_USER=ci ATUM_PASSWORD="$CONSOLE_PASSWORD" ./atum list
```

If the console uses a private CA, curl needs to trust it. `atum` does not have its
own CA flag; point curl at the CA:

```bash
CURL_CA_BUNDLE=$HOME/.atum-ca.crt ./atum list
```

The first call proves the address and the credential:

```bash
./atum list
```

With no instances it prints `(no instances)`. A wrong password fails the
command rather than showing an empty list; depending on the verb you see the
console's error body or a traceback, and the exit status is non-zero. A wrong
address is a curl connection error. Check `ATUM_CONSOLE` first: it must be the
console's base URL, with no `/api` suffix.

## Create and inspect an instance

The free `opencode/*` models need no provider key:

```bash
./atum create demo --model opencode/big-pickle
```

```
==> creating demo

  demo is live
  url      http://code.demo.example.com
  password <generated>
```

A paid model names its provider as well:

```bash
./atum create demo \
  --provider commandcode \
  --model deepseek/deepseek-v4-flash \
  --persistent \
  --memory 4Gi
```

`--persistent` gives the instance its own data and workspace volumes. Without
it the workspace and session history belong to the pod, so a restart, rollout or
eviction loses them. `--memory` changes the container limit; it does not reserve
cluster memory.

`atum list` prints one row per instance:

```
demo                   ready     31001   31002   http://code.demo.example.com
docs                   starting  31003   31004   http://code.docs.example.com
sleepy                 asleep    31005   31006   http://code.sleepy.example.com
```

The columns are name, state, the HTTP NodePort, the SSH NodePort and the URL.
`ready` means the deployment has a ready replica; `starting` covers scheduling,
image pull and the first binary-cache seed. `asleep` is a hibernated persistent
instance. `atum state` prints the same data as JSON, including the model and the
last session.

The usual follow-ups:

```bash
./atum open demo             # the web UI URL
./atum password demo         # the instance's basic-auth password
./atum logs demo             # the container's stdout/stderr
./atum restart demo          # replace the pod
./atum ports demo            # published apps and their URLs
```

`atum open` prints the URL. The console's **Open** button also pairs the browser,
so it lands in a signed-in session; a URL copied from `atum open` asks for the
instance password unless you sign in with it.

`atum logs` is the container log, not the prompt transcript. Use the console's
**Messages** view or `GET /api/v1/instances/demo/messages` for the transcript.

## Ports, shells and keys

```bash
./atum expose demo 4321 --name blog
./atum ports demo
./atum unexpose demo 4321

./atum ssh demo                    # ten-minute certificate; removed on exit
./atum ssh demo ls -la /workspace  # run one command and return
./atum key demo                    # writes atum-demo.key, mode 600
```

`atum expose` prints the app's URL, but not the probe. The console's publish form
also reports whether the app answered; a failed probe means it is not listening
on an address the Ingress can reach, so bind it to `0.0.0.0`, not `127.0.0.1`.
The full behaviour is in [publish a port](publish-a-port.md).

`atum ssh` asks the console for a short-lived certificate. The private key lives
in a temporary directory and is deleted when ssh exits. The fallback is the
static key from `atum key`; treat that file as a long-lived credential for one
disposable container and delete it when you are done. If the instance was
created without ssh, both paths fail and the browser Shell is the remaining
option. See [SSH and keys](ssh-and-keys.md).

## Lifecycle

```bash
./atum versions                  # versions seeded on the node, and what uses them
./atum upgrade demo              # newest seeded version; rolls back on a failed start
./atum upgrade demo <version>    # a named version; a downgrade is allowed
./atum hibernate demo            # persistent instances only
./atum wake demo
./atum destroy demo
```

`atum hibernate` refuses a disposable instance because its data lives in the pod;
create a persistent instance instead. `atum upgrade` refuses an asleep instance,
the version it already runs, and anything that is not a version string. If the
new pod never becomes ready, the console puts the previous version back and the
command reports the failure. The details are in
[sleep, wake, upgrade and roll back](sleep-wake-upgrade.md).

`atum destroy` removes the pod, its volumes, Services, Ingresses, Secrets and node
ports. This is not reversible; the session archive keeps transcripts only when
the archive is enabled and implemented on your build.

## Secrets

```bash
./atum secrets
```

This lists the names and allowed hosts, never the values. Creating, rotating and
removing secrets is a console or API operation; see
[secrets and providers](secrets-and-providers.md).

## The kubectl-side helper

`./atum-sandbox` reads the repository's `config.env` when present and needs a working
kubeconfig. It is not a second control plane; it reads Kubernetes objects
directly.

```bash
./atum-sandbox list
./atum-sandbox url demo                 # URL, credentials and a curl example
./atum-sandbox attach demo              # TUI inside the container
./atum-sandbox attach demo --host       # your local client, over HTTP
./atum-sandbox exec demo "summarise /workspace"
./atum-sandbox ssh demo                 # the ssh command and a tunnel example
./atum-sandbox ssh-config               # aliases from the atum-ssh-config ConfigMap
./atum-sandbox zed                      # the Zed connection snippet
```

`./atum-sandbox attach` runs the client inside the container, so the client and the
server are the same version. `--host` uses your own client and needs the URL to
be reachable from where you are. `./atum-sandbox exec` runs `opencode run` in the
container; it is a one-shot task, not an interactive shell.

## Automation

`atum` authenticates with HTTP Basic: either the break-glass account (always
admin) or an account from **Access**, which acts with that account's role. For
machine-to-machine work prefer a scoped bearer token and the
[HTTP API](use-the-api.md): a token can be limited to a role and an instance
allowlist, revoked independently, and given an expiry. Do not put a console
password in a repository, a build log or a command line that other users can
read.

For a pipeline, keep the password in the CI secret store and pass it through the
environment, with no config file in the way:

```bash
ATUM_CONFIG=/nonexistent \
ATUM_CONSOLE="$CONSOLE_URL" ATUM_USER="$CONSOLE_USER" ATUM_PASSWORD="$CONSOLE_PASSWORD" \
  ./atum state
```

`atum` leaves nothing behind except the static key written by `atum key`; the
certificate and its private key for `atum ssh` are temporary and removed when ssh
exits. It does not need kubectl, a kubeconfig or cluster credentials.

## When a command fails

| Symptom | Likely cause | Check |
|---|---|---|
| `set ATUM_CONSOLE ...` | no config file and no environment | `~/.atumrc`, `ATUM_CONSOLE` |
| `set ATUM_PASSWORD ...` | the file exists but the password is empty | `ATUM_PASSWORD`, `console-password.sh` |
| `401` or `authentication required` | wrong user/password, or a disabled account | sign in to the console, or rotate with `console-password.sh` |
| `403` with a role and capability | the account may not do this | [roles and capabilities](../reference/roles-and-capabilities.md) |
| `404` from a name command | the instance does not exist, or the name is wrong | `atum list` |
| `409` on create | the name is taken | `atum list`, choose another name |
| `502` on upgrade | the new version did not become ready; it was rolled back | `atum logs`, `atum versions` |
| curl certificate error | the console uses a private CA | `CURL_CA_BUNDLE` |
