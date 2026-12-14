# API conventions

**Status:** describes the contract in [`console/lib/openapi.js`](../../../console/lib/openapi.js); generated pages under [the API reference](index.md) carry the per-operation detail.

This page covers the rules the same for every operation: which surface to call,
how to authenticate, what an error looks like, how pages are addressed, and what
the release labels mean. It does not repeat route tables; those are generated.

## Two surfaces, one implementation

| Surface | Prefix | Credential | Contract |
|---|---|---|---|
| Public v1 | `/api/v1` | `Authorization: Bearer atum_...` | the stable, machine-facing promise |
| Console | `/api` | session cookie, or HTTP Basic | the console's own pages and `atum` |

Both are served by the same handlers for memory, archive, backups and usage, so
a permission cannot be enforced on one and forgotten on the other. The console's
routes may change with its UI; `/api/v1` is the surface to build against.

The base URL is the console's host, for example `https://console.example.com`.
The console's namespace is the only scope: no route can create or read anything
outside it.

### Instance names

Every per-instance route takes a DNS label: lowercase letters, digits and
dashes, at most 40 characters. A name is used in a Kubernetes object name and a
hostname, so a percent-encoded `/`, `@` or `#` is refused with `400` before any
cluster call is made.

## Authentication

### Public v1: bearer tokens

A token is minted in the console's Administration tab, with the console
password. It has a role, and may be narrowed to a list of instance names. Send
it as:

```http
Authorization: Bearer atum_...
```

`GET /api/v1/me` answers the token's name, role, allowlist and capabilities. A
client uses that to hide what it may not do; the server still checks every call
and answers `403` when the capability is missing.

A token is shown once, when it is created. It cannot mint another token: token
management requires the console password or an admin session.

### Console: session cookie or Basic auth

A browser posts its username and password to `POST /api/login` and receives an
HttpOnly cookie named `atum_session`:

```http
Set-Cookie: atum_session=...; Path=/; Max-Age=2592000; HttpOnly; SameSite=Strict; Secure
```

The cookie lasts 30 days and stops working when the password changes.
`POST /api/logout` clears it. A script can instead send HTTP Basic on every
request, with the console username and password:

```bash
curl -s -u "$CONSOLE_USER:$CONSOLE_PASSWORD" https://console.example.com/api/state
```

An unauthenticated call answers a JSON `401`; it deliberately does not send a
`WWW-Authenticate` challenge, so a browser fetch shows the login form instead of
a native password dialog.

A request to `/api/...` carrying an `Origin` header is accepted only from the
console's own host (or its configured `CONSOLE_HOST`). This stops a page an
agent wrote on an app host from driving the console with a borrowed cookie.

### The break-glass account

The password set with `./scripts/console-password.sh` is an admin account named
by `CONSOLE_USER`. It is not stored in the users Secret and cannot be edited or
deleted through the users routes.

## Errors

The two surfaces use different envelopes. A client should branch on the HTTP
status, not parse the prose.

**Public v1** wraps the message with a stable code and a hint:

```json
{
  "error": {
    "code": "conflict",
    "message": "the instance is asleep",
    "hint": "POST /api/v1/instances/{name}/wake, then retry"
  }
}
```

**Console** returns a flat message, and adds the role and capability when the
refusal is an authorization one:

```json
{ "error": "your role (viewer) may not instances:write", "role": "viewer", "capability": "instances:write" }
```

| Status | Means |
|---|---|
| `400` | malformed request: a bad name, a missing field, an unreadable date |
| `401` | no usable credential |
| `403` | authenticated, but the capability or the instance allowlist says no |
| `404` | no such route, instance, document or session |
| `405` | the path exists but not with this method; read the `Allow` header |
| `409` | the state conflicts: the name exists, the instance is asleep, a version is stale, the last admin would be removed |
| `413` | the body or upload is too large |
| `422` | an invalid argument the handler rejected |
| `429` | login throttling; wait and retry |
| `503` | the console is draining and should not receive traffic |
| `500` | the console failed; the message is in the body |
| `502` | the instance or the embedding provider failed |
| `504` | a wait timed out |

Every operation lists the failure statuses its surface can answer — `400`,
`401`, `403`, `404`, `405`, `409`, `500` and `502` — plus the ones specific to
it, such as `201`, `202`, `304`, `413`, `422`, `429`, `503` and `504`. The
shared list is what the gate and the router can produce for any route; it is
not a promise that a particular call will. A status that is not listed is still
possible for an unexpected failure: the contract describes the intended
behaviour, not a guarantee that a bug cannot happen.

## Pagination and filtering

Lists use one of two schemes:

- **Offset pages.** `limit` (with a per-route maximum) and `offset`. The answer
  carries `count` and, for a search, `total`. This is used by documents,
  sessions and archive search.
- **Cursor pages.** `cursor` is an integer index, and the answer carries
  `nextCursor`, which is `null` on the last page. This is used for a live
  instance's transcript and archived messages, where the upstream list can grow
  between calls.

`GET /api/v1/instances` also answers an `ETag` and `Cache-Control: private,
no-cache`; send `If-None-Match` to get `304` when nothing changed.

Filters are per operation: `query`, `view`, `provider`, `tags`, `scope`,
`instance`, `since`, `until`, `raw`, `format` and `mode` all mean what their
operation says. A date that cannot be read is a `400` naming the parameter, not
a silently wider result.

## Release labels

Every operation carries one of three labels, shown on its generated page:

| Label | Means |
|---|---|
| **Released** | in the latest tagged release and supported |
| **Unreleased** | implemented on `main`, unit-tested, not in a tagged release |
| **Released in part** | the route is released, but a listed parameter or behaviour is not |

The label is documentation metadata (`x-release`), not an authorization
decision. [Feature status](../feature-status.md) is the authoritative table; if
a page and that table disagree, the table is right.

## Examples are synthetic

Every example uses `console.example.com`, `demo`, `commandcode` and placeholder
credentials. None was copied from a live cluster, and none is a claim that those
exact values exist on yours.

## Large bodies and streaming

JSON requests are small. Two operations take a binary body instead: the memory
and archive imports accept `application/gzip` or `application/vnd.sqlite3` and
are bounded by `MAX_IMPORT_BYTES`. Two responses are not JSON: the exports
return a gzipped SQLite file, and a workspace download returns the file's own
bytes.

The terminal's output and the MCP transport use event streams, which OpenAPI
cannot describe honestly. They have their own page:
[streaming and transport protocols](protocols.md).
