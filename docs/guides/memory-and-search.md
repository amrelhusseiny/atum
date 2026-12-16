# Store and search memory

**Status:** Implemented on `main`, **not in a tagged release**. See [feature status](../reference/feature-status.md).

## Memory: a document store with embeddings

The console keeps a small **memory** — documents you put there deliberately, with
tags, embedded so they can be found by meaning rather than by keyword. It is
written **on demand**, through the API or the MCP tools; nothing is indexed
automatically.

`/api/v1` accepts **bearer tokens only** — a console session or Basic
credentials are refused there. Mint a token on the **Tokens** tab (or
`POST /api/tokens`), store it in an environment variable, and send it as
`Authorization: Bearer`:

```bash
# store or replace a document
curl -sS -X PUT \
  -H "authorization: Bearer $ATUM_TOKEN" \
  -H 'content-type: application/json' \
  https://console.example.com/api/v1/rag/documents/deploy-notes \
  -d '{"text":"Deploy with make deploy; it rolls the pod and waits.",
       "title":"Deploying","tags":["docs","ops"],"source":"handbook",
       "scope":"team-a"}'

# search by meaning, and by the literal token when that is what you mean
curl -sS -X POST \
  -H "authorization: Bearer $ATUM_TOKEN" \
  -H 'content-type: application/json' \
  https://console.example.com/api/v1/rag/search \
  -d '{"query":"how do I release a version?","mode":"hybrid","limit":3}'
```

A `401` with `"a bearer token is required"` here almost always means a session
cookie or `-u` was sent instead of a bearer token. The console's `/api/*` routes
accept session and Basic credentials; `/api/v1/*` does not. See
[use the HTTP API](use-the-api.md) for token roles and expiry.

MCP exposes the same store as `rag_put`, `rag_get`, `rag_get_many`, `rag_list`,
`rag_search`, `rag_scan`, `rag_delete` and `rag_status`, so an agent can write to
memory, find an exact identifier and search by meaning.

| | |
|---|---|
| Store | one SQLite file (`rag.db`) at `/var/lib/atum-console/rag.db` on the `<console>-memory` PVC, not in an instance |
| Shape | flat, with **tags** and a **scope** namespace — no collections |
| Search | `hybrid` (default: exact id/title, literal and semantic fused), `semantic` (cosine), or `literal` (an exact substring, with offsets) |
| Scores | **not probabilities and not comparable across modes**: every result carries `scoreKind`, and the response carries `margin`/`weak` instead of inventing a calibrated threshold |
| Vectors | 4096 dimensions, float32 BLOBs (16 KiB each) |
| Embeddings | through a configured provider (`RAG_PROVIDER`, default `arliai`, model `Qwen3-VL-Embedding-8B`) |
| Cost control | a put re-embeds only the chunks whose text changed; an identical re-put makes no request at all |
| Versions | a first write is version 1; every change increments the current version and archives the replaced copy under the number it held; the newest 50 are kept, so a re-save loop cannot grow the volume without end |
| Concurrency | `ifVersion` makes a put conditional: `0` creates only when absent, `N` replaces only version `N`; a stale write is `409 version_conflict` |
| Duplicates | a put may return `similarTo`, a warning about near-identical documents in the same scope — they are **never merged** |
| Reads | `GET /documents/:id`, `POST /documents/batch` (up to 50 full documents in one call), `POST /search` and `POST /scan` |
| Size | 256 KiB per document, 20 inputs per embedding request |

A **scope** is a namespace label such as `team-a`. Writes default to `shared`,
an existing document keeps its scope, and a put cannot move one between scopes.
Reads default to every scope; pass `scope` to narrow, or `scope:"*"` explicitly
for all. It is a filter, not an authorization boundary: a token that may read
memory may read every scope.

**Who may do what:** an `agent` token may read and write memory but **not
delete**; a `viewer` may search and read only; `operator` and `admin` may do all
three. Delete is separate from write on purpose — an agent that is prompt-injected
can overwrite a document, but it cannot erase one.

The **Memory** tab reports documents, chunks, size, the last write and whether the
embedding provider is reachable. Writing one document is the API's and the MCP
tools' job; the Backup block below is the one whole-store operation on the page.
