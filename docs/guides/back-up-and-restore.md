# Back up and restore a store

**Status:** Implemented on `main`, **not in a tagged release**. See [feature status](../reference/feature-status.md).

## Back up the memory store

The store is one file: `/var/lib/opencode-console/rag.db` on the
`<console>-memory` PVC. The Memory tab's **Backup** block (admin only) exports a
consistent snapshot — `VACUUM INTO`, not a copy of a live WAL file — as
`rag-<stamp>.db.gz`, and imports one back. `merge` adds ids the store does not
have; `replace` lets the file win for the ids it contains; neither deletes a
document the file never mentioned. The snapshot carries the vectors, so the
target must use the same `RAG_PROVIDER`, `RAG_MODEL` and dimensions
(`RAG_DIMENSIONS`, default 4096); a mismatch is refused, because vectors from
another model are not comparable. `GET /api/v1/rag/export` and
`POST /api/v1/rag/import?mode=merge|replace` are the same operation for a script
(bearer token); the button uses `/api/rag/export` and `/api/rag/import`, which
accept the console session or Basic auth. The snapshot and the import's check
and merge run in a worker thread, so a large store does not stop the console
answering; the pod's `/tmp` needs room for one copy of the store (the snapshot
for an export, the decompressed database for an import).

To move by hand, stop the console before copying `rag.db` (with WAL active,
copying only that file can miss the last writes), or use the export. The PVC is
`ReadWriteOnce`; copy the file across clusters, not the volume.


## Back up the session archive

`sessions.db` is on the same `<console>-memory` PVC, separate from `rag.db`.
The same Backup block exports a `sessions-<stamp>.db.gz` snapshot and imports
one back; `GET /api/v1/history/export` and
`POST /api/v1/history/import?mode=merge|replace` are the scripted form. The
import checks the schema version (an older backup is migrated, a newer one is
refused), preserves `sourceDeleted`, lets the existing FTS triggers index the
messages, and does not copy `sync_state` (that describes this console's engine).
`merge` keeps local rows and adds missing ids; `replace` lets the file win for
the ids it contains. A per-session `.md`/`.json` export is still the right tool
for one transcript; the snapshot is the whole archive. Like memory, the
snapshot and merge run off the event loop, and one store copy of free space in
the pod's `/tmp` is enough for an import.

## Move a console to another cluster

Both stores are files on the `<console>-memory` PVC:
`/var/lib/opencode-console/rag.db` and `sessions.db`. Move them with the
**Backup** block — **Export** on the old console, **Import** on the new one —
or stop the console and copy the files (`VACUUM INTO` if it must stay up).
Copying into the new PVC before its first start also works.

The session archive does not depend on the instances. Memory vectors need the
same embedding provider, model and dimensions on both sides. Providers, keys
and instances are not in those files; recreate them, or move them with the
cluster's own configuration.
