# The session archive

**Status:** implemented on `main`, **not in a tagged release**. The sync engine
and the store are unit-tested; the event-stream path has not been exercised
against a live instance as part of writing this page.

A sandbox is disposable. Its conversations are not necessarily: the thing you
want to keep is usually the transcript, not the container. The console keeps a
copy of every instance's sessions, so a destroyed sandbox still has its history.

## The instance is the source of truth

The archive never writes to an instance. It pulls. There are two ways it learns
that something changed, in order of preference:

1. **The instance's event stream** (`/api/event`, server-sent events). Any event
   means "look again" — the payload is not trusted, only the fact that it
   arrived. A short debounce coalesces a burst into one poll.
2. **A poll.** List the sessions, refetch only the ones the instance says
   changed since they were last stored. This is the fallback when the stream
   cannot be opened, and the safety net when the stream has gone quiet.

The engine never throws at its callers. A sync that fails is recorded in
`sync_state` and retried on the next tick, because an archive that lags is
recoverable and one that crashes the console is not.

## What is stored

One SQLite database, `sessions.db`, beside the memory store on the console's
volume:

| Table | Holds |
|---|---|
| `instances` | every instance the archive has seen, including destroyed ones |
| `sessions` | session metadata, ordered newest first |
| `messages` | the transcript, page by page |
| `sync_state` | what was last read, and what failed |
| `messages_fts` | an FTS5 index over the transcript, kept current by triggers |

`sourceDeleted` is a flag, not a delete. When an instance is destroyed, its rows
stay and are marked, so a search can say "this transcript came from a sandbox
that no longer exists" instead of quietly returning a ghost.

## Destroy is a race the archive tries to win

Destroying an instance does a final sync, with a timeout. It is best effort on
purpose: destroy must never wait on the archive, and a transcript that misses
the last few seconds is a smaller failure than an instance that will not die.

## Reading it

- Search is FTS5 over the archived messages: quoted, prefix-matched tokens
  joined with AND, so `deploy` finds `deployment` and a stray `OR` or `"` is
  text, not syntax.
- Results carry the sentence with the match marked, the instance, the session,
  and whether the source is gone.
- A transcript exports as Markdown or JSON with a filename that cannot leave its
  directory.
- Reading a page fetches only that page. An earlier version read the whole
  transcript and sliced it, which is why a long session was slow.

The archive is readable at `/api/history/*` (session or Basic auth) and
`/api/v1/history/*` (bearer token). The **History** tab is the same data with a
search box.

## What it is not

- **Not a backup of the instance.** It copies sessions, not the workspace, the
  database or the files an agent wrote.
- **Not real-time.** It is near-real-time: an event, a debounce, a poll.
- **Not a reason to keep a sandbox.** Keeping the container for its transcript
  was the problem the archive removes.
