# RAG

**Status:** generated from the source; do not edit by hand.

The document memory store: put, read, search, scan and version documents.

This page is generated from the contract in
`console/lib/openapi.js`. The machine-readable form is
[`v1.json`](../openapi/v1.json) for the public API and
[`console.json`](../openapi/console.json) for the console's own.

Operations marked **Unreleased** are implemented on `main` and not in the
tagged release; see [feature status](../feature-status.md).

## `GET /api/v1/rag/documents`

**Surface:** public v1 — `GET /api/v1/rag/documents`<br>console — `GET /api/rag/documents`<br>**Capability:** `rag:read`<br>**Status:** Unreleased

List documents in memory, newest first

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `tag` | query | no | string | only documents carrying this tag |
| `scope` | query | no | string | only this namespace, or * for all; omit for all |
| `limit` | query | no | integer | documents in this page |
| `offset` | query | no | integer | documents to skip |

**Responses**

| Status | What it means |
|---|---|
| `200` | a page of document summaries |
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
| `documents` | array | no |  |
| `count` | integer | no |  |
| `scope` | string | no |  |

---

## `DELETE /api/v1/rag/documents/{id}`

**Surface:** public v1 — `DELETE /api/v1/rag/documents/{id}`<br>console — `DELETE /api/rag/documents/{id}`<br>**Capability:** `rag:delete`<br>**Status:** Unreleased

Delete a document and its versions

Permanent. Requires the operator role or above: an agent may write, not erase.

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `id` | path | yes | string | the document id |

**Responses**

| Status | What it means |
|---|---|
| `200` | deleted |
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
| `id` | string | no |  |
| `deleted` | boolean | no |  |

---

## `GET /api/v1/rag/documents/{id}`

**Surface:** public v1 — `GET /api/v1/rag/documents/{id}`<br>console — `GET /api/rag/documents/{id}`<br>**Capability:** `rag:read`<br>**Status:** Unreleased

Read a document with its text, scope and version list

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `id` | path | yes | string | the document id |
| `scope` | query | no | string | require this namespace |

**Responses**

| Status | What it means |
|---|---|
| `200` | the document |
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
| `id` | string | no |  |
| `title` | string | no |  |
| `tags` | array | no |  |
| `source` | string | no |  |
| `scope` | string | no |  |
| `version` | integer | no |  |
| `text` | string | no |  |
| `dimensions` | integer | no |  |
| `created` | string | no |  |
| `updated` | string | no |  |
| `versions` | array | no |  |

---

## `PUT /api/v1/rag/documents/{id}`

**Surface:** public v1 — `PUT /api/v1/rag/documents/{id}`<br>console — `PUT /api/rag/documents/{id}`<br>**Capability:** `rag:write`<br>**Status:** Unreleased

Store or replace a document

Chunks and embeds the text. Only the chunks whose text changed are re-embedded, and the previous version is archived under the number it held. `ifVersion` is optimistic concurrency: 0 creates only when absent, N replaces only version N. A scope is the document's namespace; an existing document keeps it. The result may include `similarTo`, a warning about near-identical documents in the same scope - they are never merged.

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `id` | path | yes | string | the document id |

**Request body**

| Field | Type | Required | Notes |
|---|---|---|---|
| `text` | string | yes | 256 KiB maximum |
| `title` | string | no |  |
| `tags` | array | no |  |
| `source` | string | no |  |
| `scope` | string | no | namespace; defaults to shared for a new document |
| `ifVersion` | integer | no |  |

```json
{
  "text": "Deploy with make deploy; it rolls the pod and waits.",
  "title": "Deploying",
  "tags": [
    "docs",
    "ops"
  ],
  "source": "handbook",
  "scope": "team-a",
  "ifVersion": 1
}
```

**Responses**

| Status | What it means |
|---|---|
| `200` | the version that now exists |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `413` | the text is larger than 256 KiB |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

| Field | Type | Required | Notes |
|---|---|---|---|
| `id` | string | no |  |
| `scope` | string | no |  |
| `version` | integer | no |  |
| `archived` | integer | no |  |
| `chunks` | integer | no |  |
| `embedded` | integer | no |  |
| `unchanged` | boolean | no |  |
| `similarTo` | array | no |  |

---

## `GET /api/v1/rag/documents/{id}/versions/{version}`

**Surface:** public v1 — `GET /api/v1/rag/documents/{id}/versions/{version}`<br>console — `GET /api/rag/documents/{id}/versions/{version}`<br>**Capability:** `rag:read`<br>**Status:** Unreleased

