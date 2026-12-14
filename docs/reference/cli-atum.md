# `atum` command reference

**Status:** generated from the source; do not edit by hand.

`atum` talks to the console's HTTP API. It needs no kubectl and no kubeconfig —
only the console's URL and a password, from the environment or `~/.atumrc`:
`ATUM_CONSOLE`, `ATUM_USER`, `ATUM_PASSWORD` (and optionally `ATUM_CA` for a private
CA). `atum --help` prints this same list.

| Command | What it does |
|---|---|
| atum list | the instances |
| atum create <name> [options] | create an instance |
| atum open <name> | print the web UI url |
| atum ssh <name> | open a shell over ssh, with a ten-minute certificate |
| atum key <name> | download the private ssh key |
| atum password <name> | print the instance password |
| atum logs <name> | tail the logs |
| atum restart <name> | restart the pod |
| atum hibernate <name> | stop the pod, keep the volumes (persistent only) |
| atum wake <name> | start it again |
| atum versions | the OpenCode versions on the node |
| atum upgrade <name> [version] | move to the newest (or given) version; rolled back if it fails |
| atum destroy <name> | destroy the instance |
| atum secrets | the secret names |
| atum ports <name> | the published ports |
| atum expose <name> <port> | publish a port of an instance |
| atum unexpose <name> <port> | stop publishing it |
| atum state | everything, as json |

Aliases: `atum url` is `atum open`, `atum rm` is `atum destroy`, `atum sleep` is
`atum hibernate`. `atum help` prints the list.

Each command is one call to a route in the
[HTTP API reference](api/index.md); the command set is parsed from the header of
the `atum` script, so it cannot drift.
