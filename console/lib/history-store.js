// history-store.js - the session archive, on disk.
//
// One SQLite file holding a replica of what every instance's OpenCode server
// knows about its own sessions: session metadata and full transcripts. It is
// deliberately its own file, separate from the memory store - the two are
// different projects with different failure modes, and a bad write to one must
// never be able to damage the other.
//
// The archive outlives the sandbox: destroying an instance marks its rows
// `source_deleted` rather than removing them, which is the whole point of the
// store. An instance re-created under the same name starts a fresh life; its
// old rows stay marked, and a session that reappears live clears its mark.
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, statSync } from "node:fs";
import { dirname } from "node:path";
import { normaliseMessage } from "./history.js";

export const SESSIONS_DB = process.env.SESSIONS_DB || "/var/lib/opencode-console/sessions.db";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS instances (
  name       TEXT PRIMARY KEY,
  seen       INTEGER NOT NULL,
  destroyed  INTEGER NOT NULL DEFAULT 0,
  last_sync  INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sessions (
  instance       TEXT NOT NULL,
  id             TEXT NOT NULL,
  title          TEXT NOT NULL DEFAULT '',
  agent          TEXT NOT NULL DEFAULT '',
  created        INTEGER NOT NULL DEFAULT 0,
  updated        INTEGER NOT NULL DEFAULT 0,
  messages       INTEGER NOT NULL DEFAULT 0,
  cost           REAL NOT NULL DEFAULT 0,
  tokens_in      INTEGER NOT NULL DEFAULT 0,
  tokens_out     INTEGER NOT NULL DEFAULT 0,
  synced         INTEGER NOT NULL DEFAULT 0,
  -- True when no live sandbox holds this session any more: the instance was
  -- destroyed and the rows are kept on purpose. A re-created instance that
  -- sees the same session again (its data volume can survive) clears it.
  source_deleted INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (instance, id)
);
CREATE TABLE IF NOT EXISTS messages (
  instance  TEXT NOT NULL,
  session   TEXT NOT NULL,
  id        TEXT NOT NULL,
  type      TEXT NOT NULL DEFAULT '',
  time      INTEGER NOT NULL DEFAULT 0,
  text      TEXT NOT NULL DEFAULT '',
  raw       TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (instance, session, id)
);
CREATE INDEX IF NOT EXISTS messages_session ON messages(instance, session);
CREATE TABLE IF NOT EXISTS sync_state (
  name      TEXT PRIMARY KEY,
  mode      TEXT NOT NULL DEFAULT '',
  last_run  INTEGER NOT NULL DEFAULT 0,
  error     TEXT NOT NULL DEFAULT ''
);
`;

// `PRAGMA user_version` is the schema's own counter, and the only place it can
// be read after a crash mid-migration. A version bump is additive here: the
// tables are created by SCHEMA, and a migration only changes an access path.
// Never rewrite rows in a migration - the archive is the only copy.
export const SCHEMA_VERSION = 2;

export function migrateSessions(conn) {
  const current = Number(conn.prepare("PRAGMA user_version").get()?.user_version || 0);
  if (current >= SCHEMA_VERSION) return current;
  if (current < 1) {
    // The usage report filters and groups by time; without this it scans the
    // whole archive on every refresh, which grows without bound.
    conn.exec("CREATE INDEX IF NOT EXISTS sessions_updated ON sessions(updated)");
  }
  if (current < 2) {
    // A transcript is for finding as well as for keeping. FTS5 is external
    // content over `messages`, so the text is stored once and the triggers keep
    // the index in step with the delete-then-insert the sync already does.
    // `rebuild` indexes what an older file already holds.
    conn.exec(
      `CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
         text, content='messages', content_rowid='rowid', tokenize='unicode61'
       )`,
    );
    conn.exec(
      `CREATE TRIGGER IF NOT EXISTS messages_fts_ai AFTER INSERT ON messages BEGIN
         INSERT INTO messages_fts(rowid, text) VALUES (new.rowid, new.text);
       END`,
    );
    conn.exec(
      `CREATE TRIGGER IF NOT EXISTS messages_fts_ad AFTER DELETE ON messages BEGIN
         INSERT INTO messages_fts(messages_fts, rowid, text) VALUES ('delete', old.rowid, old.text);
       END`,
    );
    conn.exec(
      `CREATE TRIGGER IF NOT EXISTS messages_fts_au AFTER UPDATE ON messages BEGIN
         INSERT INTO messages_fts(messages_fts, rowid, text) VALUES ('delete', old.rowid, old.text);
         INSERT INTO messages_fts(rowid, text) VALUES (new.rowid, new.text);
       END`,
    );
    conn.exec("INSERT INTO messages_fts(messages_fts) VALUES ('rebuild')");
  }
  conn.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  return SCHEMA_VERSION;
}

let db = null;
let dbPath = "";
let currentPath = "";

export function openSessions(path) {
  const target = path || currentPath || SESSIONS_DB;
  if (db && dbPath === target) return db;
  if (db) {
    try {
      db.close();
    } catch {
      // already closed
    }
  }
  mkdirSync(dirname(target), { recursive: true });
  db = new DatabaseSync(target);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA synchronous = NORMAL");
  db.exec("PRAGMA busy_timeout = 5000");
  db.exec(SCHEMA);
  migrateSessions(db);
  dbPath = target;
  currentPath = target;
  return db;
}

export function closeSessions() {
  if (!db) return;
  try {
    db.close();
  } catch {
    // already closed
  }
  db = null;
  dbPath = "";
}

// The file this process is actually using, default included; the backup worker
// opens the same one.
export function sessionsPath() {
  return currentPath || SESSIONS_DB;
}

// --- sessions -----------------------------------------------------------------

/**
 * The stored session row, for the sync's incremental decision: refetch the
 * transcript only when the instance says it changed, or when it was never
 * fetched at all (`synced === 0`).
 */
export function sessionStored(instance, id) {
  const conn = openSessions();
  return conn
    .prepare(
      "SELECT updated, messages, synced, source_deleted FROM sessions WHERE instance = ? AND id = ?",
    )
    .get(instance, id);
}

export function upsertSession(instance, session) {
  const conn = openSessions();
  const at = Date.now();
  conn
    .prepare(
      `INSERT INTO sessions
         (instance, id, title, agent, created, updated, messages, cost, tokens_in, tokens_out, synced, source_deleted)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 0, 0)
       ON CONFLICT(instance, id) DO UPDATE SET
         title = excluded.title, agent = excluded.agent,
         created = excluded.created, updated = excluded.updated,
         cost = excluded.cost, tokens_in = excluded.tokens_in, tokens_out = excluded.tokens_out,
         source_deleted = 0`,
    )
    .run(
      instance,
      session.id,
      session.title || "",
      session.agent || "",
      session.created || 0,
      session.updated || 0,
      session.cost || 0,
      session.tokensIn || 0,
      session.tokensOut || 0,
    );
  // `messages` and `synced` stay as they were on conflict: only
  // replaceMessages knows those, and a listing alone must not reset them.
  return at;
}

/**
 * Replace a session's transcript. Delete-then-insert inside one transaction:
 * the instance is the source of truth, and merging by message id would keep
 * rows the instance has dropped.
 */
export function replaceMessages(instance, sessionId, messages) {
  const conn = openSessions();
  const at = Date.now();
  conn.exec("BEGIN");
  try {
    conn.prepare("DELETE FROM messages WHERE instance = ? AND session = ?").run(instance, sessionId);
    const insert = conn.prepare(
      "INSERT INTO messages (instance, session, id, type, time, text, raw) VALUES (?, ?, ?, ?, ?, ?, ?)",
    );
    for (const m of messages) {
      insert.run(instance, sessionId, m.id, m.type, m.time, m.text, m.raw);
    }
    conn
      .prepare("UPDATE sessions SET messages = ?, synced = ? WHERE instance = ? AND id = ?")
      .run(messages.length, at, instance, sessionId);
    conn.exec("COMMIT");
  } catch (err) {
    try {
      conn.exec("ROLLBACK");
    } catch {
      // already rolled back
    }
    throw err;
  }
}

// One shape for a session row, so the list, the single read and anything else
// that returns a session cannot disagree about what a session is.
function sessionShape(r) {
  return {
    id: r.id,
    title: r.title,
    agent: r.agent,
    created: new Date(r.created).toISOString(),
    updated: new Date(r.updated).toISOString(),
    messages: r.messages,
    cost: r.cost,
    tokensIn: r.tokens_in,
    tokensOut: r.tokens_out,
    synced: r.synced ? new Date(r.synced).toISOString() : "",
    sourceDeleted: Boolean(r.source_deleted),
  };
}

export function listSessions(instance, { limit = 50, offset = 0 } = {}) {
  const conn = openSessions();
  const size = Math.min(Math.max(Number(limit) || 50, 1), 200);
  const from = Math.max(Number(offset) || 0, 0);
  return conn
    .prepare(
      `SELECT * FROM sessions WHERE instance = ?
       ORDER BY source_deleted ASC, updated DESC LIMIT ? OFFSET ?`,
    )
    .all(instance, size, from)
    .map(sessionShape);
}

/** One session's metadata, or null. Says whether its source is gone. */
export function getSession(instance, id) {
  const conn = openSessions();
  const row = conn
    .prepare(
      `SELECT s.*, i.destroyed AS instance_destroyed
         FROM sessions s LEFT JOIN instances i ON i.name = s.instance
        WHERE s.instance = ? AND s.id = ?`,
    )
    .get(instance, id);
  if (!row) return null;
  return { ...sessionShape(row), instanceDestroyed: Boolean(row.instance_destroyed) };
}

/**
 * Every message in a session, oldest first, at the size an export needs rather
 * than the 200 a page shows. `raw` keeps the exact payload the instance sent.
 */
export function exportMessages(instance, id, { raw = false } = {}) {
  const conn = openSessions();
  // `raw` is often several times the size of `text`; an export that does not
  // ask for it should not pay to move it out of SQLite.
  return conn
    .prepare(
      `SELECT id, type, time, text${raw ? ", raw" : ""}
         FROM messages WHERE instance = ? AND session = ?
        ORDER BY time ASC, id ASC`,
    )
    .all(instance, id)
    .map((m) => {
      let rawJson = null;
      if (raw) {
        try {
          rawJson = JSON.parse(m.raw || "null");
        } catch {
          rawJson = null;
        }
      }
      return {
        id: m.id,
        type: m.type,
        time: new Date(m.time).toISOString(),
        text: m.text,
        ...(raw ? { raw: rawJson } : {}),
      };
    });
}

// --- reading the archive ------------------------------------------------------

/**
 * Every instance the archive remembers, with what it holds.
 *
 * This is the index the History view opens on: destroyed sources first-class,
 * because "what did that sandbox do before it vanished" is the question the
 * archive exists to answer.
 */
export function listInstanceSummaries() {
  const conn = openSessions();
  return conn
    .prepare(
      `SELECT i.name, i.destroyed, i.last_sync,
              COUNT(s.id) AS sessions,
              COALESCE(SUM(s.messages), 0) AS messages,
              COALESCE(SUM(s.cost), 0) AS cost,
              COALESCE(SUM(s.tokens_in), 0) AS tokens_in,
              COALESCE(SUM(s.tokens_out), 0) AS tokens_out,
              MAX(s.updated) AS last_updated,
              COALESCE(SUM(CASE WHEN s.source_deleted = 1 THEN 1 ELSE 0 END), 0) AS kept
         FROM instances i
         LEFT JOIN sessions s ON s.instance = i.name
        GROUP BY i.name
        ORDER BY i.destroyed ASC, last_updated DESC, i.name ASC`,
    )
    .all()
    .map((r) => ({
      name: r.name,
      destroyed: Boolean(r.destroyed),
      lastSync: r.last_sync ? new Date(r.last_sync).toISOString() : "",
      sessions: r.sessions,
      messages: r.messages,
      cost: r.cost,
      tokensIn: r.tokens_in,
      tokensOut: r.tokens_out,
      lastUpdated: r.last_updated ? new Date(r.last_updated).toISOString() : "",
      keptSessions: r.kept,
    }));
}

/**
 * Turn a user's words into an FTS5 MATCH expression.
 *
 * Quoted, prefix-matched tokens joined with AND. Without the quotes, a stray
 * `OR`, `NEAR`, `*` or `:` is FTS5 syntax and the query either fails or means
 * something the caller did not ask for; without the prefix, "deploy" misses
 * "deployment". Tokenising ourselves also keeps a long paste from becoming a
 * thousand-term query.
 */
export function ftsQuery(text) {
  const words = String(text || "").toLowerCase().match(/[\p{L}\p{N}_]+/gu) || [];
  return words
    .slice(0, 12)
    .map((word) => `"${word.replace(/"/g, '""')}"*`)
    .join(" ");
}

