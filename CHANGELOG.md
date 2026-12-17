# Changelog

Notable changes, newest first. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[semantic versioning](https://semver.org/).

## Unreleased

### Added
- **Atum is the product name.** The console, installer, API documents, MCP
  server identity and release artifacts now carry the Atum branding: the
  approved raster reference archive in `docs/assets/brand/source/` and its
  generated light, dark, favicon, PWA, avatar and social derivatives from
  `scripts/docs/brand-assets.mjs`. OpenCode remains the integrated agent
  harness; identifiers are migrated in a follow-up change.
- **Product identifiers migrate to Atum.** Fresh installations use the
  `atum` namespace, `atum-` Kubernetes resource names, `atum.dev`
  annotations, `ATUM_*` environment variables, the `atum` and
  `atum-sandbox` CLIs, `atum_`-prefixed API tokens and the `atum_session`
  cookie. Identifiers belonging to the integrated OpenCode harness
  (executable, container, `opencode.json`, provider/model ids,
  `OPENCODE_VERSION`) are unchanged. This is a greenfield rename: existing
  OpenCode Sandbox deployments are not migrated by it.
- **Memory can now find what you actually typed.** `POST /api/v1/rag/search`
  takes `mode: semantic | literal | hybrid`, and defaults to `hybrid`. `literal`
  is a substring scan with no embedding request; `hybrid` fuses exact id/title
  (weighted), literal and semantic results by reciprocal rank, so
  `RAG_SCHEMA_VERSION` or a version string is no longer smoothed away by a
  vector. `POST /api/v1/rag/scan` returns every literal occurrence with character
  offsets and snippets.
- **Scores say what they are.** They are not probabilities and not comparable
  across modes: each result carries `scoreKind` (`cosine`, `literal`, `rrf` or
  `exact`), and the response carries `margin`/`weak` — the gap to the second
  result, relative to the top score — instead of a fabricated calibration.
- **Batch reads.** `POST /api/v1/rag/documents/batch` (and `rag_get_many`) reads
  up to 50 full documents in one request, in the order asked for, with `missing`
  for ids that do not exist.
- **Optimistic concurrency.** A put accepts `ifVersion`: `0` creates only when
  the id is absent, `N` replaces only version `N`. The read outside the
  transaction is re-checked under `BEGIN IMMEDIATE` after embedding, and a
  changed row restarts the plan; a stale write is `409 version_conflict`.
- **Version semantics are explicit.** A first write is version 1; every change
  increments the current version and archives the replaced copy under the number
  it held. `GET /versions/:n` reads any version, including the current one
  (`current: true`). `stats()` separates archived snapshots from versioned
  documents.
- **Near-duplicate detection, not merging.** A put may return `similarTo`:
  documents in the same scope at or above `RAG_DUPLICATE_SCORE` (0.95). It is a
  warning; nothing is folded together.
- **Scopes (namespaces).** Documents carry a `scope` (`shared` by default);
  list, search and scan accept `scope` to narrow (omitted means all). An existing
  document keeps its scope, and a put cannot move it (`409 scope_conflict`).
  Scope is a filter, not an authorization boundary. Schema 2 migrates a v1 store
  in place.
- `rag_delete`/`forget` was deliberately **not** extended: delete remains the
  operator-only whole-document operation it was.

### Fixed
- A host whose LAN address changes no longer loses the in-cluster Kubernetes
  API endpoint. The README documents a fixed dummy `node-ip` plus a stable
  `node-external-ip`, and `scripts/lib.sh` now prefers ExternalIP over
  InternalIP when it auto-detects `BASE_DOMAIN`.

### Security
- Replaced credential-shaped values in the `API.md` examples with placeholders.
  A documentation sample is still a sample: a generated password, a session
  token or a pairing link in a response example reads as a live credential,
  and nothing in the repository should look like one.
- `scripts/check.sh` now scans Markdown for credential-shaped values as well
  as the code tree, so a password in a response example fails the gate. The
  scan also runs without a Git worktree, and a worktree that is missing no
  longer turns the scan off silently.
- A per-instance route name is validated as a DNS label before it is
  interpolated into a Kubernetes path or a cluster URL. A percent-encoded `/`,
  `@` or `#` could otherwise turn `opencode-<name>` into another path or host.
  A malformed escape is a 400, not an unhandled 500.
- Operator notes and working files (`MEMORY.md`, `SCRATCHPAD.md`, `design/`)
  are ignored rather than tracked: they describe one deployment and one
  person's timeline, not the product.

### Added
- `SECURITY.md` (private reporting, deployment assumptions, known limits) and
  `CODE_OF_CONDUCT.md`; `CONTRIBUTING.md` and the README point at both.
- **Backups for memory and history.** The Memory tab's Backup block exports each
  store as a gzipped SQLite snapshot (`rag-<stamp>.db.gz`,
  `sessions-<stamp>.db.gz`) and imports one back; admin only. `merge` adds
  missing ids, `replace` lets the file win for the ids it contains, and neither
  deletes a row the file never mentioned. Memory snapshots carry the vectors, so
  the target must use the same embedding provider, model and dimensions — a
  mismatch is a 409, not a silent ranking failure. History snapshots check the
  schema version (an older one is migrated, a newer one refused), keep FTS via
  the existing triggers and preserve `sourceDeleted`.
  `GET /api/v1/rag|history/export` and `POST .../import?mode=` are the same
  operations for a script.
- **The shell is a window.** On a desktop it can be dragged by the header,
  resized from any edge or corner, and zoomed with `A−`/`A+`; the geometry and
  the font are remembered, double-clicking the header recentres, and `Escape`
  closes it. The arrow in the header opens the same live shell in a window of
  its own (`/shell/<name>?session=…`) — same PTY, same scrollback, because the
  relay already replays its buffer and accepts more than one listener. Phones
  keep the full-screen sheet, since a 320px window that can be dragged off the
  screen is worse than one that fills it.
- Two fixes that route exposed: the SPA fallback checked for a plain
  `index.html` before the packed payload the image actually ships, so any route
  that was not a real file answered 404; and `/shell/<name>` had to join `/` as
  a public shell path — it serves the same HTML, and every API call it makes
  still needs the session.
- **An About section in Help.** The console version that served the page, the
  API path and its OpenAPI spec, and the namespace the console and its
  instances run in. It used to be one clause buried in a sentence at the
  bottom; "which build am I looking at" is a question worth an answer, not a
  hunt.
- **History you can read.** The archive held 66 sessions and 704 messages and
  the console could show you the count: reading a transcript meant a `curl`.
  A **History** tab now opens on every instance the archive remembers —
  destroyed ones included — lists its sessions, and reads one. Search is SQLite
  **FTS5** over the archived messages: quoted, prefix-matched tokens joined with
  AND, so `deploy` finds `deployment` and a stray `OR` or `"` is text, not
  syntax. Results carry the sentence (`[` `]` around the match), the instance
  and session, and whether the source is gone. A transcript exports as Markdown
  or JSON, with a filename that cannot leave its directory.
- `GET /api/v1/me` answers the token's name, role, allowlist and capabilities.
  The stdio MCP server asks it once and lists only the tools the role may run —
  the remote `/mcp` already filtered, and a read-only token was being shown
  `console_destroy_instance` and refused on call. A console too old to answer
  keeps the old behaviour; the server still enforces every call.
- The archive gains the routes under both mounts — `/api/history/*` and
  `/api/v1/history/*` — including `GET /history/instances`, which used to answer
  *"this route has no capability, which is a console bug"*, and transcript
  export. `GET /history/search` takes the same `since`/`until` parser as usage,
  so a date is either read or a 400 naming it.

### Changed
- **A backup no longer stops the console.** `VACUUM INTO`, the integrity check
  and the `ATTACH` merge now run in a worker thread. On a store that fills its
  2 Gi claim they could hold the event loop past the liveness probe and get the
  pod restarted in the middle of the copy; `/livez` keeps answering while the
  worker works. The store functions stay synchronous and testable.
- **An import uses one temp copy, not two.** The gzip is detected from the first
  two bytes and decompressed straight to its destination; a 2 GiB incompressible
  upload no longer needs 2 GiB for the compressed body and another 2 GiB for the
  database. A corrupt gzip is a 400, not a 500 from the decompressor.
- **Transcript pages read only their page.** `getMessages` counts and fetches
  the requested rows instead of reading the whole transcript and slicing it in
  JavaScript, and leaves the much larger `raw` payload in SQLite unless the
  caller asked for it.
- **Search normalises the query once.** A store-wide vector search no longer
  recomputes the query's norm for every chunk, cutting about a third of the
  multiply-adds in the hot loop; the ranking result is unchanged.
- The unit runner uses `--test-force-exit`, and the module sweep skips the
  30-second cluster poll in `waitForInstance`; a stray server timer no longer
  turns a green suite into a cancelled test file.

### Added
- **Memory: a document store with embeddings.** `PUT /api/v1/rag/documents/:id`
  stores text, chunked and embedded so it can be found by meaning; `POST
  /api/v1/rag/search` ranks it; `GET`, `LIST` and `DELETE` complete the set, and
  the same six operations exist as MCP tools (`rag_put`, `rag_get`, `rag_list`,
  `rag_search`, `rag_delete`, `rag_status`). Flat with **tags**, not collections.
  Written **on demand** — nothing is indexed automatically.
- The store is one SQLite file on a **PVC in the console**, not in an instance, so
  the memory outlives any one sandbox and a console rollout does not lose it. A
  separate file from session history on purpose: a bad write here must never be
  able to damage that.
- An overwrite **keeps the previous text** as a numbered version, readable at
  `/documents/:id/versions/:n`, and an identical re-put is a true no-op: it
  embeds nothing and versions nothing, so an agent that re-saves the same
  document costs no upstream request.
- A **Memory** tab reports documents, chunks, size, the last write and whether
  the embedding provider is reachable. Stats only — writing is the API's and the
  MCP tools' job. It also warns when a chunk has no vector and so cannot be found.
- Three capabilities, `rag:read`, `rag:write` and `rag:delete`, mapped through the
  same table as everything else. An `agent` may write but **not delete**; a
  `viewer` may search and read only.
- The console's memory PVC (`<console>-memory`, 2 Gi) and `RAG_PROVIDER` /
  `RAG_MODEL` settings. Embeddings go to a configured provider — `arliai` by
  default, model `Qwen3-VL-Embedding-8B`, 4096 dimensions, 20 inputs per request.

### Added
- **Session history: a central archive that outlives the sandbox.** The console
  keeps a copy of every instance's OpenCode sessions — metadata and full
  transcripts — pulled over the instance's own API. OpenCode's own database
  cannot be centralised (upstream closed the request; the shipped binary has no
  such option), so the console holds a replica instead. One SQLite file
  (`sessions.db`) on the console's volume, deliberately separate from the
  memory store's: different projects, and a fault in one must never damage the
  other.
- **Destroying a sandbox does not delete what was said in it.** Both destroy
  paths (the console's and v1) run one last full sync before the deletion —
  best-effort, with a timeout, because destroy must never wait on the archive —
  then mark the rows `sourceDeleted` and keep them. An instance re-created under
  the same name starts a fresh life; its old history stays marked.
- The engine keeps itself current: each running instance's **event stream**
  (SSE) is the signal to look, a poll is the mechanism — list the sessions,
  refetch only the ones the instance says changed — and a once-a-minute
  reconcile subscribes, unsubscribes and covers for streams that have gone
  quiet. Nothing is scheduled by an operator and nothing is asked of one.
- Read the archive on `GET /api/v1/history/status`,
  `GET /api/v1/history/instances/:name/sessions` and
  `GET /api/v1/history/instances/:name/sessions/:id/messages` (paginated,
  `?raw=1` for the exact payloads), plus `POST /api/v1/history/sync` as the
  operator's nudge. The console's own mount is `/api/history/*`, one handler
  for both. Two capabilities: `history:read` for every role, `history:write`
  (the sync trigger) for operator and above.
- The **Memory** tab now reports both stores: documents, chunks and vectors on
  one side; sessions, messages, live and kept instances, store size and the
  engine's state on the other. Stats only — reading a transcript is the API's
  job.

### Added
- **Two switches at creation: what a sandbox may do with the console.**
  `memoryTools` gives the sandbox's agent the five memory tools over MCP;
  `archive` keeps its sessions in the central archive. Both default on, both are
  recorded on the instance (`opencode.dev/memory`, `opencode.dev/archive`), and
  both show as chips on its card. Off is a decision, not a default: a sandbox
  created without memory carries no `mcp` block and gets no credential at all.
- The memory tools arrive as a **local MCP server shipped into the instance**,
  launched from its `opencode.json`. The console's remote `/mcp` speaks the
  2026-07-28 revision and answers OpenCode 2.2.7's legacy `initialize` with an
  error, so a sandbox could not have used it: the stdio server is the transport
  that client does speak. Proven end to end — a `rag_put` from inside a sandbox
  stored and embedded a document the console then served back.
- A new **`sandbox` role**: `rag:read` and `rag:write`, and nothing that reaches
  an instance, another sandbox's history, secrets or users. Each sandbox gets its
  own token in it, revoked when the instance is destroyed, so no credential
  outlives the thing it was minted for.

### Fixed
- **Usage no longer forgets a sandbox that is gone.** The totals were a snapshot
  of the instances that were `ready` at the moment of the request, read from each
  OpenCode server and never written down: a laptop restart that left them
  not-ready, or a destroy, showed zero even though the session archive still held
  their cost and tokens. Cost, input, output and sessions now come from the
  archive, with the live reading merged on top so a session present in both
  stores is counted once (the larger measurement wins, which also keeps spend
  the instance has since deleted). `GET /api/usage` and `/api/v1/usage` accept
  `since`/`until` — ISO date or timestamp, a bare date meaning midnight UTC and
  `until` exclusive, omitted meaning all time — return a daily series, and
  **400** on a date they cannot read instead of ignoring it. The archive gains an index on `sessions.updated`, created by the
  first `PRAGMA user_version` migration.
- **Long transcripts were archived truncated at fifty messages.** The instance's
  message route pages by default, and the sync neither asked for a larger page
  nor followed the cursor, so eight of the sixty-six archived sessions held
  exactly fifty messages and nothing after them. The sync now asks for 200 at a
  time and follows `cursor.next` to the end, with a page cap only to stop a
  runaway cursor.
- **A sync in the destroy window reset "destroyed" back to alive.** The final
  sync marks the instance, then the deployment is deleted; a reconcile tick in
  that gap synced the still-running sandbox and `upsertSeen` cleared the mark.
  Seven destroyed instances read as live, and the History index showed no "gone"
  badge. Destroy now holds the engine off from the mark until the deployment is
  gone, and a sync in that window is refused rather than silently writing.
- **An instance allowlist was applied to paths that name no instance.** The
  resolver treated any first path segment as an instance name, so
  `/api/v1/rag/status` resolved to an instance called `rag` and
  `/api/v1/instances` to `v1` - meaning any token carrying an instance allowlist
  was refused on every memory route, every history route, and the instance list
  itself. Only a path that actually names an instance applies the allowlist now.
- `streamFromInstance` used `send` without importing it: a bad target, or an
  upstream error while streaming a file, threw a `ReferenceError` instead of
  answering. Caught by a new test that imports every lib module and calls each
  export, looking for exactly this.

### Changed
- The MCP tool count is read from the source by the eval rather than hardcoded;
  the literal had drifted twice, which turns a check into a formality.
- A tag filter matches **any** of the given tags by default, and only an
  explicit `anyTag: false` requires all of them - "docs or decisions" is the
  reading a caller means. (The first draft had the default inverted and the
  descriptions backwards.)
- Search streams the store one row at a time and keeps only what survives
  scoring, so peak memory is the result, not the size of the store - and the
  kept matches no longer carry the 16 KiB vectors that scored them. The console
  pod limit is 1 Gi to match.
- Version history is capped at the newest 50 per document, and `/rag/status`
  counts it (`versions`, `versionBytes`) so the Memory tab shows what is
  actually on the volume. `bytes` is now real bytes, not characters.

### Fixed
- **`Memory` was unreachable on a phone.** The desktop row lists all eight
  destinations; the phone's bottom bar had its own hand-written list of seven,
  and `Memory` was not on it - so the memory store and the session archive could
  not be opened from a phone at all. Both projections now come from one list,
  so a destination cannot be added to one and forgotten in the other.
- **`Access` was missing after a fresh login until you reloaded.** Identity was
  fetched by an effect with an empty dependency list, which ran before the
  password was accepted: it answered 401 and never tried again. Identity is now
  loaded by the same call that loads state, so login, logout and reload all
  agree.
- **A landscape phone got the desktop layout.** The switch was on width alone,
  so a phone held sideways (640-932px wide, ~390px tall) got the wrapped desktop
  row and a 116px header, leaving a terminal under half the screen. Orientation
  plus a coarse pointer now decides, and the landscape header is 82px with the
  navigation still at the bottom where a thumb is.

### Changed
- **The phone's navigation is four tabs plus a sheet.** Seven icons across a
  320px screen gave each 53px and a 10px label. `Instances`, `Usage` and
  `Activity` stay in the bar with `More`; `Memory`, `Secrets`, `Providers`,
  `Access` and `Help` are one tap away in a sheet with their counts and a
  one-line hint. Per-tab width at 320px went from 53px to 80px, and the labels
  are 11px instead of 10px. The desktop row is unchanged.
- A cluster read failure read as "the operator said no".
  `archiveEnabled`'s `.catch(() => null)` collapsed a timeout, a 502 or a
  restarting API server into the same answer as an opt-out, so destroy skipped
  the one copy that can never be retried — silently, because the next statement
  deletes the sandbox. Only a 404 (the deployment genuinely absent) answers
  "not archived" now; every other failure propagates, `syncBeforeDestroy`
  reports it as a failed copy, and records it in the engine's own state.
- **Destroying an instance archived it even when the operator had opted out.**
  `syncBeforeDestroy` never read the switch, so a sandbox created with
  `archive: false` — whose sessions had never been copied, by design — got a full
  transcript copy at the one moment it could no longer be undone. Every other
  path honoured the switch; the destroy path now does too, and reports
  `skipped: "not archived"` rather than marking rows it never owned. The eval
  now checks it after the destroy, which is where the gap was.
- **A duplicate inherited neither switch, so every copy got both.** Duplicating
  an instance created with `memoryTools: false, archive: false` produced a copy
  with a console credential and a place in the archive. `inheritedInstanceSettings`
  now carries them, and fails **closed** when the source cannot be read: a copy
  can be given these deliberately, but silence must not hand them out.
- **A failed create could leave a sandbox token behind.** The token was minted
  before the rollback range, so anything that threw between minting and the
  first cluster write left a live credential for an instance that never existed.
  It is minted inside the range now, with the config rendered from it there.
- **The console UI could never update in a returning browser.** The service
  worker is cache-first, and it only loads a new shell when a *new* worker
  takes over - which only happens when `sw.js` bytes change. But the build
  published `sw.js` verbatim, cache name hardcoded, so every deploy shipped
  identical bytes: the browser re-checked it, saw "no change", and kept
  serving the first shell the visitor ever cached - indefinitely. The build
  now stamps the cache name with the UI hash (`opencode-console-<hash>`), so
  every shell change ships a new worker, `skipWaiting` takes it over at once,
  and the existing "update ready" banner offers the reload. Server-only
  changes leave the hash alone, so no reload is demanded for a shell that did
  not move. Guarded in `check.sh` (the stamp is applied and stays valid
  JavaScript) and live in the eval (the served `sw.js` carries the hash).
- A search re-read every matching document - its **full text and version list** -
  just to echo the title and tags the query had already fetched. A 50-result
  search was 100 queries and up to ~13 MB of reads for nothing.
- A 404 from the memory routes answered the public API with a bare string
  (`{"error":"no such document"}`) instead of the `{code,message,hint}` envelope
  every other v1 error promises. Thrown now, so the mount shapes it.
- A tag filter was a raw `LIKE`, so `?tag=a_b` also matched `aXb` and `?tag=%`
  matched everything. The wildcards are escaped now, on both the list and the
  search.
- A row written with the same text but no vector (an interrupted write, or a
  store from the buggy build) could never heal: the "unchanged text costs
  nothing" path reused the missing vector forever. A missing vector always
  re-embeds, so putting the same text again repairs the document.
- `truncated` no longer says `true` when the result count merely equals the
  limit; it asks for one more and only claims truncation when one exists.
- A malformed percent-escape in a document id (`/documents/%`) answered 500
  from a raw URIError; it is a 400 now.
- A put that changed only the `source` reported `unchanged: true`. Source is
  part of the content hash now.
- The embedding client mapped every upstream refusal to 502 through a ternary
  whose both branches were 502.


## 2.0.0 — 2026-11-22

The console became multi-user in this release, and two endpoints changed meaning
in ways that matter to anything watching it. The API paths are additive; the
behaviour is not always. Read the **Changed** and **Security** sections before
upgrading a deployment you monitor.

### Added

- **Users, roles and tokens.** The Access tab manages the people who may sign in
  and the tokens that act for them. Four roles — admin, operator, viewer and
  agent — with scrypt password hashes, per-user sessions that end when the
  password changes or the account is disabled, and a last-admin guard that
  refuses the change which would lock you out. A token records its owner, its
  role, an optional instance allowlist and the time it was last used; a token can
  never exceed its owner, and a token can never mint another token. The
  break-glass `CONSOLE_PASSWORD` account remains, always admin, and is what gets
  you back in if the user store is unreadable.
- **One capability table for all three doors.** The console API, the public v1
  API and MCP build the same actor and ask `console/lib/access.js`, so a
  permission cannot be enforced in two places and forgotten in the third. A
  route with no capability fails closed, `make check` asserts every route has
  one, and MCP's `tools/list` is filtered by role — an agent token is shown eight
  tools, not sixteen.
- **An audit trail, and a panel to read it.** Every action that changes
  something, or hands out a credential, is recorded with who, what, the instance
  and the door it came through. The trail is a Secret restored on boot, so a
  rollout does not erase it, and `/api/audit` serves it both as records and as
  the flat lines it always had. The **Activity** tab groups by resource, filters
  by who acted, searches, pages and exports.
- **Upgrading a running instance.** `POST /api/instances/:name/upgrade` seeds the
  version, moves the binary mount and `OPENCODE_VERSION`, replaces the pod and
  waits. If the new pod never becomes ready it **puts the old version back** and
  fails with `502`, so a version that cannot start does not leave a working
  instance down. A downgrade is allowed — it is the rollback path. Reachable as
  `oc upgrade`, `console_upgrade_instance`, and a button when the node has a
  newer build; `GET /api/versions` says what can be targeted.
- **Sleep and wake.** A persistent instance can be scaled to zero: RAM is
  released and its volumes, Service, Ingress, Secrets and node ports are kept
  until it is destroyed. Waking scales it back. The console shows **Asleep** and
  offers Sleep/Wake on the card and the table; `oc hibernate` / `oc wake`
  (and `oc sleep`) and two MCP tools do the same. Refused with `409` unless the
  workspace and session history are claims, because a disposable instance keeps
  them in the pod.
- **Health, not just readiness.** Each instance carries a state and a reason —
  `ok`, `starting`, `degraded`, `crashloop`, `down`, `asleep`. `starting` exists
  so a fresh pod does not flash red; `asleep` so a deliberately stopped one is
  not called broken. Transitions are written to the audit trail, so "when did
  this break" is answerable.
- **A custom provider preset and provider controls.** The provider form has a
  **Custom (OpenAI-compatible)** endpoint option and a **Test connection**
  button that reads the model list without saving and fills the Models field;
  providers can be refreshed one at a time or all at once.
- **The console is installable as a PWA** with real 192/512 and maskable icons,
  Apple touch metadata, a public service worker and an installable start URL.
- `scripts/ui-audit.mjs` and `make check-ui`: a browser walk of every tab and
  subwindow reporting overflow, unlabelled controls, missing names, duplicate
  ids, undersized tap targets, negative ages and console errors.
- `scripts/instance-snapshot.sh` and `scripts/snapshot-diff.sh` record the
  identity of every instance and fail when an additive change touches one.
- `scripts/check-ctx.mjs` and `scripts/check-scope.mjs`: `make check` now fails
  when a context key or a lib function is used but never imported. Both are
  ReferenceErrors at load that no unit test can see, and both crash-looped a
  rollout.

### Changed

- **`/healthz` is now a readiness answer, not a liveness one.** It returns `503`
  while the console is draining, so an ingress stops routing to a pod that is
  about to go away. **Liveness moved to `/livez`**, which is always `200` while
  the process is up. A liveness probe still pointed at `/healthz` will restart a
  draining pod — update it before upgrading.
- **A new instance carries every configured provider and is granted every key**,
  so the provider is a choice you can change later rather than a create-time
  lock. Because the broker answers `404 has no usable secret` for a provider it
  was not given, listing providers without granting their keys would have been a
  picker that lies. That is a deliberate trade for a single-user sandbox: one
  instance can spend any key it holds. The narrower per-provider grant is still
  there and still tested. The v1 prompt guard accepts any provider the instance
  carries; an instance created before this keeps its single provider.
- **A token's scope became a role.** A token minted before this release keeps
  working — `read`/`write` maps to `viewer`/`operator` — but a `write` token can
  now do what an operator can, which is not what it could do before.
- **A card shows four actions and hides the rest behind a `⋯` menu.** Nine
  buttons pushed the credentials and SSH details off the card. The menu is a real
  menu: `aria-haspopup`, closes on Escape and on an outside click, returns focus,
  and positions itself so it cannot open off the edge of a phone.
- **Dark mode is a true black page** with neutral surfaces stepped just above it,
  so the green accent is the only colour. A filled control uses its own token
  instead of the ink colour, which had turned it into a white slab. Light mode is
  unchanged.
- **The console follows the system theme, live.** The resolved colour used to be
  written to storage on load, which froze the console on the system's first
  answer; nothing is stored until you press the button, and a press pins the
  colour you are not looking at.
- **The console shell is a small bootstrap plus `app.js` and `style.css`**;
  xterm is a lazy chunk loaded only when Shell opens. `/api/state` shares one
  policy/secret read and one cached metrics sample, no longer blocks on provider
  discovery, and large JSON is gzipped — about 10 KB instead of 68 KB.
- Polling is quieter: system metrics every 15 seconds and only while visible;
  logs and pair polling pause on hidden tabs; Usage is cached for 30 seconds with
  an explicit Refresh.
- The browser uses one login screen everywhere: the shell and manifest are
  public, the API uses an HttpOnly session cookie, and HTTP Basic remains for CLI
  and scripts.
- Mobile and installed layouts use safe areas, `100dvh`, platform shape tokens
  and touch targets — 44pt on iOS, 48dp on Android — with a bottom tab bar on
  phones and the sharp editorial corners on desktop.
- The eval defaults to the current free `stealth/glyph-cluster:free` model,
  because the previous Beam free model was retired, and retries a transient
  upstream refusal rather than failing the gate on a blip.

### Security

- **A request body is capped.** A single 200 MB body OOMKilled the console: it
  was buffered whole and took the process down with exit 137. The console now
  refuses anything over 1 MiB and the broker over 4 MiB with `413`, instead of
  dying. This is the one that could be triggered by an authenticated caller.
- **Every response carries security headers** — Content-Security-Policy,
  `nosniff`, `DENY` framing, `no-referrer`, a permissions policy and a
  cross-origin opener policy — set on the response itself so the raw write paths
  get them too. A file proxied out of an instance is served with
  `default-src 'none'; sandbox`, and the console's own headers win over the
  instance's: the console runs that instance's code, so the instance must not be
  able to relax the policy on the console's origin.
- **A workspace path could leave `/workspace`.** `?path=../../..` listed the
  container's `/etc`, and the file proxy passed the same shape through. One
  shared guard refuses a climb-out with `400` and keeps a legitimate file
  readable.
- **Creating an instance with an unknown provider was accepted** — the provider
  block silently skipped the id, so the instance came up with a model no provider
  could serve. It is refused with `400`, naming the configured providers.
- **The console's Role had two rules for `pods`** (`get,list` then `delete`).
  RBAC merged them so it worked, but the split read as if one was meant to be
  narrower. It is one rule.
- The console container runs with a read-only root filesystem, no capabilities
  and no privilege escalation.

### Fixed

- **An un-awaited `async` permission check failed open.** When the console's
  basic-auth check became async it could also accept an admin session, and one
  call site kept `if (!basicAuthorized(req))`. A Promise is truthy, so the check
  always passed and **any token could mint another token**. Nothing errored; it
  was found in the audit trail, which attributed the action to the wrong caller.
  The tests had stubbed the function as synchronous, so they could not see it.
- **A strategic merge patch replaced a whole container entry**, so no instance
  upgrade could ever have worked — the API server rejected it with
  `image: Required value`. It is a JSON patch on the exact paths now, with the
  container found by name.
- **The binary-cache seeder pruned the version it had just downloaded**, and
  could evict a version a running instance was pinned to; an instance created
  before `OPENCODE_VERSION` existed reported a null version, so eight instances
  would have failed to restart with `ENOENT`. The version is read from the
  volume's `subPath` when the env var is absent, the seeder protects every
  pinned version, and the eval checks each one is still in the cache.
- **The shell inside an instance did not render the TUI.** Three separate faults:
  the panel rewrote every line feed to a carriage return, the container had no
  `TERM`, and the console never told the pty its size. The panel now fits before
  it opens the shell and relays xterm's geometry on every resize. Verified with
  `stty size`: `40 120` at open, `60 200` after a resize.
- **An abandoned terminal held a shell forever** — a browser that crashes never
  sends the DELETE. A session with no listener for a minute is closed, and a
  terminal that fails to connect closes the shell it opened.
- **A sleeping instance answered pod-dependent routes with a raw `500 fetch
  failed`.** Terminal, workspace, SSH certificate and the connect script now
  answer `409` naming the state and the fix, and no certificate is issued for a
  pod that is not running.
- **Duplicating an instance dropped its memory limit and storage mode** — a
  persistent 6Gi instance became disposable at the default size.
- **The console roll hash only covered `index.html`**, so a UI change could be
  published into the ConfigMap while the running pod kept serving the previous
  bundle.
- `/api/state` no longer waits for provider model discovery; the first request
  stays around 30–60 ms instead of blocking behind sequential refreshes.
- A missing workspace directory answered `500` because the proxy dropped the
  upstream status; it is `404` now, and an upstream 5xx becomes `502`.
- The console's logs route honours and clamps `?tail`, like v1 already did.
- A `cachedVersions` read parsed a seeder Job's *name*, which Kubernetes
  suffixes, so it reported two of six versions; it reads `TARGET_VERSION` now.
- A seeder Job that has given up is detected and removed at once, instead of the
  caller waiting out a fifteen-minute budget.
- Every form control is associated with its label; a port's page link is a real
  touch target; selected text uses the selection colour instead of the chip
  yellow; forms no longer close on a backdrop click and ask before discarding
  unsaved changes.
- A pasted full completion URL is normalized to its API base, which was breaking
  model discovery and would have doubled `/chat/completions` in the broker path.
- Instances created after the conditional sshd change rendered a literal
  `{{OPENCODE_SSH}}` placeholder, so sshd never started and the console's SSH
  port answered "connection refused".
- **A crash no longer exits the console.** A stray rejection is logged instead,
  and the guards are installed before the server starts listening.
- A new seeder failure, a stale bundle, a stale `dist`, a skipped test or a
  module below its coverage floor now fails `make check` rather than shipping.

### Tests

- The unit suite grew from 122 to 233, and the mutation suite to 13 checks that
  each have to be caught.
- The live eval grew to 210 checks and refuses any skip that the environment did
  not force. It now covers the permission boundary (an agent token cannot
  destroy, read a key or mint a token), sleep and wake end to end, the terminal's
  pty size and resize, the audit trail, the security headers, and instance
  egress reaching the console but not its siblings.
- `make check-ui` walks every tab and subwindow in a real browser and reports
  overflow, unlabelled controls, duplicate ids, undersized tap targets and
  console errors.

## 1.5.0 — 2026-11-02

### Changed
- The production runtime moves to Node 26 (`node:26.13.0-alpine`) for the console,
  cache seeder, broker, and new instances. Existing instances keep the image
  they were created with until they are deliberately recreated.
- CI uses pinned `actions/checkout` and `actions/setup-node` releases on Ubuntu
  24.04 and 26.04, and builds the instance image on amd64 and arm64 on every
  run so an Alpine, architecture, or base-image regression cannot hide behind
  unit tests.
- The Node image is pinned to `node:26.13.0-alpine` instead of a floating major
  tag. `Dockerfile.instance` accepts `NODE_IMAGE`, so the image and the console
  use the same base.

### Fixed
- The cache seeder can resolve the latest OpenCode release again when
  `TARGET_VERSION` is empty; it assigned to a constant and exited.
- The cache seeder selects the arm64 OpenCode package on arm64 instead of
  always downloading the x64 build. Its package-selection logic is now tested.
- The eval defaults to the free `reflection/beam:free` model and refuses a
  paid model unless `EVAL_ALLOW_PAID=1` is explicit.
- The eval asserts the disposable instance runs Node 26 and uses the configured
  image, so the migration cannot silently regress.
- An explicit `secrets` list on instance create now actually narrows the
  broker grant; before it only added names to the default grant. Another
  provider's key is refused rather than borrowed.
- `POST /fetch` accepts a `body` field for non-GET requests.
- The workspace file proxy imported the http `request` helper it calls; it now
  streams a file instead of answering 500.
- The broker starts when its ConfigMap is mounted through the usual symlink
  farm, instead of exiting quietly because argv and the module URL differ.

### Tests
- The broker is testable without a cluster or provider key: secret
  visibility, grant filtering, `/fetch` allowlists/redaction/redirects,
  private-address refusal, and provider-key injection all have unit tests.
- Provider discovery and config generation, instance config/volumes/SSH
  aliases, and the v1 handler contract have unit tests.
- `make check` now enforces line/branch/function coverage thresholds for
  `console/lib` and the broker. The thresholds are raised to 58/68/55.
- The installer has regression tests for x64/arm64 package selection and
  version ordering.
- The cluster eval checks broker grants, value non-disclosure, `/fetch`
  refusals, the workspace file proxy, restart, duplicate, pair state,
  secret CRUD, and persistent/custom-memory creation.

## 1.4.1 — 2026-11-01

### Security
- The secret broker now listens on `127.0.0.1` only; the kubelet probes it
  with an exec probe, so it is unreachable from the pod address or the
  namespace.
- Provider keys no longer enter an instance ConfigMap. Provider configs point
  at the broker's loopback proxy with a placeholder key; the broker injects the
  real key and streams the provider response.
- New instances grant the broker only their own provider key plus named
  secrets. `POST /api/instances` accepts `secrets` to narrow the grant further.
- The broker refuses upstream redirects and destinations that resolve to
  loopback, private, link-local, or carrier-grade NAT addresses.
- Broker code moved to `opencode-broker-v2`. A deploy does not roll existing
  instances; `--roll-instances` is now explicit.

### Added
- `secrets` on the internal create API and the v1 OpenAPI schema.

### Notes
- Existing instances keep the old broker and their existing configuration
  until they are deliberately recreated or rolled.
- Validated against the free Command Code models (`ling`, `beam`, and `glyph`
  answered; `laguna` is retired upstream) and the free OpenRouter models (all
  three answered `429` from upstream during the test).

## 1.4.0 — 2026-11-01

### Added
- **HTTP/3 at the edge**: Traefik serves QUIC on UDP 443 with
  `Alt-Svc: h3=":443"`; HTTP/2 and HTTP/1.1 remain fallbacks. The console origin
  stays HTTP/1.1. 0-RTT is not used for unsafe methods.
- Created instances, tokens and exposures now carry `Location`; async prompts
  (`wait:false`) answer **202 Accepted** with a Location to the transcript.
- `GET /api/v1/tokens/{name}` returns a token's scopes and expiry without its
  value.
- The v1 instance list finally sends the `ETag` it computes: `If-None-Match`
  answers 304 with `Cache-Control: private, no-cache`.
- Wrong methods answer **405** with `Allow`; `HEAD` and `OPTIONS` work on the
  documented paths.
- `GET /api/v1/models` and the `console_models` MCP tool: providers with a key
  on file, their models, and the `build`/`plan` agent modes. It is the single
  discovery call before creating or prompting.
- `GET /api/v1/instances/{name}?wait=30` (and `console_get_instance` with
  `waitSeconds`) blocks until the deployment has a ready replica, at most 30
  seconds, and returns `wait:{seconds,timedOut}`. An agent no longer has to
  poll a fresh instance.
- `…/messages` and `console_messages` page from the beginning: `limit`
  (default 50, max 200) and `cursor`, with `total` and `nextCursor` in the
  answer. The caller decides how much of a long transcript to read. `session`
  is optional and defaults to the newest session; the answer returns the
  resolved id and drops the instance's unrelated cursor object.
- `POST /api/v1/instances` accepts `waitSeconds` (0–30), so create-and-wait is
  one call. The same parameter is exposed on `console_create_instance`.
- `POST …/prompt` returns `tokens`, `cost` and `elapsedMs` with the answer, in
  addition to the truthful `status`/`finish`/`error`. No second usage call is
  needed to see what the run spent.
- `GET /api/v1/instances` accepts `query` and its summary carries `created`,
  `model`, `provider`, `modelID`, `lastSession`, `tunnel` and `published`.
  `lastSession` is recorded on the deployment when a session is used.
- `console_expose` accepts `remove:true` and maps to the existing DELETE.
- The MCP tools accept `instance` and `name` interchangeably, and every failed
  call returns `structuredContent:{error:{code,message,hint}}` with
  `isError:true`. A parity test checks every tool maps to a documented v1 path.
- **TLS for the console**, additively: `scripts/tls.sh` mints a private CA and
  a leaf with cert-manager, `CONSOLE_TLS_SECRET` puts `spec.tls` beside the
  existing http rule (no redirect, so nobody breaks), and the API reference
  advertises the scheme the ingress serves. `mcp.sh` and `eval.sh` trust the
  CA through `CONSOLE_CA_FILE`; `check.sh` and `eval.sh` prove https answers,
  http still answers, and the certificate covers the host.
- **Remote MCP**, `POST /mcp` at protocol revision 2026-07-28: one tool list
  shared with the stdio server, the console's bearer tokens and scopes, and
  the revision's requirements actually enforced — `server/discover`,
  `resultType`/`ttlMs`/`cacheScope`, mirrored header validation, `Origin`
  checks, no sessions or `GET` stream, and a request-scoped SSE answer for long
  prompts. A read token sees only read tools; a legacy `initialize` gets
  `-32022`. No new dependency and no new deployment.

### Changed
- Creating an instance and running a prompt now **require** `provider` and
  `model`. A prompt whose pair does not match the instance is refused with
  `409`, so a caller cannot silently use another model. `agent` is `build` or
  `plan` and is switched on the session before the prompt. The instance object
  now carries `model`, `provider` and `modelID`.
- `version` is the OpenCode version in both create and get; `image` is the
  container image. `opencodeVersion` is kept as the UI's alias.
- Tokens may carry an expiry (`ttlSeconds`, max 30 days); `mcp.sh` asks for 24
  hours, so a killed client cannot leave a permanent credential.
- `memoryUsed` is never null: it is the last metrics sample, or `0` before the
  first one (metrics-server samples every 15 s). The console keeps the last
  value through a scrape gap, so a refresh does not blink back to nothing.
- `destroy` returns `deleted: [{kind, name}]` instead of bare names. The
  Deployment, Service and Ingress that share `opencode-<name>` no longer read
  as four copies of one entry.
- The read calls are now distinguished in the docs: `logs` is the container's
  stdout/stderr, `messages` is the session transcript, `usage` is the token
  counters.
- **Breaking:** every v1 error is now
  `{error:{code,message,hint}}` instead of `{error:"..."}`. The same object is
  returned by the MCP tools. The internal `/api/*` keeps its plain strings.
- `exposed` now has explicit siblings: `tunnel` is OpenCode's Pair tunnel and
  `published` says whether an app port is public; `exposed` remains a
  deprecated alias of `tunnel`. The UI calls the chip "paired".
- `create_instance` includes the token Secret and persistent PVCs in its
  `documents` list, so the create response now matches what destroy removes.

### Fixed
- The release gate now passes when ShellCheck is installed: the static check
  only passes existing `opencode/*.sh` files, the scripts `cd` with an explicit
  failure, and the dynamic config source is annotated correctly. This is why
  the tag workflow had not published since v1.1.0.
- Removed the no-op `install.sh --project` option and an unused `CHECKS` array;
  both were leftovers from a backend that was never built.
- The v1 list ETag check retries when the list changes between requests (a
  live instance can update readiness, phase or `lastSession`), so a correct
  `200` no longer fails the gate.
- Removed the remaining Pi/Command Code surface: the Help tab’s “Harnesses”
  section, `new.sh --harness`, `eval.sh --with-harness`, the unused
  `/opt/harness` mount, and stale comments. An instance always runs OpenCode;
  `new.sh --harness` now fails instead of silently ignoring it.
- `writeSshConfig` is only called after a successful instance list. A transient
  Kubernetes read failure no longer writes an empty SSH config and drops every
  host.
- Create rollback now covers PVCs and the token/SSH Secrets, not only the
  rendered documents.
- `mcp.sh` removes same-host tokens whose process is gone before minting a new
  one; the 24 h TTL remains a backstop.
- The agent documentation now points at the public `/api/v1`/OpenAPI instead
  of the internal UI API; `API.md` remains the internal reference.
- A prompt that finishes with `finish:"error"` (or `length`, `aborted`, ...)
  is reported as `status:"error"` with the reason, not `completed`. A waiter
  that returns no assistant message is an error as well.
- `mcp.sh` no longer uses `exec`, which discarded the EXIT trap and left 28
  `mcp-*` tokens behind. It runs node as a child and revokes on exit/signal;
  the leaked tokens were removed and the remaining two are intentional.
- SSH keys are generated in a `mkdtemp` directory and removed in `finally`;
  private key copies no longer accumulate in the console's `/tmp`.
- Destroy closes open terminals (`closeTerminalsFor` was never called) and
  removes app Ingresses by the instance label, including a renamed one.
- Renaming an exposed app deletes the old host instead of leaving it.
- A seed-session loop stops when its instance is destroyed.
- `console_expose` (and `oc expose`) no longer fails after it has published.
  The probe called `netConnect` without importing it, so the Service and
  Ingress were written and the call then threw `ReferenceError` — a live host
  and a 500. The probe now lives in `console/lib/net.js`, is unit-tested
  against a real listener, and a failed probe is reported in `probe.detail`
  instead of failing the publish.
- `oc expose` read `probe.reason`; the answer has `probe.detail`, so the
  "bound to 127.0.0.1" advice never printed.
- `console_logs` says it is the container's stdout; agent activity is read
  with `console_messages`.
- MCP `tools/call` no longer puts an array in `structuredContent`. The
  revision allows any JSON value, but clients validate that field as an object
  and reject the whole result — OpenCode does, which is why a tool call failed
  even though the transport connected. Arrays now travel in the text content
  only; objects keep `structuredContent`.
- `scripts/deploy.sh` ended with `Login: opencode` no matter what, so a console
  whose `CONSOLE_USER` was your own name looked like it needed a different
  account. It now prints the user it actually rendered, and says https when a
  `CONSOLE_TLS_SECRET` is serving the console.

## 1.3.0 — 2026-10-31

### Added
- **A filter beside the tabs**, in both the card and the compact view: a
  magnifier that expands into a field when clicked or when `/` is pressed, and
  shrinks back when it is empty and loses focus. It narrows by name, state or
  port, and the count reads "3 of 12" while a filter is on. The list stays
  local — the cluster is not read again for a keystroke.
- **Token consumption**, per instance, per model and in total: the Usage tab,
  `GET /api/v1/usage`, `GET /api/v1/instances/{name}/usage`, and the
  `console_usage` MCP tool. Read from each agent's own stats — nothing is
  stored, so a disposable instance takes its numbers with it.
- **A public API (`/api/v1`)** with named, scoped bearer tokens, a job in one
  call (`POST /instances/{name}/prompt {agent:"build", wait:true}`), an
  OpenAPI spec, a rendered reference, an audit log, and a proxy to each
  instance's own OpenCode api so an agent needs no ssh.
- **One file to connect over ssh** again, beside the ten-minute certificate.
- The server is split: `lib/core.js`, `lib/providers.js`, `lib/instances.js`,
  and a `server.js` that is routing. 2780 lines → ~1010.
- **Short-lived SSH certificates.** The console holds an SSH CA; it issues a
  ten-minute certificate with an ephemeral key. `oc ssh <name>` uses it and
  removes both. The static per-instance key stays, for `~/.ssh/config` and scp,
  behind a warning in the card's Connect panel.
- **`expose`** inside the container: `expose 4321 blog` publishes an app,
  `expose list`, `expose rm 4321`. The agent no longer has to know the token,
  the url or the json shape, and `AGENTS.md` leads with it.
- **An audit log** of certificates issued and keys downloaded (`GET /api/audit`).
- **`CONSOLE_TLS_SECRET`**: set it to a certificate secret and the console's
  Ingress is served over https; the installer warns when it is not.
- **SSH per instance**: `ssh: false` at creation means no sshd runs.
- The harness is always on the card, with its version.
- `scripts/check.sh` — the static gate: shell and node syntax, unit tests, the
  UI build, every manifest rendered and parsed, and a scan for credentials in
  the tracked files.
- Unit tests for the console's pure logic (`node --test console/test`), with
  that logic moved to `console/lib/units.js`.
- `scripts/eval.sh` — the cluster suite: auth, the page and its caching, the
  refresh budget, providers, an instance end to end, an optional Pi instance,
  and proof that pre-existing instances did not move.
- `scripts/preseed-harness.sh` and `install.sh --preseed` — seed the newest Pi
  and Command Code into the cache once, not on the first instance.
- `scripts/build-image.sh` and `opencode/Dockerfile.instance` — an optional
  prebuilt instance image (`INSTANCE_IMAGE`), so a container starts without
  `apk add`.
- `CONSOLE_VERSION`, `GET /api/version`, and the version in the Help tab.
- **An MCP server** (`mcp/console-mcp.mjs`, run with `./scripts/mcp.sh`): ten
  tools over stdio — list, create, get, prompt (build mode, waits), messages,
  logs, files, expose, destroy, audit. A client configures the command and the
  console becomes something an agent can drive.
- **`/api/v1/`**, a readable reference generated from the spec.

### Changed
- The UI is served gzipped with an ETag: 805 KB → 227 KB, and a repeat request
  answers 304.
- `/api/state` asks the cluster once per kind instead of once per instance:
  348 ms → ~28 ms at ten instances.
- A deploy only sends the payload when its bytes changed (~2 s when nothing
  did), and `install.sh` uses the committed UI unless a source is newer.
- `config.env` is no longer committed; `config.env.example` is, and
  `install.sh` writes the real one.
- `oc` has no default console URL: it asks for `OC_CONSOLE` rather than
  pointing at somebody else's console.

### Fixed
- `Open` on a card pointed at `/i/<name>/app`, a route removed with the
  browser panel, so it answered 404 for every instance.
- A terminal harness's terminal could be a black screen; `attach.sh` now
  re-creates the session and respawns a dead agent.
- `CONSOLE_USER` was lost when `detect.sh` rewrote `config.env`, reverting the
  console's login to `opencode`.
- `ttyd` was fetched as `x86_64` unconditionally, which fails on an arm64 node.

## 1.1.0 — 2026-10-25

### Added
- A subdomain per app (`<app>.<instance>.<domain>`), with the OpenCode UI moved
  to `code.<instance>.<domain>`; the port is a setting, not part of the name.
- Command Code and OpenCode Go as providers, with the key written into the
  container, and the model list discovered from the endpoint.
- A Help tab: the manual, in the console.
- One `AGENTS.md` per instance, written at creation.

### Changed
- The console no longer renders pages; the in-console browser, its tunnel and
  its tokens are gone. Apps open in the operator's own browser.

## 1.0.0 — 2026-10-21

First release: disposable OpenCode instances on k3s, the console, the `oc` CLI,
SSH access, the file panel, providers through a broker, and the installer.
