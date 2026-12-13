# Route coverage

**Status:** generated from the source; do not edit by hand.

The capability tables in `console/lib/access.js` are the authoritative route
inventory; the OpenAPI documents are the contract. This page compares them.
It is generated, and `make docs-check` fails on a new route with no contract or
a documented route with no route. The entries below are declared gaps, not
silent ones: see [known gaps](known-gaps.md).

## public v1

Documented operations: **51** (including mounts shared with the other surface).

Routes in the capability table with no documented operation (0):

None.


Documented operations with a capability but no rule (0):

None.


Deliberately open (no capability, checked before the gate) (0):

None.


## console

Documented operations: **73** (including mounts shared with the other surface).

Routes in the capability table with no documented operation (0):

None.


Documented operations with a capability but no rule (0):

None.


Deliberately open (no capability, checked before the gate) (2):

| Method | Path |
|---|---|
| `GET` | `/livez` |
| `GET` | `/healthz` |

## Read from the server itself

`console/server.js` is scanned for its own route matchers, because the
capability table is written by hand and can lose a route. Distinct paths
served: **44**. Paths with neither an operation nor a
declared gap: **0**.

Every served path is in the contract or in [known gaps](known-gaps.md).

## Known gaps

| Surface | Route | Why |
|---|---|---|
| v1 | `GET /api/v1/versions` | V1_CAPABILITIES and the old hand-written spec list it, but createV1 has no handler; the request falls through to 404. The MCP tool console_versions consequently cannot work. |
| console | `GET /api/version` | server.js serves it, but ROUTE_CAPABILITIES has no entry, so the capability gate answers 500 ('this route has no capability') before the handler runs. |
| console | `DELETE /api/instances/{name}/terminal` | server.js serves it, but ROUTE_CAPABILITIES has no DELETE entry and unknownPath() only asks whether the path is known at all. The gate therefore skips authentication and the capability check: an unauthenticated caller who knows a session id can close that terminal. Fails open; the fix belongs in access.js, not in prose. |
| console | `GET /i/{name}/port/{port}/{path}` | The old single-page reference documented a port proxy here. server.js implements only /i/{name}/open and /i/{name}/workspace/*; published apps get their own host instead. |
