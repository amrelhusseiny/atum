# Migration ledger (M1)

**Status:** an M1 record, not product documentation.

Where the old monolith went. Every section of the previous `README.md` and
`API.md` has a destination; nothing was dropped.

## README

| Source lines | Was | Now |
|---|---|---|
| 1–39 | title, pitch, feature table | `README.md` (rewritten), `docs/index.md` |
| 40–87 | quick start | [install on Kubernetes](../start/install-kubernetes.md) |
| 88–104 | speed table | [design decisions](../explanation/design-decisions.md) |
| 105–134 | `make` targets | [development](../contributing/development.md) |
| 135–232 | the API, curl | [use the HTTP API](../guides/use-the-api.md) |
| 233–263 | usage | [usage](../guides/usage.md) |
| 264–359 | MCP | [use MCP](../guides/use-mcp.md) |
| 360–382 | evals | [testing](../contributing/testing.md) |
| 383–402 | what the installer checks | [install on Kubernetes](../start/install-kubernetes.md) |
| 403–434 | configuration | [configuration](../reference/configuration.md) (generated) |
| 435–454 | target requirements | [supported environments](../reference/supported-environments.md) |
| 455–463 | moving a console | [back up and restore](../guides/back-up-and-restore.md), "Move a console" |
| 464–516 | a host that changes networks | [stable address](../guides/stable-address.md) |
| 519–590 | the console | [use the console](../guides/using-the-console.md) |
| 591–634 | a shell | [shell](../guides/shell.md) |
| 635–674 | a host of its own | [publish a port](../guides/publish-a-port.md) |
| 675–700 | on the tailnet | [tailnet and TLS](../guides/tailnet-and-tls.md) |
| 701–725 | when a port does not answer | [troubleshoot](../guides/troubleshoot.md) |
| 726–740 | opening signs you in | [connect](../guides/connect-to-a-sandbox.md) |
| 741–782 | the look, PWA | [design decisions](../explanation/design-decisions.md) |
| 783–831 | sleep, wake, upgrade | [sleep and upgrade](../guides/sleep-wake-upgrade.md) |
| 832–862 | access | [people and roles](../guides/people-roles-tokens.md) |
| 863–941 | memory, its backup | [memory](../guides/memory-and-search.md), [backup](../guides/back-up-and-restore.md) |
| 942–1019 | history, its backup | [session history](../guides/session-history.md), [backup](../guides/back-up-and-restore.md) |
| 1020–1047 | what a sandbox may do | [isolation](../explanation/isolation-and-network.md) |
| 1048–1066 | light and dark | [design decisions](../explanation/design-decisions.md) |
| 1067–1118 | scripts, editor, `atum` | [connect](../guides/connect-to-a-sandbox.md), [`atum`](../reference/cli-atum.md) |
| 1119–1143 | from another agent | [use the HTTP API](../guides/use-the-api.md) |
| 1144–1235 | architecture, binary cache | [architecture](../explanation/architecture.md) |
| 1236–1294 | secrets | [the broker](../explanation/secrets-broker.md) |
| 1295–1365 | providers | [secrets and providers](../guides/secrets-and-providers.md) |
| 1366–1436 | container limits, network | [isolation](../explanation/isolation-and-network.md) |
| 1437–1510 | reaching, SSH | [connect](../guides/connect-to-a-sandbox.md), [SSH](../guides/ssh-and-keys.md) |
| 1511–1610 | TLS, HTTP/3 | [tailnet and TLS](../guides/tailnet-and-tls.md) |
| 1611–1651 | portability, caveats | [supported environments](../reference/supported-environments.md) |
| 1652–1725 | layout, console stack | [architecture](../explanation/architecture.md) |
| 1726–1742 | security posture | [isolation](../explanation/isolation-and-network.md) |
| 1743–1776 | audit trail | [audit trail](../guides/audit-trail.md) |
| 1777–1795 | headers | [security headers](../reference/security-headers.md) |
| 1796–1809 | limits | [isolation](../explanation/isolation-and-network.md) |
| 1810–1815 | contributing | `README.md`, [contributing](../contributing/index.md) |

## API.md

