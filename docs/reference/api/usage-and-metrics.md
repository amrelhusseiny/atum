# Usage and metrics

**Status:** generated from the source; do not edit by hand.

Token, cost and session counts, live and from the archive.

This page is generated from the contract in
`console/lib/openapi.js`. The machine-readable form is
[`v1.json`](../openapi/v1.json) for the public API and
[`console.json`](../openapi/console.json) for the console's own.

Operations marked **Unreleased** are implemented on `main` and not in the
tagged release; see [feature status](../feature-status.md).

## `GET /api/system`

**Surface:** console — `GET /api/system`<br>**Capability:** `usage:read`<br>**Status:** Released

The cpu and memory counters only

**Responses**

| Status | What it means |
|---|---|
| `200` | one metrics sample |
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
| `system` | object | no |  |
| `at` | string | no |  |

---

## `GET /api/usage`

**Surface:** console — `GET /api/usage`<br>**Capability:** `usage:read`<br>**Status:** Released in part (see note)

> **Release note.** The endpoint is released; the since/until window and archived spend are unreleased

Token consumption, with a time window

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `since` | query | no | string | inclusive start |
| `until` | query | no | string | exclusive end |
| `refresh` | query | no | string | read every running instance again |

**Responses**

| Status | What it means |
|---|---|
| `200` | the numbers |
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
| `at` | string | no |  |
| `range` | object | no |  |
| `partial` | boolean | no |  |
| `totals` | object | no |  |
| `instances` | array | no |  |
| `series` | array | no |  |

---

## `GET /api/v1/instances/{name}/usage`

**Surface:** public v1 — `GET /api/v1/instances/{name}/usage`<br>**Capability:** `usage:read`<br>**Status:** Released in part (see note)

> **Release note.** The route is released and reads live usage from the instance; a destroyed instance's archived spend is not included

One instance's tokens, cost, steps, tool calls and per-model split

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |

**Responses**

| Status | What it means |
|---|---|
| `200` | the numbers |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

object.

---

## `GET /api/v1/usage`

**Surface:** public v1 — `GET /api/v1/usage`<br>**Capability:** `usage:read`<br>**Status:** Released in part (see note)

> **Release note.** The endpoint is released; the since/until window and archived spend are unreleased

Token consumption: totals, per instance, per model, in a time window

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `since` | query | no | string | inclusive start: ISO date or timestamp, or 'all'; omitted is all time |
| `until` | query | no | string | exclusive end: ISO date or timestamp |

**Responses**

| Status | What it means |
|---|---|
| `200` | the numbers |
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
| `at` | string | no |  |
| `range` | object | no |  |
| `partial` | boolean | no |  |
| `totals` | object | no |  |
| `instances` | array | no |  |
| `series` | array | no |  |
