# Administration

**Status:** generated from the source; do not edit by hand.

API tokens, people and roles, the audit trail, the catalog of seeded versions.

This page is generated from the contract in
`console/lib/openapi.js`. The machine-readable form is
[`v1.json`](../openapi/v1.json) for the public API and
[`console.json`](../openapi/console.json) for the console's own.

Operations marked **Unreleased** are implemented on `main` and not in the
tagged release; see [feature status](../feature-status.md).

## `GET /api/audit`

**Surface:** console — `GET /api/audit`<br>**Capability:** `audit:read`<br>**Status:** Released

The audit trail

**Responses**

| Status | What it means |
|---|---|
| `200` | flat lines and split records |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

| Field | Type | Required | Notes |
|---|---|---|---|
| `events` | array | no |  |
| `records` | array | no |  |
| `limit` | integer | no |  |

---

## `GET /api/tokens`

**Surface:** console — `GET /api/tokens`<br>**Capability:** `tokens:manage`<br>**Status:** Released

The API tokens, without their values

**Responses**

| Status | What it means |
|---|---|
| `200` | the tokens |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

| Field | Type | Required | Notes |
|---|---|---|---|
| `tokens` | array | no |  |

---

## `POST /api/tokens`

**Surface:** console — `POST /api/tokens`<br>**Capability:** `tokens:manage`<br>**Status:** Released

Mint a token, with a role and an optional allowlist

**Request body**

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes |  |
| `role` | string | no |  |
| `instances` | array | no |  |
| `ttlSeconds` | integer | no |  |

```json
{
  "name": "ci",
  "role": "operator",
  "instances": [
    "demo"
  ],
  "ttlSeconds": 86400
}
```

**Responses**

| Status | What it means |
|---|---|
| `201` | created; the value is in this answer only |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | no |  |
| `scopes` | array | no |  |
| `role` | string | no |  |
| `owner` | string | no |  |
| `instances` | array | no |  |
| `created` | string | no |  |
| `expires` | string | no |  |
| `lastUsed` | string | no |  |
| `token` | string | no | shown once, on create |
| `note` | string | no |  |
| `revoked` | boolean | no |  |

---

## `DELETE /api/tokens/{name}`

**Surface:** console — `DELETE /api/tokens/{name}`<br>**Capability:** `tokens:manage`<br>**Status:** Released

Revoke a token

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the token name |

**Responses**

| Status | What it means |
|---|---|
| `200` | revoked |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | no |  |
| `scopes` | array | no |  |
| `role` | string | no |  |
| `owner` | string | no |  |
| `instances` | array | no |  |
| `created` | string | no |  |
| `expires` | string | no |  |
| `lastUsed` | string | no |  |
| `token` | string | no | shown once, on create |
| `note` | string | no |  |
| `revoked` | boolean | no |  |

---

## `GET /api/users`

**Surface:** console — `GET /api/users`<br>**Capability:** `users:manage`<br>**Status:** Released

The people who may sign in

**Responses**

| Status | What it means |
|---|---|
| `200` | the users, and the break-glass account if configured |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

| Field | Type | Required | Notes |
|---|---|---|---|
| `users` | array | no |  |
| `breakGlass` | string \\| null | no |  |

---

## `POST /api/users`

**Surface:** console — `POST /api/users`<br>**Capability:** `users:manage`<br>**Status:** Released

Add a person

**Request body**

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes |  |
| `password` | string | yes |  |
| `role` | string | yes |  |

```json
{
  "name": "sam",
  "password": "a long passphrase",
  "role": "operator"
}
```

**Responses**

| Status | What it means |
|---|---|
| `201` | created |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | no |  |
| `role` | string | no |  |
| `created` | string | no |  |
| `disabled` | boolean | no |  |
| `capabilities` | array | no |  |

---

## `DELETE /api/users/{name}`

**Surface:** console — `DELETE /api/users/{name}`<br>**Capability:** `users:manage`<br>**Status:** Released

Remove a person

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the user name |

**Responses**

| Status | What it means |
|---|---|
| `200` | removed |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | this would leave no admin |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

object.

---

## `PUT /api/users/{name}`

**Surface:** console — `PUT /api/users/{name}`<br>**Capability:** `users:manage`<br>**Status:** Released

Change a role, a password, or disable a person

Only the fields given are touched, so disabling cannot blank a role. The last admin cannot be demoted or disabled (409).

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the user name |

**Request body**

| Field | Type | Required | Notes |
|---|---|---|---|
| `role` | string | no |  |
| `password` | string | no |  |
| `disabled` | boolean | no |  |

```json
{
  "role": "viewer"
}
```

**Responses**

| Status | What it means |
|---|---|
| `200` | updated |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | this would leave no admin |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | no |  |
| `role` | string | no |  |
| `created` | string | no |  |
| `disabled` | boolean | no |  |
| `capabilities` | array | no |  |

---

## `GET /api/v1`

**Surface:** public v1 — `GET /api/v1`<br>**Capability:** no credential is read: the handler answers before the token check, and the table's `instances:read` entry only exists so the gate knows the path<br>**Status:** Released

A readable index of the public API

The canonical discovery path. `/api/v1/` is accepted as an alias and answers exactly the same thing with the same open policy; clients should use this form.

**Responses**

| Status | What it means |
|---|---|
| `200` | an HTML index |

---

## `GET /api/v1/audit`

**Surface:** public v1 — `GET /api/v1/audit`<br>**Capability:** `usage:read`<br>**Status:** Released

The audit trail

**Responses**

| Status | What it means |
|---|---|
| `200` | the trail |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

| Field | Type | Required | Notes |
|---|---|---|---|
| `events` | array | no |  |
| `records` | array | no |  |

---

## `GET /api/v1/health`

