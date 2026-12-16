# `atum-sandbox` command reference

**Status:** generated from the source; do not edit by hand.

`atum-sandbox` is the kubectl-side helper: it reads the instance's Ingress and
Secrets directly, so it needs a kubeconfig and is meant for the machine that
runs the cluster (or an SSH session on it). Use
[`atum`](cli-atum.md) when you only have the console's URL.

| Command | What it does |
|---|---|
| ./atum-sandbox list | the instances |
| ./atum-sandbox url <name> | the URL, the credentials and a curl example |
| ./atum-sandbox attach <name> | open the TUI against the instance |
| ./atum-sandbox attach <name> --host | use your own client over HTTP instead |
| ./atum-sandbox exec <name> "task" | run a one-shot task in the container |
| ./atum-sandbox ssh <name> | the ssh command for the host |
| ./atum-sandbox ssh-config | one ssh alias per instance, to paste |
| ./atum-sandbox zed | the Zed settings to paste |

`./atum-sandbox list` is the default when no command is given.