/**
 * Full-text search across every archived message.
 *
 * Returns the surrounding text with the matched words between `[` and `]`,
 * the instance and session it came from, and whether that instance is gone.
 * The snippet is the point: a result without context is a list of ids.
 */
export function searchMessages(query, { instance = "", since = 0, until = Number.MAX_SAFE_INTEGER, limit = 20, offset = 0 } = {}) {
  const conn = openSessions();
  const match = ftsQuery(query);
  if (!match) return { query: String(query || ""), total: 0, results: [] };

  const filters = [];
  const args = [match];
  if (instance) {
    filters.push("m.instance = ?");
    args.push(instance);
  }
  if (Number(since) > 0) {
    filters.push("m.time >= ?");
    args.push(Number(since));
  }
  if (Number(until) < Number.MAX_SAFE_INTEGER) {
    filters.push("m.time < ?");
    args.push(Number(until));
  }
  const where = filters.length ? ` AND ${filters.join(" AND ")}` : "";
  const size = Math.min(Math.max(Number(limit) || 20, 1), 100);
  const from = Math.max(Number(offset) || 0, 0);

  const total = conn
    .prepare(
      `SELECT COUNT(*) AS n
         FROM messages_fts
         JOIN messages m ON m.rowid = messages_fts.rowid
        WHERE messages_fts MATCH ?${where}`,
    )
    .get(...args).n;

  const rows = conn
    .prepare(
      `SELECT m.instance, m.session, m.id, m.type, m.time,
              snippet(messages_fts, 0, '[', ']', '…', 16) AS snippet,
              bm25(messages_fts) AS rank,
              s.title AS title, s.agent AS agent,
              i.destroyed AS destroyed
         FROM messages_fts
         JOIN messages m ON m.rowid = messages_fts.rowid
         LEFT JOIN sessions s ON s.instance = m.instance AND s.id = m.session
         LEFT JOIN instances i ON i.name = m.instance
        WHERE messages_fts MATCH ?${where}
        ORDER BY rank ASC, m.time DESC
        LIMIT ? OFFSET ?`,
    )
    .all(...args, size, from);

  return {
    query: String(query || ""),
    total,
    results: rows.map((r) => ({
      instance: r.instance,
      destroyed: Boolean(r.destroyed),
      session: r.session,
      title: r.title || "",
      agent: r.agent || "",
      message: r.id,
      type: r.type,
      time: r.time ? new Date(r.time).toISOString() : "",
      snippet: r.snippet || "",
      rank: r.rank,
    })),
    limit: size,
    offset: from,
  };
}

