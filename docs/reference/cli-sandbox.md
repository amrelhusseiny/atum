# `sandbox` command reference

**Status:** generated from the source; do not edit by hand.

`sandbox` is the kubectl-side helper: it reads the instance's Ingress and
Secrets directly, so it needs a kubeconfig and is meant for the machine that
runs the cluster (or an SSH session on it). Use
[`oc`](cli-oc.md) when you only have the console's URL.

| Command | What it does |
|---|---|
| ./sandbox list | the instances |
| ./sandbox url <name> | the URL, the credentials and a curl example |
| ./sandbox attach <name> | open the TUI against the instance |
| ./sandbox attach <name> --host | use your own client over HTTP instead |
| ./sandbox exec <name> "task" | run a one-shot task in the container |
| ./sandbox ssh <name> | the ssh command for the host |
| ./sandbox ssh-config | one ssh alias per instance, to paste |
| ./sandbox zed | the Zed settings to paste |

`./sandbox list` is the default when no command is given.
