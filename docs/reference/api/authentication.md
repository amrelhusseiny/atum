# Authentication and access

**Status:** generated from the source; do not edit by hand.

Sign in, sign out, and ask who the caller is. Tokens and users are under Administration.

This page is generated from the contract in
`console/lib/openapi.js`. The machine-readable form is
[`v1.json`](../openapi/v1.json) for the public API and
[`console.json`](../openapi/console.json) for the console's own.

Operations marked **Unreleased** are implemented on `main` and not in the
tagged release; see [feature status](../feature-status.md).

## `POST /api/login`

**Surface:** console — `POST /api/login`<br>**Capability:** none — public, answered before the gate<br>**Status:** Released

Sign in and receive a session cookie

**Request body**

| Field | Type | Required | Notes |
|---|---|---|---|
| `username` | string | yes |  |
| `password` | string | yes |  |

```json
{
  "username": "opencode",
  "password": "correct horse battery staple"
}
```

**Responses**

| Status | What it means |
|---|---|
| `200` | signed in |
| `429` | too many attempts; the client is throttled for a minute |

**Success fields**

| Field | Type | Required | Notes |
|---|---|---|---|
| `ok` | boolean | no |  |
| `user` | string | no |  |
| `role` | string | no |  |

---

## `POST /api/logout`

**Surface:** console — `POST /api/logout`<br>**Capability:** none — public, answered before the gate<br>**Status:** Released

Sign out and clear the cookie

**Responses**

| Status | What it means |
|---|---|
| `200` | signed out |

**Success fields**

| Field | Type | Required | Notes |
|---|---|---|---|
| `ok` | boolean | no |  |

---

## `GET /api/me`

**Surface:** console — `GET /api/me`<br>**Capability:** `authenticated`<br>**Status:** Released

Who the caller is, and what they may do

**Responses**

| Status | What it means |
|---|---|
| `200` | the actor |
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
| `via` | string | no |  |
| `instances` | array | no |  |
| `capabilities` | array | no |  |
| `breakGlass` | boolean | no |  |

---

## `GET /api/v1/me`

**Surface:** public v1 — `GET /api/v1/me`<br>**Capability:** `authenticated`<br>**Status:** Unreleased

Who this token is: its name, role, allowlist and capabilities

The same role table the console enforces. A client uses it to show only what it may do; the server still checks every call.

**Responses**

| Status | What it means |
|---|---|
| `200` | the actor |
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
| `via` | string | no |  |
| `instances` | array | no |  |
| `capabilities` | array | no |  |
| `breakGlass` | boolean | no |  |