export function sessionExists(instance, id) {
  const conn = openSessions();
  return Boolean(
    conn.prepare("SELECT 1 AS x FROM sessions WHERE instance = ? AND id = ?").get(instance, id),
  );
}

/**
 * One session's messages, oldest first, with a cursor because a transcript can
 * be long. `raw` (the exact payload the instance sent) is opt-in: a reader
 * wants the text, a forensics pass wants everything.
 */
export function getMessages(instance, id, { limit = 50, cursor = 0, raw = false } = {}) {
  const conn = openSessions();
  // A transcript can hold thousands of messages and each `raw` payload can be
  // several times its text. Read the count and one page, not every row, and
  // leave `raw` in SQLite unless the caller asked for it.
  const total = Number(
    conn
      .prepare("SELECT COUNT(*) AS n FROM messages WHERE instance = ? AND session = ?")
      .get(instance, id)?.n || 0,
  );
  const size = Math.min(Math.max(Number(limit) || 50, 1), 200);
  const start = Math.min(Math.max(Number(cursor) || 0, 0), total);
  const rows = conn
    .prepare(
      `SELECT id, type, time, text${raw ? ", raw" : ""}
         FROM messages WHERE instance = ? AND session = ?
        ORDER BY time ASC, id ASC LIMIT ? OFFSET ?`,
    )
    .all(instance, id, size, start);
  const data = rows.map((m) => {
    let rawJson = null;
    if (raw) {
      try {
        rawJson = JSON.parse(m.raw || "null");
      } catch {
        // A row that is not valid JSON is a row that was never written by
        // this store; show the empty raw rather than fail the whole page.
        rawJson = null;
      }
    }
    return {
      id: m.id,
      type: m.type,
      time: new Date(m.time).toISOString(),
      text: m.text,
      ...(raw ? { raw: rawJson } : {}),
    };
  });
  const next = start + data.length;
  return {
    data,
    total,
    nextCursor: next < total ? next : null,
  };
}

