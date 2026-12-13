# Feature status

**Status:** a statement about this tree, not a promise about a release.

Every capability claim in these pages resolves to one of five states. If a page
and this table disagree, this table is right and the page is a bug.

| State | Means |
|---|---|
| **Released** | in the latest tagged release (v2.0.0) and supported |
| **Unreleased** | implemented on `main`, unit-tested, **not** in a tagged release |
| **Experimental** | implemented, deliberately not supported; the interface may change |
| **Planned** | agreed and wanted, **not built** ([`ROADMAP.md`](../../ROADMAP.md)) |
| **Not supported** | deliberately out of scope; the docs say so rather than implying it |

> **What "verified" means here.** A passing unit test proves a function behaves
> as written. It does not prove the feature works end-to-end, that it is
> ready to run in production, or that a live cluster behaves the same way. Where a claim
> depended on a live cluster or an external service, this page says so instead
> of calling it verified.

## Released in v2.0.0

| Capability | Evidence |
|---|---|
| Console: create, open, restart, duplicate, destroy, logs, files, shell, pairing | routes in `console/server.js`; unit tests; shipped through 1.x and 2.0.0 |
| Ports and hosts: publish/unpublish, one Ingress per app | `console/lib/instances.js`; unit tests |
| SSH: ten-minute certificates, static key, Connect script | `console/lib/sshca.js`; unit tests; live use not re-verified here |
| Secrets broker with per-secret host allowlist | `broker/broker.js`; unit tests; the allowlist refusal is in the eval suite |
| Providers: presets, key storage, model discovery, test and refresh | `console/lib/providers.js`; unit tests; live endpoint calls need a real key |
| Public `/api/v1`: tokens, prompt, proxy, OpenAPI | `console/lib/v1.js`; unit tests; OpenAPI served by the console |
| MCP over stdio and over HTTP (`2026-07-28`) | `mcp/console-mcp.mjs`, `console/lib/mcp.js`; unit tests |
| Usage: tokens, cost and sessions, read from running instances | `console/lib/usage-range.js`; unit tests; needs metrics-server |
| Audit trail and the Activity tab | `console/lib/core.js`; unit tests |
| Users, roles, tokens, the Access tab, last-admin guard | `console/lib/users.js`, `accounts.js`, `access.js`; unit tests |
| Upgrade an instance with automatic rollback | `console/lib/upgrade.js`; unit tests; **the rollback path is not verified live here** |
| Sleep and wake, persistent instances only | `console/lib/instances.js`; unit tests; live behaviour not re-verified here |
| Health states and reasons | `console/lib/health.js`; unit tests |
| PWA: manifest, icons, service worker, install | `console/public`, `console/dist`; PWA tests; install prompts are browser-specific and not verified here |
| Installer: Kubernetes and Docker (k3d), check and dry-run | `install.sh`; exercised in a dry run; **not** re-run against a live cluster here |
| TLS for the console via `CONSOLE_TLS_SECRET` and `scripts/tls.sh` | `scripts/deploy.sh`, `scripts/tls.sh`; needs cert-manager, not verified live here |
| Network isolation, namespace-scoped RBAC, non-root console, security headers | manifests and `console/lib/headers.js`; manifest and header tests |

## Implemented on `main`, not in a tagged release

These exist in the source, pass unit tests, and are **not** in v2.0.0. Treat them
as "available from `main`", not as a shipped guarantee.

| Capability | What is unverified |
|---|---|
| Memory store: documents, chunks, vectors, tags, versions | live embedding calls and ranking quality; only unit-tested with a stub embedder |
| Memory search: `semantic`, `literal`, `hybrid`, `scoreKind`, `margin`/`weak` | ranking quality on a real corpus |
| Memory: `ifVersion`, scopes, near-duplicate warning, batch reads, scan | conflict and migration behaviour beyond unit tests |
| Memory tab, `rag:*` capabilities, the `sandbox` role, memory MCP tools inside an instance | end-to-end flow from a sandbox to the store |
| Session archive: sync engine, `sessions.db`, FTS5 search, transcripts, export | behaviour against a real instance's event stream |
| History tab and the `/api/history/*` and `/api/v1/history/*` routes | live paging and search over a real archive |
| Usage: the `since`/`until` window and archived spend merged with live instances | windowing and merge against a real archive |
| Backups: gzipped SQLite snapshots, merge/replace import, worker threads | a multi-gigabyte store; import conflict handling beyond tests |
| The shell as a draggable window and its pop-out route | real browser behaviour |
| `GET /api/v1/me`, and the stdio MCP server filtering its list by role | a real MCP client's discovery against the new endpoint |
| The About block in Help | — |

## Experimental

**Nothing.** The project does not use an "experimental" label to soften a
claim. A feature is either in a release, on `main` ahead of one, or not built.

## Planned

From [`ROADMAP.md`](../../ROADMAP.md). None of these is implemented; do not
infer them from a page that describes a neighbouring feature.

| # | Item | Note |
|---|---|---|
| 1 | A classifier that labels what agents do | not built |
| 2 | A judge model instead of a human approval | depends on 1 |
| 3 | Lexical/BM25 search beside the vectors | the literal half is built; FTS5/BM25 is not |
| 4 | A short-lived search cache | not built |
| 5 | Filters that are not tags (`idPrefix`, `since`, `source`) | not built; unknown parameters are currently ignored |
| 6 | Ownership so a sandbox can delete only its own documents | not built |
| 7 | A sandbox token that expires | not built, although expiry is honoured on read |
| 8 | A console source-IP allowlist | **not built**; see below |

## Not supported

| | Why |
|---|---|
| Plain Docker containers without Kubernetes | it would be a second implementation of storage, provisioning and routing |
| Multi-tenant isolation between teams | one namespace, one trust boundary |
| A console with more than one replica | terminals, the login throttle and the audit ring live in the process |
| Cluster-scoped console permissions | namespace RBAC only |
| Reading a secret value back through any API | values are write-only by design |
| Converting a disposable instance to persistent in place | an instance's volumes are fixed when its pod is created |
| Architectures other than linux/amd64 and linux/arm64 | the binary cache resolves musl builds for those two |

## Known limitation: no IP allowlist

`CONSOLE_IP_ALLOWLIST` appeared in earlier documentation and in
[`SECURITY.md`](../../SECURITY.md). **It does not exist.** The console does not
filter callers by source address. Restricting access is the operator's job:
a private network, a tailnet, or an ingress middleware. It is item 8 in the
roadmap, not a control you can turn on today.

## How this page stays true

- Released vs unreleased is read from `CHANGELOG.md` (a section under
  `## Unreleased` is unreleased).
- Planned is read from `ROADMAP.md`.
- `make docs-check` fails if a page uses `CONSOLE_IP_ALLOWLIST` as if it
  existed, or if a generated reference is stale.

When a release is tagged, the unreleased rows move up — that is the only edit
this page needs.
