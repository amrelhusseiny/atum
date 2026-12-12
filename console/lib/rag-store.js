// rag-store.js - memory, on disk.
//
// One SQLite file with documents, their chunks and the chunk vectors. Flat, with
// tags, as agreed: an id space and a tag list, no collection layer.
//
// The file lives on a volume in the console pod, not in an instance, because the
// memory outlives any one sandbox. It is deliberately its own file, separate
// from session history - a bad write here must never be able to damage that.
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import {
  DEFAULT_SCOPE,
  MAX_VERSIONS,
  chunkText,
  contentHash,
  chunkPlan,
  cosine,
  literalMatches,
  packVector,
  unpackVector,
} from "./rag.js";

export const RAG_DB = process.env.RAG_DB || "/var/lib/opencode-console/rag.db";

// The memory schema's counter. 1 added `meta` (the model and dimensions that
// produced the vectors); a backup records them so an import can refuse vectors
// that were made by a different embedder instead of silently ranking nonsense.
// 2 added a current `version` to documents and a `scope` namespace label.
export const RAG_SCHEMA_VERSION = 2;

// A duplicate is a warning, not a refusal: the threshold is high enough that
// only near-identical documents trip it, and the caller decides what to do.
export const DUPLICATE_SCORE = Number(process.env.RAG_DUPLICATE_SCORE || 0.95);