// --- instances ----------------------------------------------------------------

export function upsertSeen(instance, at) {
  const conn = openSessions();
  conn
    .prepare(
      `INSERT INTO instances (name, seen, destroyed, last_sync) VALUES (?, ?, 0, ?)
       ON CONFLICT(name) DO UPDATE SET seen = excluded.seen, last_sync = excluded.last_sync,
         destroyed = 0`,
    )
    .run(instance, at, at);
  // destroyed = 0 on conflict too: seeing the instance live - and only a live
  // one answers - is what "alive" means. An instance re-created under the
  // same name must not stay counted among the destroyed.
}

/**
 * Mark an instance's rows as kept-from-a-destroyed-source. Returns whether
 * there was anything to mark: an instance destroyed before its first sync has
 * no rows, and inventing a "destroyed instance with no history" would only
 * confuse the stats.
 */
export function markSourceDeleted(instance) {
  const conn = openSessions();
  const known = conn.prepare("SELECT 1 AS x FROM instances WHERE name = ?").get(instance);
  const sessions = conn
    .prepare("SELECT COUNT(*) AS n FROM sessions WHERE instance = ?")
    .get(instance)?.n;
  // One shape for both branches of the caller's decision, so a caller that
  // reports what destroy did does not have to know which branch it took.
  if (!known && !sessions) return { instance, marked: false, sessions: 0, skipped: "never archived" };
  conn.exec("BEGIN");
  try {
    conn
      .prepare(
        "INSERT INTO instances (name, seen, destroyed, last_sync) VALUES (?, ?, 1, ?) ON CONFLICT(name) DO UPDATE SET destroyed = 1",
      )
      .run(instance, Date.now(), Date.now());
    conn
      .prepare("UPDATE sessions SET source_deleted = 1 WHERE instance = ?")
      .run(instance);
    conn.exec("COMMIT");
  } catch (err) {
    try {
      conn.exec("ROLLBACK");
    } catch {
      // already rolled back
    }
    throw err;
  }
  return { instance, marked: true, sessions: sessions || 0 };
}

