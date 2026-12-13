# Memory and embeddings

**Status:** implemented on `main`, **not in a tagged release**. The design is
described here because the code is in this tree; the ranking quality has not
been measured on a real corpus as part of writing this page.

Memory is a small document store the console keeps for agents: a place to put a
fact, a runbook or a release note so a later prompt can find it by meaning, by
an exact token, or by both. It is written deliberately, through the API or the
MCP tools. Nothing is indexed automatically.

![Memory ingestion and retrieval: the sandbox's local MCP server calls the console with the sandbox token; a put chunks the text, embeds changed chunks in batches of twenty and writes SQLite; a search embeds the query once, runs exact, literal and vector retrieval and fuses them by reciprocal rank.](../assets/diagrams/runtime-memory.svg)

*Figure 1 — Ingestion and retrieval. The feature is implemented on `main` and
not in a tagged release; the diagram is derived from the routes and the SQLite
schema in this tree.*

## One file, four tables

The store is one SQLite database, `rag.db`, on the console's `<console>-memory`
PVC. It is not in any instance, so it outlives the sandbox that wrote to it.

| Table | Holds |
|---|---|
| `documents` | id, title, text, tags, source, scope, timestamps, current version |
| `chunks` | the embedded pieces: text, offsets, and a float32 vector |
| `document_versions` | archived copies of replaced documents |
| `meta` | the embedding provider, model and dimensions the store was written with |

`meta` is why a backup refuses to import into a console using a different
embedding model: vectors from another model are not comparable, and a silent
ranking failure is worse than a 409.

## Chunking

A document is split on paragraph and sentence boundaries into pieces of about
1,200 characters with a 150-character overlap, so a sentence at a boundary is
still findable from both sides. A document is capped at 256 KiB.

Only chunks whose text changed are re-embedded. Re-putting identical text makes
no embedding request at all, which is what keeps a re-save loop from costing
money.

## Embeddings

Embeddings go through a provider the operator configures — `RAG_PROVIDER`,
`RAG_MODEL`, `RAG_DIMENSIONS` — in batches of 20, because the default endpoint
refuses 21 inputs. The default is an external embedding model; there is no
local model in the image.

A document with a chunk that has no vector is reported by `rag_status` rather
than silently ranked last: "cannot be found" and "ranked low" are different
failures.

## Three ways to search

| Mode | What it does | `scoreKind` |
|---|---|---|
| `semantic` | cosine similarity between the query vector and each chunk | `cosine` |
| `literal` | substring scan (`instr`) with character offsets and snippets | `literal` |
| `hybrid` (default) | fuses exact id/title, literal and semantic results by reciprocal rank | `rrf` or `exact` |

The modes exist because one number was doing two jobs. A vector search returned
a document whose id was `eval-sbx-7026` at the same score as an unrelated
document with identical body text, because the id was not in the index at all.
The literal path fixes "find the thing called X"; the hybrid fusion makes an
exact id outrank a semantic near-miss without pretending the scores are
comparable.

Scores are **not** probabilities and are not comparable across modes. Every
result carries `scoreKind`, and the response carries `margin` and `weak` — the
gap to the second result relative to the top — instead of a fabricated
calibrated threshold.

## Versions, scopes and duplicates

- **Versions.** A first write is version 1. Every change increments the current
  version and archives the replaced copy under the number it held. The newest
  50 versions are kept, so a re-save loop cannot grow the volume without end.
- **`ifVersion`.** `0` creates only when the id is absent; `N` replaces only
  version `N`. A stale write is `409 version_conflict`.
- **Scopes.** A scope is a namespace label such as `team-a`. It is a **filter,
  not an authorization boundary**: a token that may read memory may read every
  scope. Writes default to `shared`, and an existing document cannot be moved
  between scopes.
- **Duplicates.** A put may return `similarTo` for documents at or above a
  similarity threshold. It is a warning. Nothing is merged.

## What it is not

- **Not a vector database.** It is one SQLite file with BLOBs, sized for a
  handful of documents that belong to one team. The literal scan is a full
  scan; that is fine at this size and was chosen over FTS5 on purpose.
- **Not an authorization boundary.** Scopes group documents; they do not hide
  them from a role.
- **Not automatic.** No prompt is indexed, no transcript is summarised into it,
  and no document is created for you.

## Related

- [Store and search memory](../guides/memory-and-search.md) — the commands.
- [Back up and restore](../guides/back-up-and-restore.md) — moving the file.
- [Feature status](../reference/feature-status.md) — what is verified.
