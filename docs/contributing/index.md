# Contributing

**Status:** describes this repository's process, not a released feature.

| Page | What it covers |
|---|---|
| [Development](development.md) | the commands, the layout, what a deploy does |
| [Testing](testing.md) | `make check`, the coverage floors, the eval suite |
| [Writing docs](writing-docs.md) | structure, status lines, diagrams, screenshots |
| [Release](release.md) | the version, the notes, the tag |

The ground rules live in [`CONTRIBUTING.md`](../../CONTRIBUTING.md). The short
version:

- **Never restart or delete an instance you did not create.** Clusters are
  shared.
- **No credentials in the repository.** `make check` scans for them.
- **A change is done when the suite passes**, not when it deployed.
- **Do not weaken a test to make a change pass.** If a test is wrong, say why in
  the change and fix the test on purpose.

## Documentation is part of the change

A pull request that changes a route, a flag, a role, a configuration key or an
MCP tool changes the documentation in the same commit. `make docs-check` fails
on drift in the generated parts, which is the point: what can be checked should
be a red build, not a discovery six months later.

## Where things live

| Path | What it is |
|---|---|
| `console/` | the API (`server.js`), the logic (`lib/`), the UI (`src/`) |
| `instance/` | the instance template, its entrypoints, the file and shell APIs |
| `broker/` | the secret broker |
| `cluster/` | namespace, RBAC, network policy, console manifests |
| `docs/` | this documentation |
| `scripts/` | the gates, the installer helpers, the deploy scripts |
| `atum`, `sandbox` | the two command line clients |
| `install.sh` | the guided installer |
