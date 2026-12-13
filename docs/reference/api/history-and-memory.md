# History and memory

**Status:** generated from the source; do not edit by hand.

The session archive: what every sandbox said, kept after the sandbox is gone.

This page is generated from the contract in
`console/lib/openapi.js`. The machine-readable form is
[`v1.json`](../openapi/v1.json) for the public API and
[`console.json`](../openapi/console.json) for the console's own.

Operations marked **Unreleased** are implemented on `main` and not in the
tagged release; see [feature status](../feature-status.md).

## `GET /api/v1/history/instances`

**Surface:** public v1 — `GET /api/v1/history/instances`<br>console — `GET /api/history/instances`<br>**Capability:** `history:read`<br>**Status:** Unreleased

Every instance the archive remembers, with what it holds

Destroyed instances are first-class: the archive exists to answer what a gone sandbox did. Ordered live first, then by last activity.

**Responses**

| Status | What it means |
|---|---|
| `200` | the instances |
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
| `instances` | array | no |  |
| `count` | integer | no |  |

---

## `GET /api/v1/history/instances/{name}/sessions`

**Surface:** public v1 — `GET /api/v1/history/instances/{name}/sessions`<br>console — `GET /api/history/instances/{name}/sessions`<br>**Capability:** `history:read`<br>**Status:** Unreleased

One instance's sessions, live ones first

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |
| `limit` | query | no | integer | sessions in this page |
| `offset` | query | no | integer | sessions to skip |

**Responses**

| Status | What it means |
|---|---|
| `200` | the sessions |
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
| `instance` | string | no |  |
| `sessions` | array | no |  |
| `count` | integer | no |  |

---

## `GET /api/v1/history/instances/{name}/sessions/{id}`

**Surface:** public v1 — `GET /api/v1/history/instances/{name}/sessions/{id}`<br>console — `GET /api/history/instances/{name}/sessions/{id}`<br>**Capability:** `history:read`<br>**Status:** Unreleased

One archived session's metadata

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |
| `id` | path | yes | string | the session id |

**Responses**

| Status | What it means |
|---|---|
| `200` | the session and whether its source is gone |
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
| `instance` | string | no |  |
| `session` | `Session` | no |  |

---

## `GET /api/v1/history/instances/{name}/sessions/{id}/export`

**Surface:** public v1 — `GET /api/v1/history/instances/{name}/sessions/{id}/export`<br>console — `GET /api/history/instances/{name}/sessions/{id}/export`<br>**Capability:** `history:read`<br>**Status:** Unreleased

A transcript as a downloadable file

Markdown by default, for a person or a fresh agent; `format=json` for a tool, with `raw=1` adding the exact payload. Refused only when the session is not in the archive.

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |
| `id` | path | yes | string | the session id |
| `format` | query | no | string | the file format |
| `raw` | query | no | string | include the exact payload (JSON only) |

**Responses**

| Status | What it means |
|---|---|
| `200` | the file |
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

## `GET /api/v1/history/instances/{name}/sessions/{id}/messages`

**Surface:** public v1 — `GET /api/v1/history/instances/{name}/sessions/{id}/messages`<br>console — `GET /api/history/instances/{name}/sessions/{id}/messages`<br>**Capability:** `history:read`<br>**Status:** Unreleased

A session's transcript from the archive, oldest first

Kept even after the instance that produced it was destroyed. `raw=1` includes the exact payload the instance sent.

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |
| `id` | path | yes | string | the session id |
| `limit` | query | no | integer | messages in this page |
| `cursor` | query | no | integer | start index; use nextCursor from the previous page |
| `raw` | query | no | string | include the exact payload |

**Responses**

| Status | What it means |
|---|---|
| `200` | a page of messages |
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
| `instance` | string | no |  |
| `session` | string | no |  |
| `data` | array | no |  |
| `total` | integer | no |  |
| `nextCursor` | integer \\| null | no |  |

---

## `GET /api/v1/history/search`

**Surface:** public v1 — `GET /api/v1/history/search`<br>console — `GET /api/history/search`<br>**Capability:** `history:read`<br>**Status:** Unreleased

Full-text search across every archived transcript

FTS5 over the archived messages, quoted and prefix-matched. Returns a snippet with the matched words between `[` and `]`, the instance and session, and whether the instance is gone.

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `q` | query | yes | string | what to look for |
| `instance` | query | no | string | only this instance |
| `since` | query | no | string | inclusive start (midnight UTC for a bare date) |
| `until` | query | no | string | exclusive end (midnight UTC for a bare date) |
| `limit` | query | no | integer | results in this page |
| `offset` | query | no | integer | results to skip |

**Responses**

| Status | What it means |
|---|---|
| `200` | matches with the window that was applied |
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
| `query` | string | no |  |
| `total` | integer | no |  |
| `results` | array | no |  |
| `range` | object | no |  |

---

## `GET /api/v1/history/status`

**Surface:** public v1 — `GET /api/v1/history/status`<br>console — `GET /api/history/status`<br>**Capability:** `history:read`<br>**Status:** Unreleased

How much the session archive holds and how fresh it is

**Responses**

| Status | What it means |
|---|---|
| `200` | counts, size and the sync engine's view |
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

## `POST /api/v1/history/sync`

**Surface:** public v1 — `POST /api/v1/history/sync`<br>console — `POST /api/history/sync`<br>**Capability:** `history:write`<br>**Status:** Unreleased

Copy sessions from every running instance now

Talks to every running instance once. An empty body syncs all of them; `{name}` syncs one. The engine also keeps itself current on its own - this is the operator's nudge.

**Request body**

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | no |  |

**Responses**

| Status | What it means |
|---|---|
| `200` | what synced |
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
