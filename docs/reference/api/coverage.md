# Route coverage

**Status:** generated from the source; do not edit by hand.

The capability tables in `console/lib/access.js` are the authoritative route
inventory; the OpenAPI documents are the contract. This page compares them.
It is generated, and `make docs-check` fails on a new route with no contract or
a documented route with no route. The entries below are declared gaps, not
silent ones: see [known gaps](known-gaps.md).

## public v1

Documented operations: **52** (including mounts shared with the other surface).

Routes in the capability table with no documented operation (0):

None.


Documented operations with a capability but no rule (0):

None.


Deliberately open (no capability, checked before the gate) (3):

| Method | Path |
|---|---|
| `GET` | `/api/v1/health` |
| `GET` | `/api/v1/openapi.json` |
| `GET` | `/api/v1` |

Delegated to the console administrator (checked in the handler, not by the capability table) (0):

None.


## console

Documented operations: **74** (including mounts shared with the other surface).

Routes in the capability table with no documented operation (0):

None.


Documented operations with a capability but no rule (0):

None.


Deliberately open (no capability, checked before the gate) (4):

| Method | Path |
|---|---|
| `GET` | `/livez` |
| `GET` | `/healthz` |
| `POST` | `/api/login` |
| `POST` | `/api/logout` |

Delegated to the console administrator (checked in the handler, not by the capability table) (0):

None.


## Read from the server itself

`console/server.js` is scanned for its own route matchers, because the
capability table is written by hand and can lose a route. Distinct paths
served: **45**. Paths with neither an operation nor a
declared gap: **0**.

Every served path is in the contract or in [known gaps](known-gaps.md).

## Known gaps

| Surface | Route | Why |
|---|---|---|
| console | `GET /i/{name}/port/{port}/{path}` | The old single-page reference documented a port proxy here. server.js implements only /i/{name}/open and /i/{name}/workspace/*; published apps get their own host instead. |