export function instanceRows() {
  const conn = openSessions();
  return conn.prepare("SELECT * FROM instances ORDER BY name ASC").all();
}

// --- sync state ---------------------------------------------------------------

export function syncMark(name, { mode = "", error = "", at = Date.now() } = {}) {
  const conn = openSessions();
  conn
    .prepare(
      `INSERT INTO sync_state (name, mode, last_run, error) VALUES (?, ?, ?, ?)
       ON CONFLICT(name) DO UPDATE SET mode = excluded.mode, last_run = excluded.last_run,
         error = excluded.error`,
    )
    .run(name, mode, at, String(error || "").slice(0, 300));
}

export function syncRows() {
  const conn = openSessions();
  return conn.prepare("SELECT * FROM sync_state ORDER BY name ASC").all();
}

// --- stats --------------------------------------------------------------------

// The two numbers an export's audit line needs, without the file stat and the
// instance/destroyed sums that the panel's status uses.
export function counts() {
  const conn = openSessions();
  const s = conn.prepare("SELECT COUNT(*) AS n FROM sessions").get();
  const m = conn.prepare("SELECT COUNT(*) AS n FROM messages").get();
  return { sessions: Number(s?.n || 0), messages: Number(m?.n || 0) };
}

export function stats() {
  const conn = openSessions();
  const i = conn
    .prepare("SELECT COUNT(*) AS n, COALESCE(SUM(destroyed), 0) AS d, MAX(last_sync) AS t FROM instances")
    .get();
  const s = conn
    .prepare("SELECT COUNT(*) AS n, COALESCE(SUM(source_deleted), 0) AS d FROM sessions")
    .get();
  const m = conn.prepare("SELECT COUNT(*) AS n FROM messages").get();
  // The file, not a sum of columns: WAL and free pages are part of what the
  // volume actually carries, and an operator watching growth wants that number.
  let bytes = 0;
  try {
    bytes = statSync(dbPath || SESSIONS_DB).size;
  } catch {
    bytes = 0;
  }
  return {
    instances: i?.n || 0,
    destroyed: i?.d || 0,
    alive: (i?.n || 0) - (i?.d || 0),
    sessions: s?.n || 0,
    deletedSessions: s?.d || 0,
    messages: m?.n || 0,
    bytes,
    lastSync: i?.t ? new Date(i.t).toISOString() : "",
  };
}

