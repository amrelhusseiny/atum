# Connect over SSH

**Status:** Released in v2.0.0. Applies to `main`.

## SSH into the container

Every instance runs its own sshd, **keys only** — the password is never
accepted. Two ways in, one of them deliberately short-lived:

**A certificate that expires.** The console holds an SSH CA; on request it
signs a certificate good for **ten minutes**, with an ephemeral key that is
deleted when ssh exits. Nothing long-lived is written down, and the instance
trusts the CA rather than a key:

```bash
./oc ssh demo                    # certificate, connect, clean up
./oc ssh demo ls -la /workspace  # a command, and out
```

**The static key**, for `~/.ssh/config`, scp and editors. The card's
**Connect** panel offers it behind a warning, because it is a long-lived
credential for one disposable container and it lands in your Downloads folder:

```bash
ssh -i opencode-demo.key -p <sshPort> root@<your-domain>
```

The **Connect** script is the convenient form of the static key: it writes the
key to a private temporary file, runs ssh, and removes the file on exit. It is
still a long-lived credential for one disposable container, embedded in a file
that lands in your Downloads folder — delete it when you are done, and prefer
the certificate. Downloading it is audited (`credential.ssh-config`).

Without `CONSOLE_TLS_SECRET` the console serves plain `http://`, so the script
and the key it carries cross the network unencrypted. Put the console behind
TLS before using the static key that way; the certificate path is unaffected.

Every issue of a certificate, and every key download, is written to the audit
log — `GET /api/audit` — so a control plane that hands out shells can say who
asked.

An instance can be created **without ssh** (`ssh: false`): no sshd runs and the
key opens nothing. The console's Shell and the browser terminal cover most of
what ssh is for.

| | |
|---|---|
| `PasswordAuthentication` | `no` |
| `KbdInteractiveAuthentication` | `no` |
| `PermitRootLogin` | `prohibit-password` |
| `PubkeyAuthentication` | `yes` |
| `AuthorizedKeysFile` | `/root/.ssh/authorized_keys` |

Or run a task inside the container:

```bash
kubectl -n opencode-sandbox exec deploy/opencode-<name> -- opencode run "your prompt"
kubectl -n opencode-sandbox exec deploy/opencode-<name> -- opencode models
```

The web UI has a real terminal built in (the server advertises
`persistentPty`), so the browser can do everything the CLI can.
