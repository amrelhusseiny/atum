# Back up and restore

**Status:** the store snapshots and the **Backup** block are implemented on
`main` and **not in a tagged release**. The deployment-level objects and the
`kubectl` backup commands apply to v2.0.0. See
[feature status](../reference/feature-status.md).

![Backup and restore: an export runs VACUUM INTO in a worker and streams the snapshot gzipped to the admin; an import streams to temporary space with a size bound, checks gzip, integrity, schema version and tables, then merges or replaces in a worker, refusing a model or dimension mismatch.](../assets/diagrams/runtime-backup.svg)

*Figure 1 — Export and import of `rag.db` and `sessions.db`. Both files live on
the console memory PVC; no Kubernetes Job is involved. The store snapshots are
implemented on `main` and not in a tagged release.*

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

## What a whole deployment backup contains

The two store snapshots are not a deployment backup. A deployment that can be
rebuilt from the same tag, plus these namespace objects, is:

| Object | Holds | If lost |
|---|---|---|
| `<console>-auth` Secret | the break-glass username and password | `console-password.sh` can set a new one; break-glass sessions end, while stored users' sessions are signed separately and survive |
| `opencode-users` Secret | every user, role, password hash and disabled flag | recreate people; the break-glass account still works |
| `opencode-api-tokens` Secret | token hashes, roles, allowlists, expiry, last use | every token stops working; mint new ones |
| `opencode-secrets` Secret | provider keys and named secret values | providers answer `404 has no usable secret`; re-enter every key |
| `opencode-secrets-policy` ConfigMap | which hosts each secret may be sent to | the policy is lost; rewrite the allowlists |
| `opencode-secrets-available` ConfigMap | the secret **names** an instance may see | regenerated from the store on the next write |
| `opencode-audit` Secret | the recent audit trail | history before the backup is gone |
| `opencode-ssh-ca` Secret | the CA that signs short-lived SSH certificates | a new CA; existing `known_hosts` entries and certificates stop matching |
| `opencode-ssh-config` ConfigMap | the generated `ssh-config` aliases | regenerated on the next instance create or destroy |
| the Secret named by `CONSOLE_TLS_SECRET` | the console's TLS certificate, when one is configured | reissue or reinstall it |
| `rag.db`, `sessions.db` on `<console>-memory` PVC | memory and the session archive | use the export/import above |
| `opencode-<name>-{auth,ssh,token}` Secrets, `-config` ConfigMap | one instance's password, SSH key pair, publish token and model config | recreate the instance |
| `opencode-<name>-data`, `opencode-<name>-workspace` PVCs | a persistent instance's sessions and files | the work is gone |

Generated Deployments, Services, Ingresses and node ports are not worth backing
up: they are produced by a create call, and recreating an instance regenerates
them with fresh node ports. A backup file of `opencode-secrets`,
`opencode-api-tokens` or `<console>-auth` is itself a credential; encrypt it and
store it like the cluster's Secret store.

Take the control-plane objects with kubectl:

```bash
# CONSOLE_NAME comes from config.env; the default is "console".
CONSOLE_NAME="${CONSOLE_NAME:-console}"
mkdir -p backup
kubectl -n opencode-sandbox get secret \
  "${CONSOLE_NAME}-auth" opencode-users opencode-api-tokens opencode-secrets \
  opencode-audit opencode-ssh-ca \
  -o yaml > backup/secrets.yaml
kubectl -n opencode-sandbox get configmap \
  opencode-secrets-policy opencode-secrets-available opencode-ssh-config \
  -o yaml > backup/configmaps.yaml
chmod 600 backup/*.yaml
```

Add the Secret named by `CONSOLE_TLS_SECRET` to the `get secret` list when the
console is served over HTTPS. Export both stores from the **Memory** tab, or
with the API, and keep `config.env` with the backup — it records the domain,
namespace, images and port range the deployment used.

For a **persistent instance's** volumes, use the storage layer's snapshot
mechanism (a `VolumeSnapshot` on a CSI driver, or the provider's volume backup).
There is no built-in instance backup command. A `tar` from the running
container is convenient for a workspace quiesced by the agent, but it is not a
transaction; a snapshot is. The console's session archive is a copy of the
transcripts, not of `/workspace`.

## Restore into a new cluster

There is no single restore command; restore in this order so each step can be
checked before the next depends on it:

1. **Install the same release.** Check out the tag, install into the same
   namespace and with the same `CONSOLE_NAME`/`BASE_DOMAIN` if the URLs must be
   unchanged. The new install has its own `<console>-auth`; either keep its
   password or restore the old Secret.
2. **Restore the control plane.** Apply the Secret and ConfigMap files. They
   carry `metadata.namespace`; if the namespace differs, rewrite it rather than
   relying on `-n`. Roll the console so it reloads users, tokens, providers and
   the audit trail.
3. **Import the stores.** Use the **Backup** block on the new console, or the
   import routes. Memory needs the same `RAG_PROVIDER`, `RAG_MODEL` and
   dimensions as the snapshot; history refuses a newer schema.
4. **Recreate instances by name.** A persistent instance needs the same name so
   its PVCs have the names your snapshot expects; create it with `--persistent`
   and the same model, then restore the workspace/data snapshot into the running
   pod. A disposable instance has no volume to restore.
5. **Verify** a login, `oc list`, one prompt, one memory search, one history
   search and one published port before handing it back.

After a restore, decide which restored credentials should still be valid. Old
API tokens and sessions become live again with the store; if the backup may have
been exposed, rotate `<console>-auth`, mint new tokens, and rotate provider keys.

### What cannot be restored this way

- The running pods, their in-memory state and their node ports (they are
  re-created).
- A disposable instance's workspace: it lived in the pod that was lost.
- The exact Ingress/Service objects and their assigned node ports; names and
  hosts are rebuilt, port numbers can differ.
- Anything written after the snapshot.
- A console rollback to an older schema: restoring a store into an older build
  is not supported. Restore the matching snapshot instead.
