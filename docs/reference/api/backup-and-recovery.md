# Backup and recovery

**Status:** generated from the source; do not edit by hand.

Whole-store snapshots: export a gzipped SQLite database and import it back, merge or replace.

This page is generated from the contract in
`console/lib/openapi.js`. The machine-readable form is
[`v1.json`](../openapi/v1.json) for the public API and
[`console.json`](../openapi/console.json) for the console's own.

Operations marked **Unreleased** are implemented on `main` and not in the
tagged release; see [feature status](../feature-status.md).

## `GET /api/v1/history/export`

**Surface:** public v1 — `GET /api/v1/history/export`<br>console — `GET /api/history/export`<br>**Capability:** `backup:read`<br>**Status:** Unreleased

Download the whole session archive

A gzipped SQLite snapshot (VACUUM INTO) of instances, sessions and messages, schema version included. Admin only.

**Responses**

| Status | What it means |
|---|---|
| `200` | a .db.gz attachment |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

---

## `POST /api/v1/history/import`

**Surface:** public v1 — `POST /api/v1/history/import`<br>console — `POST /api/history/import`<br>**Capability:** `backup:write`<br>**Status:** Unreleased

Merge or replace the session archive

Admin only. The schema version is checked (an older backup is migrated, a newer one is refused). `merge` keeps local rows and adds missing ids; `replace` lets the backup win for the ids it contains. `sync_state` is not copied.

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `mode` | query | no | string | how to combine |

**Request body**

`application/gzip` (binary upload), `application/vnd.sqlite3` (binary upload)


**Responses**

| Status | What it means |
|---|---|
| `200` | what was imported |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `413` | the upload is larger than the import limit |
| `500` | the console failed |
| `502` | the instance or provider failed |
| `507` | the console ran out of temporary space for the upload |

**Success fields**

object.

---

## `GET /api/v1/rag/export`

**Surface:** public v1 — `GET /api/v1/rag/export`<br>console — `GET /api/rag/export`<br>**Capability:** `backup:read`<br>**Status:** Unreleased

Download a consistent snapshot of memory

A gzipped SQLite database made with VACUUM INTO while the store is open. Its meta table records the embedding provider, model and dimensions, so an import can refuse vectors it cannot compare. Admin only.

**Responses**

| Status | What it means |
|---|---|
| `200` | a .db.gz attachment |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

---

## `POST /api/v1/rag/import`

**Surface:** public v1 — `POST /api/v1/rag/import`<br>console — `POST /api/rag/import`<br>**Capability:** `backup:write`<br>**Status:** Unreleased

Merge or replace memory from a snapshot

Admin only. SQLite integrity, the schema version and the tables are checked. Vectors are refused when the backup's provider, model or dimensions differ from this console's, unless `allowModelMismatch=1` (the text is valid, the vectors are not comparable). `merge` adds missing ids; `replace` lets the backup win for the ids it contains; neither deletes a document the backup never mentioned.

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `mode` | query | no | string | how to combine |
| `allowModelMismatch` | query | no | string | accept vectors from another model, for their text only |

**Request body**

`application/gzip` (binary upload), `application/vnd.sqlite3` (binary upload)


**Responses**

| Status | What it means |
|---|---|
| `200` | what was imported |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `413` | the upload is larger than the import limit |
| `500` | the console failed |
| `502` | the instance or provider failed |
| `507` | the console ran out of temporary space for the upload |

**Success fields**

object.
