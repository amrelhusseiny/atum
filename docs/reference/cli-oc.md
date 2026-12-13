# `oc` command reference

**Status:** generated from the source; do not edit by hand.

`oc` talks to the console's HTTP API. It needs no kubectl and no kubeconfig —
only the console's URL and a password, from the environment or `~/.ocrc`:
`OC_CONSOLE`, `OC_USER`, `OC_PASSWORD` (and optionally `OC_CA` for a private
CA). `oc --help` prints this same list.

| Command | What it does |
|---|---|
| oc list | the instances |
| oc create <name> [options] | create an instance |
| oc open <name> | print the web UI url |
| oc ssh <name> | open a shell over ssh, with a ten-minute certificate |
| oc key <name> | download the private ssh key |
| oc password <name> | print the instance password |
| oc logs <name> | tail the logs |
| oc restart <name> | restart the pod |
| oc hibernate <name> | stop the pod, keep the volumes (persistent only) |
| oc wake <name> | start it again |
| oc versions | the OpenCode versions on the node |
| oc upgrade <name> [version] | move to the newest (or given) version; rolled back if it fails |
| oc destroy <name> | destroy the instance |
| oc secrets | the secret names |
| oc ports <name> | the published ports |
| oc expose <name> <port> | publish a port of an instance |
| oc unexpose <name> <port> | stop publishing it |
| oc state | everything, as json |

Aliases: `oc url` is `oc open`, `oc rm` is `oc destroy`, `oc sleep` is
`oc hibernate`. `oc help` prints the list.

Each command is one call to a route in the
[HTTP API reference](api/index.md); the command set is parsed from the header of
the `oc` script, so it cannot drift.
