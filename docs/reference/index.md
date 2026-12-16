# Reference

**Status:** navigation; each linked page carries its own status line, and the generated pages say so.

Lookup pages. Where a page can be generated from the source it is, and
`make docs-check` fails when the committed copy and the code disagree.

| Page | Source of truth | Generated |
|---|---|---|
| [HTTP API](api/index.md) | `console/lib/openapi.js`, `console/lib/access.js` | **yes** — domains, JSON contract, coverage, gaps |
| [MCP tools](mcp-tools.md) | `console/lib/tools.js` | **yes** |
| [Roles and capabilities](roles-and-capabilities.md) | `console/lib/users.js` | **yes** |
| [`atum`](cli-atum.md) | the header of the `atum` script | **yes** |
| [`atum-sandbox`](cli-atum-sandbox.md) | the header of the `atum-sandbox` script | **yes** |
| [Configuration](configuration.md) | `config.env.example`, `cluster/console.yaml` | **yes** |
| [Supported environments](supported-environments.md) | CI matrix, installer, manifests | no |
| [Instance template](instance-template.md) | `instance/manifests.yaml` | no |
| [Security headers](security-headers.md) | `console/lib/headers.js` | no |
| [Feature status](feature-status.md) | `CHANGELOG.md`, `ROADMAP.md`, this tree | no |

## Conventions

- **Status line.** Every page says whether it describes released behaviour, an
  unreleased feature, or both.
- **No invented routes.** An endpoint is documented because it is dispatched in
  `console/server.js` or described in `console/lib/v1.js`, not because it would
  be convenient.
- **Counts come from code.** Tool counts, role counts and tab counts appear only
  where they are generated; prose avoids numbers that rot.
