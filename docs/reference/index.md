# Reference

**Status:** navigation; each linked page carries its own status line, and the generated pages say so.

Lookup pages. Where a page can be generated from the source it is, and
`make docs-check` fails when the committed copy and the code disagree.

| Page | Source of truth | Generated |
|---|---|---|
| [HTTP API](http-api.md) | `console/server.js`, `console/lib/v1.js` | no — single page for now, split and generated in a later milestone |
| [MCP tools](mcp-tools.md) | `console/lib/tools.js` | **yes** |
| [Roles and capabilities](roles-and-capabilities.md) | `console/lib/users.js` | **yes** |
| [`oc`](cli-oc.md) | the header of the `oc` script | **yes** |
| [`sandbox`](cli-sandbox.md) | the header of the `sandbox` script | **yes** |
| [Configuration](configuration.md) | `config.env.example`, `cluster/console.yaml` | **yes** |
| [Supported environments](supported-environments.md) | CI matrix, installer, manifests | no |
| [Instance template](instance-template.md) | `opencode/manifests.yaml` | no |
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