Moved to [reference/api/index.md](../reference/api/index.md) and split by domain
when the reference was regenerated from the OpenAPI contract. The console's
`/api` (session or Basic auth) and the public `/api/v1` (bearer token) now share
one module and one set of operation definitions, with the shared routes listing
both mounts. No route description was dropped; routes the implementation does
not serve are listed in [known gaps](../reference/api/known-gaps.md) instead of
being documented as if they worked.

## Claims removed or corrected

| Claim | Where it was | What changed |
|---|---|---|
| `CONSOLE_IP_ALLOWLIST` restricts the console | README config sample, README security posture, SECURITY.md | removed from configuration and environments; stated as a known limitation and roadmap item |
| `--harness` / `harness: opencode\|pi\|commandcode` | README blurb, `atum` help, API endpoint table | removed from documentation and from `atum`'s help text and usage string; the parser still accepts the flag and ignores it (behaviour unchanged), recorded as a limitation |
| "fourteen MCP tools" | README intro and MCP section | count removed from prose; a generated table carries the real 24, and the per-role counts |
| "a dashboard with four tabs" | README console section | nine destinations, with a table and a guide per tab |
| four roles | README role table | five, with `sandbox` marked unreleased |
| "no keys of its own" | README architecture ASCII | the console is namespace-scoped; it holds the SSH CA, the session key and the user/token stores |
| unreleased features described as shipped | README memory, history, backup, shell window | status line on each page; [feature status](../reference/feature-status.md) draws the line |
| `files :4097`, `shell :4098` | README and architecture diagrams, the instance-template port table, troubleshooting | the template declares only 4096, 22 and 8081; the file API and pty are served on 4096. Corrected, not invented ports |
| the agent `securityContext` "drops every capability" | instance-template lifecycle section | the agent keeps root's default capabilities; the broker drops `ALL`. Corrected from the manifest |
| "no mounted Secrets" in the agent container | README security bullets, isolation table | the agent gets its own publish token as an environment variable; the secret store is mounted only in the broker. Narrowed to what is true |
| "The Secret is never mounted anywhere" | the broker explanation | it is mounted into the broker container and read there first, with the API as fallback. Corrected |
| a prompt's provider and model must match creation | first-sandbox, use-the-api, use-mcp, generated MCP description | an instance carries every configured provider; a provider it does not carry is refused. Corrected at the source in `console/lib/tools.js` |
| Usage window and archived spend described as released | usage guide and HTTP reference | the endpoint is released; the `since`/`until` window and archive merge are unreleased. Marked |
| two per-port proxy routes documented under `/i/<name>/` | the old single-page HTTP reference | removed. `server.js` implements only the open route and the workspace file route; a published app gets its own host. The removed forms are recorded as a gap in the contract |
| `GET /api/v1/versions` documented as an operation | the old hand-written OpenAPI in `console/lib/v1.js` | restored in the M2 remediation: `createV1` serves it from the same helper as the console route, and the `console_versions` MCP tool works again |
| the request gate allowed a known path with an unregistered method | the console and v1 request gates | one fail-closed `authorize()` now answers 405 with `Allow` or 404, normalizes `HEAD` to `GET`, and never maps `OPTIONS` to a capability |
| "containers keep the key they were made with" | console and providers guides | the broker reloads its secrets within seconds; only the model list is fixed at creation. Corrected |
| "Docker is enough" | three install/quick-start pages | the Docker path still needs `kubectl` to drive the k3d cluster. Corrected |
| `terminationGracePeriodSeconds` in the template | instance-template lifecycle section | the template does not set one. Removed rather than left as a plausible detail |

## Deferred, on purpose

| Item | Milestone |
|---|---|
| Split and generate the HTTP reference by auth model | M2 |
| Replace the ASCII architecture with the eleven Mermaid diagrams | M4 |
| Capture screenshots and recordings; add the hero image | M5 |
| Normalise `CHANGELOG.md` (five `### Added` under `Unreleased`) | M7 — the docs gate covers `docs/` and the other root Markdown, but not `CHANGELOG.md`, until then |
| Add the IP allowlist to the roadmap | M1 (done, item 8) |

## Verification for this milestone

| Check | Result |
|---|---|
| Unit tests (unchanged) | 394 passed, 0 failed, 0 skipped |
| Static gate `scripts/check.sh` | 104 passed, 0 failed, 0 skipped |
| `make docs-check` | 56 files, 0 problems |
| Docs gate self-test | a duplicate heading, a broken link and an unbalanced fence each fail it |
