# HTTP API reference

**Status:** generated from the source; do not edit by hand.

The console serves two HTTP surfaces from one implementation:

- **Public v1** (`/api/v1`) authenticates with a bearer token and is the
  stable contract. Its machine-readable form is [`v1.json`](../openapi/v1.json).
- **Console** (`/api`) authenticates with a session cookie or Basic auth and
  serves the console's own pages and `atum`. Its machine-readable form is
  [`console.json`](../openapi/console.json).

The pages below are generated from `console/lib/openapi.js`, the same module
that produces the served document. A shared route (memory, archive, backups)
is defined once and lists both mounts, so the two surfaces cannot drift apart
in prose.

Each operation states its authority in `x-auth`: `capability` (the named
capability), `public` (answered before the gate, by method and path), or
`console` (the console password or an admin session, then the capability).

Authentication, the error envelopes, pagination and the streaming protocols
that OpenAPI cannot express are described in
[API conventions](conventions.md) and
[protocols](protocols.md).

## Domains

| Domain | Operations | What it covers |
|---|---|---|
| [Authentication and access](authentication.md) | 4 | Sign in, sign out, and ask who the caller is. Tokens and users are under Administration. |
| [Sandbox lifecycle](sandbox-lifecycle.md) | 38 | Create, inspect, restart, duplicate, sleep, wake, upgrade and destroy a sandbox; publish its ports. |
| [Providers and secrets](providers-and-secrets.md) | 9 | The provider catalog and the write-only secret store the broker injects. |
| [SSH and terminal](ssh-and-terminal.md) | 8 | Open a shell in a sandbox, or reach it over SSH. The browser terminal's event stream is documented separately. |
| [Backup and recovery](backup-and-recovery.md) | 4 | Whole-store snapshots: export a gzipped SQLite database and import it back, merge or replace. |
| [History and memory](history-and-memory.md) | 8 | The session archive: what every sandbox said, kept after the sandbox is gone. |
| [RAG](rag.md) | 9 | The document memory store: put, read, search, scan and version documents. |
| [Usage and metrics](usage-and-metrics.md) | 4 | Token, cost and session counts, live and from the archive. |
| [Administration](administration.md) | 20 | API tokens, people and roles, the audit trail, the catalog of seeded versions. |

## Reference

| Artifact | What it is |
|---|---|
| [v1.json](../openapi/v1.json) | the public contract, OpenAPI 3.1 |
| [console.json](../openapi/console.json) | the console's own contract, OpenAPI 3.1 |
| [route coverage](coverage.md) | capability table versus contract |
| [known gaps](known-gaps.md) | documented inconsistencies in the source |
| [protocols](protocols.md) | terminal SSE and MCP transport, in prose |