// --- usage --------------------------------------------------------------------

const zeroUsage = () => ({ cost: 0, tokensIn: 0, tokensOut: 0, sessions: 0 });

function addUsage(into, row) {
  into.cost += row.cost;
  into.tokensIn += row.tokensIn;
  into.tokensOut += row.tokensOut;
  into.sessions += row.sessions;
}

/**
 * What the archive spent between two times, grouped by instance and UTC day.
 *
 * The archive is the durable ledger: destroying a sandbox marks its rows
 * `source_deleted` and stops there, so cost that the instance's own store has
 * forgotten is still here. Attribution is by the session's `updated` time - the
 * last activity - because that is the only timestamp stored beside the number.
 * A session that ran for three days lands wholly on the third, and the panel
 * says so rather than pretending to a precision the data does not have.
 *
 * `includeUndated` only makes sense for an all-time request: a row with no
 * timestamp cannot be placed inside a window, and adding it to "last 7 days"
 * would be a lie. It is always reported under `undated` so a caller can say
 * how many were left out.
 */
export function usageRange({ since = 0, until = Number.MAX_SAFE_INTEGER, includeUndated = false } = {}) {
  const conn = openSessions();
  const from = Number.isFinite(Number(since)) ? Number(since) : 0;
  const to = Number.isFinite(Number(until)) ? Number(until) : Number.MAX_SAFE_INTEGER;

  const rows = conn
    .prepare(
      `SELECT instance,
              date(updated / 1000, 'unixepoch') AS day,
              SUM(cost) AS cost,
              SUM(tokens_in) AS tokens_in,
              SUM(tokens_out) AS tokens_out,
              COUNT(*) AS sessions
         FROM sessions
        WHERE updated > 0 AND updated >= ? AND updated < ?
        GROUP BY instance, day
        ORDER BY day ASC, instance ASC`,
    )
    .all(from, to)
    .map((r) => ({
      instance: r.instance,
      day: r.day,
      cost: Number(r.cost) || 0,
      tokensIn: Number(r.tokens_in) || 0,
      tokensOut: Number(r.tokens_out) || 0,
      sessions: Number(r.sessions) || 0,
    }));

  const byInstance = {};
  const totals = zeroUsage();
  for (const row of rows) {
    addUsage((byInstance[row.instance] ||= zeroUsage()), row);
    addUsage(totals, row);
  }

  const undated = zeroUsage();
  for (const r of conn
    .prepare(
      `SELECT instance, SUM(cost) AS cost, SUM(tokens_in) AS tokens_in,
              SUM(tokens_out) AS tokens_out, COUNT(*) AS sessions
         FROM sessions WHERE updated = 0 GROUP BY instance`,
    )
    .all()) {
    const row = {
      instance: r.instance,
      cost: Number(r.cost) || 0,
      tokensIn: Number(r.tokens_in) || 0,
      tokensOut: Number(r.tokens_out) || 0,
      sessions: Number(r.sessions) || 0,
    };
    addUsage(undated, row);
    if (includeUndated) {
      addUsage((byInstance[row.instance] ||= zeroUsage()), row);
      addUsage(totals, row);
    }
  }

  return { rows, byInstance, totals, undated };
}