**Surface:** public v1 — `GET /api/v1/health`<br>**Capability:** no credential is read: the handler answers before the token check, and the table's `instances:read` entry only exists so the gate knows the path<br>**Status:** Released

Liveness; no credential

**Responses**

| Status | What it means |
|---|---|
| `200` | the process is up |

**Success fields**

| Field | Type | Required | Notes |
|---|---|---|---|
| `ok` | boolean | no |  |
| `version` | string | no |  |

---

## `GET /api/v1/openapi.json`

**Surface:** public v1 — `GET /api/v1/openapi.json`<br>**Capability:** no credential is read: the handler answers before the token check, and the table's `instances:read` entry only exists so the gate knows the path<br>**Status:** Released

This document

**Responses**

| Status | What it means |
|---|---|
| `200` | the OpenAPI document |

**Success fields**

object.

---

## `GET /api/v1/tokens`

**Surface:** public v1 — `GET /api/v1/tokens`<br>**Capability:** `tokens:manage`<br>**Status:** Released

The tokens, without their values (console password only)

Requires the console password (or an admin session), not a token: a token cannot mint a token.

**Responses**

| Status | What it means |
|---|---|
| `200` | the tokens |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

array.

---

## `POST /api/v1/tokens`

**Surface:** public v1 — `POST /api/v1/tokens`<br>**Capability:** `tokens:manage`<br>**Status:** Released

Make a token; it is shown once (console password only)

**Request body**

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes | 2-40 lowercase letters, digits or dashes |
| `scopes` | array | no |  |
| `ttlSeconds` | integer | no |  |

```json
{
  "name": "ci",
  "scopes": [
    "read",
    "write"
  ],
  "ttlSeconds": 86400
}
```

**Responses**

| Status | What it means |
|---|---|
| `201` | created; the value is in this answer only |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | no |  |
| `scopes` | array | no |  |
| `role` | string | no |  |
| `owner` | string | no |  |
| `instances` | array | no |  |
| `created` | string | no |  |
| `expires` | string | no |  |
| `lastUsed` | string | no |  |
| `token` | string | no | shown once, on create |
| `note` | string | no |  |
| `revoked` | boolean | no |  |

---

## `DELETE /api/v1/tokens/{name}`

**Surface:** public v1 — `DELETE /api/v1/tokens/{name}`<br>**Capability:** `tokens:manage`<br>**Status:** Released

Revoke a token (console password only)

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the token name |

**Responses**

| Status | What it means |
|---|---|
| `200` | revoked |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | no |  |
| `scopes` | array | no |  |
| `role` | string | no |  |
| `owner` | string | no |  |
| `instances` | array | no |  |
| `created` | string | no |  |
| `expires` | string | no |  |
| `lastUsed` | string | no |  |
| `token` | string | no | shown once, on create |
| `note` | string | no |  |
| `revoked` | boolean | no |  |

---

## `GET /api/v1/tokens/{name}`

**Surface:** public v1 — `GET /api/v1/tokens/{name}`<br>**Capability:** `tokens:manage`<br>**Status:** Released

One token's name, scopes and expiry (console password only)

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the token name |

**Responses**

| Status | What it means |
|---|---|
| `200` | the token metadata |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | no |  |
| `scopes` | array | no |  |
| `role` | string | no |  |
| `owner` | string | no |  |
| `instances` | array | no |  |
| `created` | string | no |  |
| `expires` | string | no |  |
| `lastUsed` | string | no |  |
| `token` | string | no | shown once, on create |
| `note` | string | no |  |
| `revoked` | boolean | no |  |

---

## `GET /api/v1/versions`

**Surface:** public v1 — `GET /api/v1/versions`<br>console — `GET /api/versions`<br>**Capability:** `instances:read`<br>**Status:** Released

The OpenCode versions seeded on this node, and what runs each

The same result as the console's `GET /api/versions`: the seeded versions oldest first, the newest, and how many instances run each. Pass one of `versions` to an upgrade; a version that is not in this list cannot start.

**Responses**

| Status | What it means |
|---|---|
| `200` | the versions |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

| Field | Type | Required | Notes |
|---|---|---|---|
| `versions` | array | no |  |
| `newest` | string \\| null | no |  |
| `inUse` | object | no |  |

---

## `GET /api/version`

**Surface:** console — `GET /api/version`<br>**Capability:** `instances:read`<br>**Status:** Released

The console's own version

The console build's version string, or `dev`. A signed-in caller may read it; `GET /api/v1/health` also carries it on the public surface.

**Responses**

| Status | What it means |
|---|---|
| `200` | the version |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

| Field | Type | Required | Notes |
|---|---|---|---|
| `version` | string | no |  |

---

## `GET /healthz`

**Surface:** console — `GET /healthz`<br>**Capability:** none (open)<br>**Status:** Released

Readiness, including whether the console is draining

Answers `503` with `draining: true` once a shutdown has begun, so the ingress stops sending traffic before the pod goes away. A draining console is still alive; that is `/livez`.

**Responses**

| Status | What it means |
|---|---|
| `200` | ready |
| `503` | draining; stop routing traffic here |

**Success fields**

| Field | Type | Required | Notes |
|---|---|---|---|
| `ok` | boolean | no |  |
| `draining` | boolean | no |  |

---

## `GET /livez`

**Surface:** console — `GET /livez`<br>**Capability:** none (open)<br>**Status:** Released

Liveness: the console process is up

Answers as soon as the process can answer, even while it drains. The kubelet's liveness probe uses it, so it must not depend on the cluster or on readiness.

**Responses**

| Status | What it means |
|---|---|
| `200` | the process is up |

**Success fields**

| Field | Type | Required | Notes |
|---|---|---|---|
| `ok` | boolean | no |  |
