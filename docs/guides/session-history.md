# Read archived sessions

**Status:** Implemented on `main`, **not in a tagged release**. See [feature status](../reference/feature-status.md).

## Session history: the archive that outlives the sandbox

The console keeps a **copy of every instance's OpenCode sessions** — metadata and
full transcripts — pulled from the instance over its own API. The engine keeps
itself current: it subscribes to each running instance's event stream and falls
back to polling, so nothing has to be scheduled or asked for. OpenCode's own
database cannot be centralised (the option does not exist in the shipped
binary), so the console holds a replica instead.

**Destroying a sandbox does not delete what was said in it.** The final sync
runs before the deletion — full, best-effort, with a timeout — and the rows
stay, marked `sourceDeleted`. An instance re-created under the same name starts
a fresh life; its old history stays marked.

```bash
# what the archive holds, and how fresh it is
curl -sS -H "authorization: Bearer $ATUM_TOKEN" \
  https://console.example.com/api/v1/history/status

# an instance's sessions - live ones first, then those it left behind
curl -sS -H "authorization: Bearer $ATUM_TOKEN" \
  https://console.example.com/api/v1/history/instances/demo/sessions

# a transcript, oldest first, kept after the sandbox is gone
curl -sS -H "authorization: Bearer $ATUM_TOKEN" \
  "https://console.example.com/api/v1/history/instances/demo/sessions/ses_1/messages?limit=50"
```

`/api/v1` takes a bearer token only. These same handlers are also mounted at
`/api/history/*`, which accepts a console session or Basic credentials — handy
for a quick look from a shell that is already signed in, but tokens are the
portable form.

Search is full-text — SQLite FTS5 over every archived message — with the matched
words between `[` and `]`:

```bash
# every instance the archive remembers, destroyed ones included
curl -sS -H "authorization: Bearer $ATUM_TOKEN" \
  https://console.example.com/api/v1/history/instances

# a word, a phrase or an id; narrow it to one instance and a window
curl -sS -H "authorization: Bearer $ATUM_TOKEN" \
  "https://console.example.com/api/v1/history/search?q=token%20expired&instance=demo"

# one session's metadata, then the same session as a file
curl -sS -H "authorization: Bearer $ATUM_TOKEN" \
  https://console.example.com/api/v1/history/instances/demo/sessions/ses_1
curl -sS -H "authorization: Bearer $ATUM_TOKEN" -o demo.md \
  "https://console.example.com/api/v1/history/instances/demo/sessions/ses_1/export?format=md"
```

A search with no `q` is a **400**, and so is a date it cannot read: an empty
result set must mean "no match", never "your query was ignored". `format=json`
exports the data, and `raw=1` adds the exact payload the instance sent.

| | |
|---|---|
| Store | one SQLite file (`sessions.db`) on the console's volume, separate from the memory store's on purpose |
| Sync | event stream primary, polling fallback, reconciled once a minute |
| Cost | a poll lists sessions and refetches only the ones the instance says changed |
| Read | `history:read` — every role may read the archive |
| Nudge | `POST /api/v1/history/sync` — operator and above, since it talks to every running instance |

The **Memory** tab reports both stores: documents and vectors on one side,
sessions, messages, live and kept instances, store size and the engine's state
on the other — and its **Backup** block exports and imports each one. The
**History** tab is where a transcript is actually read: search every archived
message, open a session, and export it as Markdown or JSON. The same routes are
under `/api/history/*` and `/api/v1/history/*`.