// --- backup and restore ------------------------------------------------------

/**
 * A consistent copy of the archive while the sync engine is writing it.
 * `VACUUM INTO` snapshots one transaction; copying `sessions.db` from a live
 * WAL database would miss whatever is still in the write-ahead log.
 */
export function snapshotSessions(path) {
  openSessions().prepare("VACUUM INTO ?").run(path);
  return path;
}

/**
 * Copy instances, sessions and messages from an attached backup.
 *
 * `merge` keeps local rows and only adds ids that are missing; `replace` lets
 * the backup win for the ids it contains. Neither deletes a row the backup
 * never mentioned, so importing an old archive cannot erase a newer session.
 *
 * `sync_state` is deliberately not copied: it says what this console's engine
 * did, not what the archive holds.
 */
export function mergeSessionsFrom(path, { mode = "merge" } = {}) {
  if (mode !== "merge" && mode !== "replace") {
    throw Object.assign(new Error("mode must be merge or replace"), { status: 400 });
  }
  // Bring an older backup forward before its rows are read. A backup from a
  // newer console is refused by the route before this is called.
  const temp = new DatabaseSync(path);
  try {
    migrateSessions(temp);
  } finally {
    temp.close();
  }
  const conn = openSessions();
  conn.prepare("ATTACH DATABASE ? AS imported").run(path);
  try {
    const counts = {
      instances: Number(conn.prepare("SELECT COUNT(*) AS n FROM imported.instances").get()?.n || 0),
      sessions: Number(conn.prepare("SELECT COUNT(*) AS n FROM imported.sessions").get()?.n || 0),
      messages: Number(conn.prepare("SELECT COUNT(*) AS n FROM imported.messages").get()?.n || 0),
    };
    const op = mode === "replace" ? "REPLACE" : "IGNORE";
    conn.exec("BEGIN");
    try {
      conn.exec(
        `INSERT OR ${op} INTO instances (name, seen, destroyed, last_sync)
         SELECT name, seen, destroyed, last_sync FROM imported.instances`,
      );
      conn.exec(
        `INSERT OR ${op} INTO sessions
           (instance, id, title, agent, created, updated, messages, cost, tokens_in, tokens_out, synced, source_deleted)
         SELECT instance, id, title, agent, created, updated, messages, cost, tokens_in, tokens_out, synced, source_deleted
           FROM imported.sessions`,
      );
      // The AFTER INSERT trigger here keeps messages_fts in step; the virtual
      // table itself is never copied.
      conn.exec(
        `INSERT OR ${op} INTO messages (instance, session, id, type, time, text, raw)
         SELECT instance, session, id, type, time, text, raw FROM imported.messages`,
      );
      conn.exec("COMMIT");
    } catch (err) {
      try {
        conn.exec("ROLLBACK");
      } catch {}
      throw err;
    }
    return counts;
  } finally {
    try {
      conn.exec("DETACH DATABASE imported");
    } catch {}
  }
}