Read an archived version, or the current one

An archived copy is any number below the current version. Requesting the current number returns the live text with `current: true`.

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `id` | path | yes | string | the document id |
| `version` | path | yes | integer | the version number |
| `scope` | query | no | string | require this namespace |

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
| `id` | string | no |  |
| `scope` | string | no |  |
| `version` | integer | no |  |
| `text` | string | no |  |
| `current` | boolean | no |  |
| `written` | string | no |  |

---

## `POST /api/v1/rag/documents/batch`

**Surface:** public v1 — `POST /api/v1/rag/documents/batch`<br>console — `POST /api/rag/documents/batch`<br>**Capability:** `rag:read`<br>**Status:** Unreleased

Read up to 50 documents in one call

Returns the documents in the order the ids were given, plus `missing` for ids that do not exist.

**Request body**

| Field | Type | Required | Notes |
|---|---|---|---|
| `ids` | array | yes |  |

```json
{
  "ids": [
    "deploy-notes",
    "on-call"
  ]
}
```

**Responses**

| Status | What it means |
|---|---|
| `200` | the documents that exist, and the ids that do not |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `413` | more than 50 ids were requested |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

| Field | Type | Required | Notes |
|---|---|---|---|
| `documents` | array | no |  |
| `missing` | array | no |  |
| `count` | integer | no |  |

---

## `POST /api/v1/rag/scan`

**Surface:** public v1 — `POST /api/v1/rag/scan`<br>console — `POST /api/rag/scan`<br>**Capability:** `rag:read`<br>**Status:** Unreleased

Find every literal occurrence of a term

A substring scan, not a vector search: exact identifiers, versions and paths are found with offsets and snippets. No embedding request is made.

**Request body**

| Field | Type | Required | Notes |
|---|---|---|---|
| `term` | string | yes |  |
| `tags` | array | no |  |
| `anyTag` | boolean | no |  |
| `scope` | string | no |  |
| `caseSensitive` | boolean | no |  |
| `context` | integer | no |  |
| `limit` | integer | no |  |

```json
{
  "term": "OPENCODE_VERSION",
  "tags": [
    "ops"
  ],
  "limit": 10
}
```

**Responses**

| Status | What it means |
|---|---|
| `200` | matches with offsets and snippets |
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
| `term` | string | no |  |
| `scope` | string | no |  |
| `scoreKind` | string | no |  |
| `results` | array | no |  |
| `matches` | integer | no |  |
| `truncated` | boolean | no |  |

---

## `POST /api/v1/rag/search`

**Surface:** public v1 — `POST /api/v1/rag/search`<br>console — `POST /api/rag/search`<br>**Capability:** `rag:read`<br>**Status:** Unreleased

Search memory by meaning, literal text, or both

`semantic` ranks by cosine similarity; `literal` scans for the exact substring; `hybrid` fuses exact id/title, literal and semantic results with reciprocal-rank fusion. Scores are not probabilities and are not comparable across modes: every result carries `scoreKind`, and the response carries `margin` and `weak` instead of an invented calibration. The whole document is not returned; GET it for that.

**Request body**

| Field | Type | Required | Notes |
|---|---|---|---|
| `query` | string | yes |  |
| `mode` | string | no |  |
| `limit` | integer | no |  |
| `tags` | array | no |  |
| `anyTag` | boolean | no | false requires every tag; the default matches any |
| `minScore` | number | no |  |
| `minMargin` | number | no |  |
| `scope` | string | no |  |
| `caseSensitive` | boolean | no |  |

```json
{
  "query": "how do I deploy",
  "mode": "hybrid",
  "limit": 5
}
```

**Responses**

| Status | What it means |
|---|---|
| `200` | results, plus the margin between the top two |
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
| `mode` | string | no |  |
| `scope` | string | no |  |
| `scoreKind` | string | no |  |
| `results` | array | no |  |
| `matches` | integer | no |  |
| `truncated` | boolean | no |  |
| `margin` | number \\| null | no |  |
| `weak` | boolean | no |  |
| `weakReason` | string | no |  |

---

## `GET /api/v1/rag/status`

**Surface:** public v1 — `GET /api/v1/rag/status`<br>console — `GET /api/rag/status`<br>**Capability:** `rag:read`<br>**Status:** Unreleased

What is in memory, and whether embeddings work

**Responses**

| Status | What it means |
|---|---|
| `200` | counts, model, dimensions and embedding status |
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