const SCHEMA = `
CREATE TABLE IF NOT EXISTS documents (
  id           TEXT PRIMARY KEY,
  title        TEXT NOT NULL DEFAULT '',
  tags         TEXT NOT NULL DEFAULT '',
  source       TEXT NOT NULL DEFAULT '',
  text         TEXT NOT NULL,
  hash         TEXT NOT NULL,
  dimensions   INTEGER NOT NULL DEFAULT 0,
  -- The namespace a document lives in. Ids stay unique across the whole store,
  -- so this narrows reads and labels writes; it is not a second primary key.
  scope        TEXT NOT NULL DEFAULT 'shared',
  -- The current version number. 1 on the first write; every change increments
  -- it, and the copy being replaced is archived under the number it held.
  version      INTEGER NOT NULL DEFAULT 1,
  created      INTEGER NOT NULL,
  updated      INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS chunks (
  document_id  TEXT NOT NULL,
  ordinal      INTEGER NOT NULL,
  text         TEXT NOT NULL,
  hash         TEXT NOT NULL,
  embedding    BLOB,
  PRIMARY KEY (document_id, ordinal),
  FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS chunks_document ON chunks(document_id);
-- An append-only copy of each version, so an overwrite is recoverable. Writes
-- are unrestricted (any token may write any document), which makes this the
-- difference between "I overwrote the wrong doc" being annoying and being loss.
CREATE TABLE IF NOT EXISTS document_versions (
  document_id  TEXT NOT NULL,
  version      INTEGER NOT NULL,
  title        TEXT NOT NULL DEFAULT '',
  tags         TEXT NOT NULL DEFAULT '',
  source       TEXT NOT NULL DEFAULT '',
  text         TEXT NOT NULL,
  written      INTEGER NOT NULL,
  PRIMARY KEY (document_id, version)
);
-- What made these vectors. The provider and model are not assumptions an
-- import can make: 4096 floats from one model and 4096 from another are both
-- 16 KiB and both useless together.
CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

// Tag filters are LIKE patterns, and a tag may legitimately contain "_" (the
// tag charset allows it), so the wildcards are escaped and the ESCAPE clause
// says so. Without this, ?tag=a_b also matched aXb, and ?tag=% matched
// everything - a filter that silently means "no filter".
const escapeLike = (tag) => String(tag).replace(/[\\%_]/g, "\\$&");

// The WHERE fragment both tag filters share. `anyTag` true joins the clauses
// with OR (any of the tags matches), false with AND (all of them required).
// Both tables are aliased `d` so one builder serves documents and joins alike.
function tagWhere(tags, anyTag) {
  if (!tags.length) return { sql: "", args: [] };
  const clauses = tags.map(() => `(',' || d.tags || ',') LIKE ? ESCAPE '\\'`);
  return {
    sql: `(${clauses.join(anyTag ? " OR " : " AND ")})`,
    args: tags.map((tag) => `%,${escapeLike(tag)},%`),
  };
}

// A scope of "*" is the read-everything filter; any other value is one
// namespace. Writes never use this: a document belongs in exactly one scope.
function scopeWhere(scope) {
  if (!scope || scope === "*") return { sql: "", args: [] };
  return { sql: "d.scope = ?", args: [scope] };
}

// Both filters are ANDed, because "tagged ops" and "in this namespace" are
// independent narrowings.
function documentWhere({ tags = [], anyTag = true, scope = "*" } = {}) {
  const clauses = [];
  const args = [];
  const tag = tagWhere(tags, anyTag);
  if (tag.sql) {
    clauses.push(tag.sql);
    args.push(...tag.args);
  }
  const ns = scopeWhere(scope);
  if (ns.sql) {
    clauses.push(ns.sql);
    args.push(...ns.args);
  }
  return { sql: clauses.length ? `WHERE ${clauses.join(" AND ")}` : "", args };
}

// v1 -> v2 in place. A document's current version is 1 plus the newest archived
// copy it already holds, which is exactly how the old writer numbered them.
function migrate(conn) {
  const columns = (table) =>
    conn.prepare(`PRAGMA table_info(${table})`).all().map((row) => String(row.name));
  const documentColumns = columns("documents");
  if (!documentColumns.includes("scope")) {
    conn.exec("ALTER TABLE documents ADD COLUMN scope TEXT NOT NULL DEFAULT 'shared'");
  }
  if (!documentColumns.includes("version")) {
    conn.exec("ALTER TABLE documents ADD COLUMN version INTEGER NOT NULL DEFAULT 1");
    conn.exec(
      `UPDATE documents SET version = 1 + COALESCE(
         (SELECT MAX(v.version) FROM document_versions v WHERE v.document_id = documents.id), 0)`,
    );
  }
}

let db = null;
let dbPath = "";
// The path this process is using. Set by openRag, so a later call with no
// argument reuses it instead of reopening the default.
let currentPath = "";

export function openRag(path) {
  const target = path || currentPath || RAG_DB;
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
  // WAL: a read (search) must not block a write (put) and vice versa.
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA synchronous = NORMAL");
  db.exec("PRAGMA foreign_keys = ON");
  // A snapshot or an import can overlap a search or a put. Waiting a few
  // seconds is better than a 500 for "database is locked".
  db.exec("PRAGMA busy_timeout = 5000");
  db.exec(SCHEMA);
  // The schema is additive, but `CREATE TABLE IF NOT EXISTS` cannot add a
  // column to a table that already exists. A v1 store therefore gets its two
  // new columns here, not by recreating anything: the text and vectors are the
  // only copy a user has.
  migrate(db);
  // The index depends on the column migrate() may have just added, so it is
  // created after the schema pass, never inside it.
  db.exec("CREATE INDEX IF NOT EXISTS documents_scope ON documents(scope)");
  // The schema is additive: every table above is created if missing, so an
  // older file only needs the counter moved forward.
  const version = Number(db.prepare("PRAGMA user_version").get()?.user_version || 0);
  if (version < RAG_SCHEMA_VERSION) {
    db.exec(`PRAGMA user_version = ${RAG_SCHEMA_VERSION}`);
  }
  dbPath = target;
  currentPath = target;
  return db;
}

export function closeRag() {
  if (!db) return;
  try {
    db.close();
  } catch {
    // already closed
  }
  db = null;
  dbPath = "";
}

// The file this process is actually using, default included. A backup worker
// opens the same path, so it must not assume RAG_DB when a test or an embedder
// opened a different one.
export function ragPath() {
  return currentPath || RAG_DB;
}

function now() {
  return Date.now();
}

const tagsToText = (tags) => (tags || []).join(",");
const textToTags = (text) => (text ? String(text).split(",").filter(Boolean) : []);

const WRITE_ATTEMPTS = 4;

function ragConflict(message, details) {
  return Object.assign(new Error(message), { status: 409, ...details });
}

// Optimistic concurrency: the caller states which version it read. 0 means "I
// expect no document yet"; a missing ifVersion keeps last-writer-wins.
function checkPrecondition(prev, ifVersion) {
  if (ifVersion === undefined) return;
  const actual = prev ? Number(prev.version) || 0 : 0;
  if (actual !== ifVersion) {
    throw ragConflict(
      ifVersion === 0
        ? `document '${prev?.id}' already exists at version ${actual}; ifVersion 0 asks for a create`
        : `document '${prev?.id}' is at version ${actual}, not ${ifVersion}`,
      { code: "version_conflict", expected: ifVersion, actual },
    );
  }
}

function readCurrent(conn, id) {
  return conn
    .prepare(
      "SELECT id, text, title, tags, source, hash, dimensions, scope, version, created FROM documents WHERE id = ?",
    )
    .get(id);
}

// Vectors a put just produced or reused, for duplicate detection.
function planVectors(plan) {
  const vectors = [];
  for (const item of plan) {
    const vector = item.vector
      ? (item.vector instanceof Float32Array ? item.vector : Float32Array.from(item.vector))
      : unpackVector(item.packed || item.reuse);
    if (vector) vectors.push(vector);
  }
  return vectors;
}

/**
 * Documents already in this scope that are nearly identical to the one being
 * written. A warning, never a merge: the caller owns the decision, and silently
 * folding two documents together would destroy one of them at the moment it was
 * most likely to be a mistake.
 */
function nearDuplicates(conn, { id, scope, vectors, limit = 3 }) {
  if (!vectors.length) return [];
  const best = new Map();
  const rows = conn
    .prepare(
      `SELECT c.document_id, c.embedding, d.title
       FROM chunks c JOIN documents d ON d.id = c.document_id
       WHERE c.document_id <> ? AND d.scope = ?`,
    )
    .iterate(id, scope);
  for (const row of rows) {
    const other = unpackVector(row.embedding);
    if (!other) continue;
    let score = 0;
    for (const vector of vectors) {
      const value = cosine(vector, other);
      if (value > score) score = value;
    }
    const entry = best.get(row.document_id);
    if (!entry || score > entry.score) {
      best.set(row.document_id, { id: row.document_id, title: row.title || "", scope, score });
    }
  }
  return [...best.values()]
    .filter((entry) => entry.score >= DUPLICATE_SCORE)
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .slice(0, limit)
    .map((entry) => ({ ...entry, score: Number(entry.score.toFixed(4)) }));
}

/**
 * Upsert a document.
 *
 * `embed(texts)` returns one vector per input, in order, and is injected so the
 * store stays testable without a network. It is only called for the chunks whose
 * text actually changed - a re-put of identical text makes no upstream request.
 *
 * The row is read from the database outside a transaction, but the write only
 * happens after `BEGIN IMMEDIATE` re-reads it: if another writer got there
 * first, the plan is discarded and made again. That is what makes the version
 * check honest without holding a write lock across the embedding request.
 */
export async function putDocument(
  { id, text, title, tags, source, scope, ifVersion },
  { embed, dimensions },
) {
  const conn = openRag();
  const at = now();
  const chunks = chunkText(text);
  if (!chunks.length) {
    throw Object.assign(new Error("the document had no text to store"), { status: 400 });
  }

  for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt += 1) {
    const prev = readCurrent(conn, id);
    checkPrecondition(prev, ifVersion);
    // A document keeps its scope. Changing it would make the namespace a
    // suggestion rather than a label, so an explicit different scope is a
    // conflict, not a move.
    if (prev && scope && scope !== prev.scope) {
      throw ragConflict(
        `document '${id}' is in scope '${prev.scope}'; a put cannot move it to '${scope}'`,
        { code: "scope_conflict", expected: prev.scope, actual: scope },
      );
    }
    const targetScope = prev ? prev.scope : scope || DEFAULT_SCOPE;
    // Source and scope are content too: a re-put that only changes where a
    // document claims to come from is a change, and must not be a no-op.
    const hash = contentHash(
      `${title}\u0000${tagsToText(tags)}\u0000${source}\u0000${targetScope}\u0000${text}`,
    );

    const existing = conn
      .prepare("SELECT ordinal, text, hash, embedding FROM chunks WHERE document_id = ?")
      .all(id);
    const plan = chunkPlan(
      existing.map((r) => ({ ordinal: r.ordinal, hash: r.hash, embedding: r.embedding })),
      chunks,
    );
    const toEmbed = plan.filter((p) => p.needsEmbed).map((p) => p.text);
    const fresh = toEmbed.length && embed ? await embed(toEmbed) : [];

    if (toEmbed.length && fresh.length !== toEmbed.length) {
      throw new Error(
        `the embedding provider returned ${fresh.length} vectors for ${toEmbed.length} chunks`,
      );
    }
    // Reusing a chunk means reusing both its text and its vector. Getting this
    // half-right is worse than not doing it at all: the row is replaced with the
    // same text and a null vector, so the document still reads back but has
    // silently stopped being searchable, and the stats say embeddedChunks: 0.
    let cursor = 0;
    for (const item of plan) {
      if (item.needsEmbed) {
        item.vector = fresh[cursor];
        cursor += 1;
      } else {
        item.packed = item.reuse || null;
      }
    }

    // A re-put of identical content is a no-op, including for history: a
    // version whose text is the same as the current one is noise that makes the
    // version list useless for finding "what did this used to say".
    const unchanged = Boolean(prev && prev.hash === hash);
    let dims = Number(dimensions) || 0;
    if (!dims) {
      const any = plan.find((p) => p.vector);
      dims = any?.vector?.length || Number(prev?.dimensions) || 0;
    }

    conn.exec("BEGIN IMMEDIATE");
    try {
      const current = readCurrent(conn, id);
      // Another writer changed the row while the vectors were being made. The
      // plan was based on the old chunks, so it cannot be applied: start again.
      if (
        (current?.hash ?? null) !== (prev?.hash ?? null) ||
        (current?.version ?? 0) !== (prev?.version ?? 0)
      ) {
        conn.exec("ROLLBACK");
        continue;
      }
      checkPrecondition(current, ifVersion);

      const nextVersion = prev ? (unchanged ? prev.version : prev.version + 1) : 1;

      if (prev && !unchanged) {
        // Keep the copy we are about to overwrite, under the number it held.
        conn
          .prepare(
            `INSERT INTO document_versions (document_id, version, title, tags, source, text, written)
             VALUES (?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(document_id, version) DO UPDATE SET
               title = excluded.title, tags = excluded.tags, source = excluded.source,
               text = excluded.text, written = excluded.written`,
          )
          .run(id, prev.version, prev.title || "", prev.tags || "", prev.source || "", prev.text || "", at);
        // History is useful, not sacred: keep the newest MAX_VERSIONS and let
        // the oldest go, or a document an agent re-saves on a loop grows the
        // volume without any counter showing it.
        conn
          .prepare("DELETE FROM document_versions WHERE document_id = ? AND version < ?")
          .run(id, nextVersion - MAX_VERSIONS);
        conn.prepare("DELETE FROM chunks WHERE document_id = ?").run(id);
      }

      conn
        .prepare(
          `INSERT INTO documents (id, title, tags, source, text, hash, dimensions, scope, version, created, updated)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             title = excluded.title, tags = excluded.tags, source = excluded.source,
             text = excluded.text, hash = excluded.hash, dimensions = excluded.dimensions,
             scope = excluded.scope, version = excluded.version, updated = excluded.updated`,
        )
        .run(
          id,
          title || "",
          tagsToText(tags),
          source || "",
          text,
          hash,
          dims,
          targetScope,
          nextVersion,
          prev?.created || at,
          at,
        );

      const insert = conn.prepare(
        "INSERT OR REPLACE INTO chunks (document_id, ordinal, text, hash, embedding) VALUES (?, ?, ?, ?, ?)",
      );
      for (const item of plan) {
        // A new vector is packed now; a reused one arrives already packed.
        const packed = item.packed ?? (item.vector ? packVector(item.vector) : null);
        insert.run(id, item.ordinal, item.text, item.hash, packed);
      }

      conn.exec("COMMIT");

      // A near-duplicate is a warning attached to this put. It is computed
      // after the commit so the new document cannot match itself, and it never
      // changes what was written.
      const similarTo = nearDuplicates(conn, {
        id,
        scope: targetScope,
        vectors: planVectors(plan),
      });

      return {
        id,
        scope: targetScope,
        version: nextVersion,
        // The version the replaced text now lives under, if there was one.
        archived: prev && !unchanged ? prev.version : null,
        chunks: plan.length,
        embedded: toEmbed.length,
        reused: plan.length - toEmbed.length,
        dimensions: dims,
        unchanged,
        similarTo,
      };
    } catch (err) {
      try {
        conn.exec("ROLLBACK");
      } catch {
        // already rolled back
      }
      throw err;
    }
  }

  throw ragConflict(
    "the document changed repeatedly while it was being written; read it and try again",
    { code: "write_conflict" },
  );
}

function documentFromRow(doc, versions = []) {
  return {
    id: doc.id,
    title: doc.title,
    tags: textToTags(doc.tags),
    source: doc.source,
    scope: doc.scope || DEFAULT_SCOPE,
    // The current number, separate from the archived copies below: a first
    // write is version 1 with no history, which is not the same as "no
    // version".
    version: Number(doc.version) || 1,
    text: doc.text,
    dimensions: doc.dimensions,
    created: new Date(doc.created).toISOString(),
    updated: new Date(doc.updated).toISOString(),
    versions,
  };
}

function versionsFor(conn, id) {
  return conn
    .prepare("SELECT version, written FROM document_versions WHERE document_id = ? ORDER BY version DESC")
    .all(id)
    .map((v) => ({ version: v.version, written: new Date(v.written).toISOString() }));
}

export function getDocument(id) {
  const conn = openRag();
  const doc = conn.prepare("SELECT * FROM documents WHERE id = ?").get(id);
  if (!doc) return null;
  return documentFromRow(doc, versionsFor(conn, id));
}

/**
 * Read several documents in one call, in the order the ids were given.
 * Missing ids are reported rather than dropped, so a caller can tell "not
 * there" from "not asked for".
 */
export function getDocuments(ids) {
  const conn = openRag();
  const wanted = [...new Set(ids)];
  if (!wanted.length) return { documents: [], missing: [] };
  const marks = wanted.map(() => "?").join(",");
  const rows = conn
    .prepare(`SELECT * FROM documents WHERE id IN (${marks})`)
    .all(...wanted);
  const versions = conn
    .prepare(
      `SELECT document_id, version, written FROM document_versions
       WHERE document_id IN (${marks}) ORDER BY version DESC`,
    )
    .all(...wanted);
  const history = new Map();
  for (const row of versions) {
    const list = history.get(row.document_id) || [];
    list.push({ version: row.version, written: new Date(row.written).toISOString() });
    history.set(row.document_id, list);
  }
  const byId = new Map(rows.map((row) => [row.id, documentFromRow(row, history.get(row.id) || [])]));
  return {
    documents: wanted.filter((id) => byId.has(id)).map((id) => byId.get(id)),
    missing: wanted.filter((id) => !byId.has(id)),
  };
}

/**
 * Read one version. An archived copy is any number below the current one; the
 * current number resolves too, so a caller holding a version list does not
 * have to special-case the newest row.
 */
export function getVersion(id, version) {
  const conn = openRag();
  const n = Number(version);
  const row = conn
    .prepare("SELECT * FROM document_versions WHERE document_id = ? AND version = ?")
    .get(id, n);
  if (row) {
    return {
      id: row.document_id,
      version: row.version,
      current: false,
      title: row.title,
      tags: textToTags(row.tags),
      source: row.source,
      scope: conn.prepare("SELECT scope FROM documents WHERE id = ?").get(id)?.scope || DEFAULT_SCOPE,
      text: row.text,
      written: new Date(row.written).toISOString(),
    };
  }
  const doc = conn.prepare("SELECT * FROM documents WHERE id = ?").get(id);
  if (!doc || (Number(doc.version) || 1) !== n) return null;
  return {
    id: doc.id,
    version: Number(doc.version) || 1,
    current: true,
    title: doc.title,
    tags: textToTags(doc.tags),
    source: doc.source,
    scope: doc.scope || DEFAULT_SCOPE,
    text: doc.text,
    written: new Date(doc.updated).toISOString(),
  };
}

export function listDocuments({ tag, scope = "*", limit = 50, offset = 0 } = {}) {
  const conn = openRag();
  const size = Math.min(Math.max(Number(limit) || 50, 1), 200);
  const from = Math.max(Number(offset) || 0, 0);
  // One builder builds the filter, so a tag cannot be a wildcard here and a
  // literal there, and a scope cannot be ignored on one read path only.
  const where = documentWhere({ tags: tag ? [String(tag).trim().toLowerCase()] : [], anyTag: true, scope });
  const rows = conn
    .prepare(
      `SELECT d.id, d.title, d.tags, d.source, d.scope, d.version, d.updated, d.dimensions
       FROM documents d
       ${where.sql}
       ORDER BY d.updated DESC LIMIT ? OFFSET ?`,
    )
    .all(...where.args, size, from);
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    tags: textToTags(r.tags),
    source: r.source,
    scope: r.scope || DEFAULT_SCOPE,
    version: Number(r.version) || 1,
    dimensions: r.dimensions,
    updated: new Date(r.updated).toISOString(),
  }));
}

export function deleteDocument(id) {
  const conn = openRag();
  const exists = conn.prepare("SELECT 1 AS x FROM documents WHERE id = ?").get(id);
  if (!exists) return { id, deleted: false };
  // The cascade removes the chunks; the versions go too, because a delete is a
  // delete - keeping the text would make the verb a lie.
  conn.exec("BEGIN");
  try {
    conn.prepare("DELETE FROM chunks WHERE document_id = ?").run(id);
    conn.prepare("DELETE FROM document_versions WHERE document_id = ?").run(id);
    conn.prepare("DELETE FROM documents WHERE id = ?").run(id);
    conn.exec("COMMIT");
  } catch (err) {
    try {
      conn.exec("ROLLBACK");
    } catch {}
    throw err;
  }
  return { id, deleted: true };
}

/**
 * Every chunk, narrowed by tag before the vectors are read, one row at a time.
 *
 * A generator on purpose: `iterate()` streams rows out of SQLite, and the
 * consumer (rank) keeps only what survives scoring, so peak memory is one row
 * plus the matches - not the store. Held in one array instead, 4096-dimension
 * vectors are 16 KiB each and a store that filled its 2 Gi claim would be
 * gigabytes of them in a pod budgeted for a fraction of that.
 */
export function* chunksForSearch({ tags = [], anyTag = true, scope = "*" } = {}) {
  const conn = openRag();
  const where = documentWhere({ tags, anyTag, scope });
  const sql = `SELECT c.document_id, c.ordinal, c.text, c.embedding, d.title, d.tags, d.source, d.scope, d.version
               FROM chunks c JOIN documents d ON d.id = c.document_id
               ${where.sql}`;
  for (const r of conn.prepare(sql).iterate(...where.args)) {
    yield {
      documentId: r.document_id,
      ordinal: r.ordinal,
      text: r.text,
      title: r.title,
      tags: textToTags(r.tags),
      source: r.source,
      scope: r.scope || DEFAULT_SCOPE,
      version: Number(r.version) || 1,
      embedding: unpackVector(r.embedding),
    };
  }
}

/**
 * Every document whose id, title or any chunk contains `term` literally.
 *
 * This is the correction vectors cannot make: an embedding of `RAG_SCHEMA_VERSION`
 * is close to an embedding of every other identifier-shaped sentence, but a
 * caller who types the identifier wants that identifier. The scan is bounded by
 * the same tag and scope filters as search, and returns offsets and snippets so
 * a result can be read without fetching the whole document.
 */
export function literalScan({
  term,
  tags = [],
  anyTag = true,
  scope = "*",
  caseSensitive = false,
  context = 80,
  limit = 20,
} = {}) {
  const conn = openRag();
  const where = documentWhere({ tags, anyTag, scope });
  const clauses = [];
  const args = [];
  if (where.sql) {
    clauses.push(where.sql.replace(/^WHERE /, ""));
    args.push(...where.args);
  }
  const one = caseSensitive ? "instr(%s, ?) > 0" : "instr(lower(%s), lower(?)) > 0";
  clauses.push(
    `(${one.replace("%s", "d.id")} OR ${one.replace("%s", "d.title")} OR EXISTS (
       SELECT 1 FROM chunks c WHERE c.document_id = d.id AND ${one.replace("%s", "c.text")}))`,
  );
  args.push(term, term, term);
  // Exact id/title matches sort before newer substring hits, so the one answer
  // a caller meant is not cut off by the limit.
  const exact = caseSensitive ? "(d.id = ? OR d.title = ?)" : "(lower(d.id) = lower(?) OR lower(d.title) = lower(?))";
  const rows = conn
    .prepare(
      `SELECT d.id, d.title, d.tags, d.source, d.scope, d.version, d.updated
       FROM documents d WHERE ${clauses.join(" AND ")}
       ORDER BY ${exact} DESC, d.updated DESC LIMIT ?`,
    )
    .all(...args, term, term, Math.min(Math.max(Number(limit) || 20, 1), 50));

  const results = [];
  for (const doc of rows) {
    const idHits = literalMatches(doc.id, term, { caseSensitive, context, max: 1 });
    const titleHits = literalMatches(doc.title || "", term, { caseSensitive, context, max: 1 });
    const matches = [];
    for (const chunk of conn
      .prepare("SELECT ordinal, text FROM chunks WHERE document_id = ? ORDER BY ordinal")
      .all(doc.id)) {
      for (const hit of literalMatches(chunk.text, term, { caseSensitive, context, max: 3 })) {
        matches.push({ ordinal: chunk.ordinal, text: chunk.text, ...hit });
      }
    }
    const isExact = idHits.length > 0 || titleHits.length > 0;
    results.push({
      id: doc.id,
      title: doc.title,
      tags: textToTags(doc.tags),
      source: doc.source,
      scope: doc.scope || DEFAULT_SCOPE,
      version: Number(doc.version) || 1,
      exact: isExact,
      idMatch: idHits.length > 0,
      titleMatch: titleHits.length > 0,
      // A hit count, not a probability. The response marks it `literal` so it
      // is never compared with a cosine as if the two shared a scale.
      score: (isExact ? 100 : 0) + (titleHits.length ? 10 : 0) + matches.length,
      scoreKind: "literal",
      matches,
    });
  }
  return results.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
}

/**
 * Documents whose id or title is the term itself. This is the strongest signal
 * a search can get, and it is cheap: two indexed lookups, not a vector scan.
 */
export function exactDocuments({ term, tags = [], anyTag = true, scope = "*", limit = 10 } = {}) {
  const conn = openRag();
  const where = documentWhere({ tags, anyTag, scope });
  const clauses = where.sql ? `${where.sql.replace(/^WHERE /, "")} AND ` : "";
  const rows = conn
    .prepare(
      `SELECT d.id, d.title, d.tags, d.source, d.scope, d.version, d.updated
       FROM documents d WHERE ${clauses}(lower(d.id) = lower(?) OR lower(d.title) = lower(?))
       ORDER BY d.updated DESC LIMIT ?`,
    )
    .all(...where.args, term, term, Math.min(Math.max(Number(limit) || 10, 1), 50));
  return rows.map((doc) => ({
    id: doc.id,
    title: doc.title,
    tags: textToTags(doc.tags),
    source: doc.source,
    scope: doc.scope || DEFAULT_SCOPE,
    version: Number(doc.version) || 1,
    exact: true,
    scoreKind: "exact",
    matches: [],
  }));
}

// Counts without the text-size scan `stats()` does for the panel. An export's
// audit line only needs these, and a COUNT on the primary-key index is much
// cheaper than summing every document and version's text.
export function counts() {
  const conn = openRag();
  const d = conn.prepare("SELECT COUNT(*) AS n FROM documents").get();
  const c = conn.prepare("SELECT COUNT(*) AS n FROM chunks").get();
  return { documents: Number(d?.n || 0), chunks: Number(c?.n || 0) };
}

export function stats() {
  const conn = openRag();
  // LENGTH(text) counts characters; casting to a BLOB makes it bytes, which is
  // what the panel says it is showing.
  const d = conn
    .prepare("SELECT COUNT(*) AS n, COALESCE(SUM(LENGTH(CAST(text AS BLOB))), 0) AS bytes FROM documents")
    .get();
  const c = conn.prepare("SELECT COUNT(*) AS n, COUNT(embedding) AS embedded FROM chunks").get();
  const v = conn
    .prepare("SELECT COUNT(*) AS n, COALESCE(SUM(LENGTH(CAST(text AS BLOB))), 0) AS bytes FROM document_versions")
    .get();
  const last = conn.prepare("SELECT MAX(updated) AS t FROM documents").get();
  const versioned = conn.prepare("SELECT COUNT(*) AS n FROM documents WHERE version > 1").get();
  const scopes = conn
    .prepare("SELECT scope, COUNT(*) AS n FROM documents GROUP BY scope ORDER BY scope")
    .all()
    .map((row) => ({ scope: row.scope || DEFAULT_SCOPE, documents: Number(row.n) || 0 }));
  return {
    documents: d?.n || 0,
    chunks: c?.n || 0,
    embeddedChunks: c?.embedded || 0,
    bytes: d?.bytes || 0,
    versions: v?.n || 0,
    versionBytes: v?.bytes || 0,
    // How many current documents have history, as distinct from how many
    // archived snapshots exist. The panel can show both without explaining
    // one number as the other.
    versionedDocuments: Number(versioned?.n) || 0,
    scopes,
    lastWrite: last?.t ? new Date(last.t).toISOString() : "",
  };
}

// --- backup and restore ------------------------------------------------------

function writeMeta(conn, entries) {
  const stmt = conn.prepare(
    "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  );
  conn.exec("BEGIN");
  try {
    for (const [key, value] of Object.entries(entries || {})) {
      stmt.run(String(key), String(value ?? ""));
    }
    conn.exec("COMMIT");
  } catch (err) {
    try {
      conn.exec("ROLLBACK");
    } catch {}
    throw err;
  }
}

export function setRagMeta(entries) {
  writeMeta(openRag(), entries);
}

/**
 * Write the meta table of a snapshot file, not the live store. Export is a
 * read: it should not change the database it is reading from.
 */
export function writeRagMetaAt(path, entries) {
  const conn = new DatabaseSync(path);
  try {
    writeMeta(conn, entries);
  } finally {
    conn.close();
  }
}

export function ragMeta() {
  const conn = openRag();
  return Object.fromEntries(conn.prepare("SELECT key, value FROM meta").all().map((r) => [r.key, r.value]));
}

/**
 * A consistent copy of the live store, while it is open and WAL is active.
 * `VACUUM INTO` is SQLite's own snapshot: it reads one transaction and writes
 * a compact database, so a copy of `rag.db` alone would not be enough.
 */
export function snapshotRag(path) {
  openRag().prepare("VACUUM INTO ?").run(path);
  return path;
}

/**
 * What an uploaded backup says about itself, read once for the import's
 * checks. A backup from before schema 1 has no `meta` table: that is not an
 * error, it just cannot claim a model.
 */
export function inspectRagBackup(path) {
  const conn = new DatabaseSync(path, { readOnly: true });
  try {
    let meta = {};
    try {
      meta = Object.fromEntries(conn.prepare("SELECT key, value FROM meta").all().map((r) => [r.key, r.value]));
    } catch {
      // no meta table - an older backup
    }
    const dimensions = conn
      .prepare("SELECT DISTINCT dimensions FROM documents WHERE dimensions > 0")
      .all()
      .map((r) => Number(r.dimensions))
      .filter((n) => Number.isFinite(n) && n > 0);
    const documents = Number(conn.prepare("SELECT COUNT(*) AS n FROM documents").get()?.n || 0);
    const chunks = Number(conn.prepare("SELECT COUNT(*) AS n FROM chunks").get()?.n || 0);
    const versions = Number(conn.prepare("SELECT COUNT(*) AS n FROM document_versions").get()?.n || 0);
    return { meta, dimensions, documents, chunks, versions };
  } finally {
    conn.close();
  }
}

/**
 * Refuse vectors the target console cannot compare with its own.
 *
 * 4096 floats from one model and 4096 from another are the same size and
 * useless together, so a restore into a console with a different provider,
 * model or dimension count is a stop, not a silent re-ranking. A legacy
 * backup with no meta cannot make a claim either way and is allowed; the
 * explicit `allowModelMismatch` is the operator's override.
 */
export function checkRagBackup(bag, { model, provider, dimensions, allowModelMismatch = false } = {}) {
  if (allowModelMismatch) return;
  const sourceModel = String(bag.meta.embedding_model || "");
  const sourceProvider = String(bag.meta.embedding_provider || "");
  if (sourceModel && sourceModel !== model) {
    throw Object.assign(
      new Error(
        `the backup was embedded with ${sourceModel}; this console uses ${model}. ` +
          "Its vectors are not comparable - restore it into a console with the same model, " +
          "or pass allowModelMismatch=1 and re-embed the text.",
      ),
      { status: 409, code: "model_mismatch" },
    );
  }
  if (sourceProvider && sourceProvider !== provider) {
    throw Object.assign(
      new Error(
        `the backup was embedded by '${sourceProvider}'; this console uses '${provider}'. ` +
          "Restore it with the same provider, or pass allowModelMismatch=1.",
      ),
      { status: 409, code: "model_mismatch" },
    );
  }
  if (bag.dimensions.some((d) => d !== dimensions)) {
    throw Object.assign(
      new Error(
        `the backup holds ${bag.dimensions.join(", ")}-dimension vectors; ` +
          `this console embeds ${dimensions}. Restore it where RAG_DIMENSIONS matches.`,
      ),
      { status: 409, code: "dimension_mismatch" },
    );
  }
}

/**
 * Copy documents, chunks and versions from an attached backup.
 *
 * `merge` keeps what is already here and adds only ids the store does not
 * have; `replace` lets the backup win for the ids it contains, but still does
 * not delete a document the backup never mentioned. Both are non-destructive
 * in that sense, which is what makes a restore safe on a working console.
 */
export function mergeRagFrom(path, { mode = "merge" } = {}) {
  if (mode !== "merge" && mode !== "replace") {
    throw Object.assign(new Error("mode must be merge or replace"), { status: 400 });
  }
  const conn = openRag();
  conn.prepare("ATTACH DATABASE ? AS imported").run(path);
  try {
    const importedColumns = conn
      .prepare("PRAGMA imported.table_info(documents)")
      .all()
      .map((row) => String(row.name));
    // A schema-1 backup has no scope or current version. It was written before
    // either existed, so every document in it is shared and its version is one
    // past the newest archived copy.
    const scopeExpr = importedColumns.includes("scope") ? "scope" : "'shared'";
    const versionExpr = importedColumns.includes("version")
      ? "version"
      : `1 + COALESCE((SELECT MAX(v.version) FROM imported.document_versions v
                      WHERE v.document_id = imported.documents.id), 0)`;
    const counts = {
      documents: Number(conn.prepare("SELECT COUNT(*) AS n FROM imported.documents").get()?.n || 0),
      chunks: Number(conn.prepare("SELECT COUNT(*) AS n FROM imported.chunks").get()?.n || 0),
      versions: Number(conn.prepare("SELECT COUNT(*) AS n FROM imported.document_versions").get()?.n || 0),
    };
    let added = counts.documents;
    conn.exec("BEGIN");
    try {
      if (mode === "replace") {
        conn.exec("DELETE FROM document_versions WHERE document_id IN (SELECT id FROM imported.documents)");
        conn.exec("DELETE FROM chunks WHERE document_id IN (SELECT id FROM imported.documents)");
        conn.exec("DELETE FROM documents WHERE id IN (SELECT id FROM imported.documents)");
        conn.exec(
          `INSERT INTO documents (id, title, tags, source, text, hash, dimensions, scope, version, created, updated)
           SELECT id, title, tags, source, text, hash, dimensions, ${scopeExpr}, ${versionExpr}, created, updated
           FROM imported.documents`,
        );
        // Filter by the parent table: a corrupt backup with orphan chunks
        // would otherwise hit the foreign key and turn a bad file into a 500.
        conn.exec(
          `INSERT INTO chunks (document_id, ordinal, text, hash, embedding)
           SELECT document_id, ordinal, text, hash, embedding FROM imported.chunks
           WHERE document_id IN (SELECT id FROM imported.documents)`,
        );
        conn.exec(
          `INSERT INTO document_versions (document_id, version, title, tags, source, text, written)
           SELECT document_id, version, title, tags, source, text, written FROM imported.document_versions
           WHERE document_id IN (SELECT id FROM imported.documents)`,
        );
      } else {
        conn.exec("CREATE TEMP TABLE IF NOT EXISTS incoming_ids (id TEXT PRIMARY KEY)");
        conn.exec("DELETE FROM incoming_ids");
        conn.exec(
          "INSERT INTO incoming_ids SELECT id FROM imported.documents WHERE id NOT IN (SELECT id FROM main.documents)",
        );
        added = Number(conn.prepare("SELECT COUNT(*) AS n FROM incoming_ids").get()?.n || 0);
        conn.exec(
          `INSERT INTO documents (id, title, tags, source, text, hash, dimensions, scope, version, created, updated)
           SELECT id, title, tags, source, text, hash, dimensions, ${scopeExpr}, ${versionExpr}, created, updated
           FROM imported.documents WHERE id IN (SELECT id FROM incoming_ids)`,
        );
        conn.exec(
          `INSERT INTO chunks (document_id, ordinal, text, hash, embedding)
           SELECT document_id, ordinal, text, hash, embedding
           FROM imported.chunks WHERE document_id IN (SELECT id FROM incoming_ids)`,
        );
        conn.exec(
          `INSERT INTO document_versions (document_id, version, title, tags, source, text, written)
           SELECT document_id, version, title, tags, source, text, written
           FROM imported.document_versions WHERE document_id IN (SELECT id FROM incoming_ids)`,
        );
        conn.exec("DROP TABLE incoming_ids");
      }
      conn.exec("COMMIT");
    } catch (err) {
      try {
        conn.exec("ROLLBACK");
      } catch {}
      throw err;
    }
    return { ...counts, added };
  } finally {
    try {
      conn.exec("DETACH DATABASE imported");
    } catch {}
  }
}
