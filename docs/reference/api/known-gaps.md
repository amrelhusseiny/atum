# Known contract gaps

**Status:** generated from the source; do not edit by hand.

Places where the source, the old reference or the capability table and the
implemented behaviour disagree. They are recorded here rather than fixed by
documenting a route that does not work. The documentation gate fails if one is
quietly removed from this list while the underlying gap remains, or if a new
one is added without a decision.

| Surface | Kind | Route | What is wrong | Affected |
|---|---|---|---|---|
| v1 | missing | `GET /api/v1/versions` | V1_CAPABILITIES and the old hand-written spec list it, but createV1 has no handler; the request falls through to 404. The MCP tool console_versions consequently cannot work. | `console_versions` |
| console | missing | `GET /api/version` | server.js serves it, but ROUTE_CAPABILITIES has no entry, so the capability gate answers 500 ('this route has no capability') before the handler runs. | — |
| console | uncovered | `DELETE /api/instances/{name}/terminal` | server.js serves it, but ROUTE_CAPABILITIES has no DELETE entry and unknownPath() only asks whether the path is known at all. The gate therefore skips authentication and the capability check: an unauthenticated caller who knows a session id can close that terminal. Fails open; the fix belongs in access.js, not in prose. | — |
| console | stale-doc | `GET /i/{name}/port/{port}/{path}` | The old single-page reference documented a port proxy here. server.js implements only /i/{name}/open and /i/{name}/workspace/*; published apps get their own host instead. | — |

## What is not a gap

A route that exists but has no browser page, or a
capability no role holds, is a design choice, not an inconsistency. The
one-file rule for this page: it changes only with a source change, not with a
documentation edit.
