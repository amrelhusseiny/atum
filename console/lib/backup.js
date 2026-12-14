// backup.js - moving a whole SQLite store in and out of the console.
//
// The two stores (memory and session history) are each one SQLite file on the
// console's volume. A backup is therefore a SQLite snapshot, not a JSON
// re-implementation: `VACUUM INTO` produces a consistent copy while the store
// is open (WAL included), and the copy is streamed out gzipped. An import is
// streamed to the pod's /tmp, inspected, and merged with SQL.
//
// Streaming is the point. A store is allowed to fill most of its 2 Gi claim;
// buffering it in the console process (budgeted at 1 Gi) would OOM the pod.
import { createReadStream, createWriteStream, statSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip, createGzip } from "node:zlib";
import { DatabaseSync } from "node:sqlite";
import { Worker } from "node:worker_threads";

// A store can fill its 2 Gi claim; a backup of it is at most that, plus a
// little for gzip headers. The environment override exists for a cluster that
// deliberately runs a bigger claim.
export const MAX_IMPORT_BYTES = Number(process.env.BACKUP_MAX_BYTES || 2 * 1024 ** 3);

function httpError(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

export function tempPath(prefix, ext) {
  return join(tmpdir(), `atum-${prefix}-${randomUUID()}.${ext}`);
}

export function unlinkQuiet(path) {
  if (!path) return;
  try {
    unlinkSync(path);
  } catch {
    // already gone, or never made
  }
}

function meter(max) {
  let total = 0;
  return new Transform({
    transform(chunk, _encoding, callback) {
      total += chunk.length;
      if (total > max) {
        callback(httpError(413, "too_large", `the backup is larger than ${max} bytes`));
        return;
      }
      callback(null, chunk);
    },
  });
}

/**
 * Look at the first bytes of a stream without consuming them.
 *
 * A gzip is identified by its magic, not by its filename or content type, and
 * the body is not buffered: the two bytes are read, put back, and the pipeline
 * that follows sees every byte exactly once. This is what lets an import write
 * straight to its destination instead of staging the compressed upload in a
 * second temp file first.
 */
async function readHead(stream, n) {
  const buffered = stream.read(n);
  if (buffered) {
    stream.unshift(buffered);
    return buffered;
  }
  if (stream.readableEnded) return Buffer.alloc(0);
  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (fn, value) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn(value);
    };
    const onReadable = () => {
      const chunk = stream.read(n);
      if (!chunk) return;
      stream.unshift(chunk);
      done(resolve, chunk);
    };
    const onEnd = () => done(resolve, Buffer.alloc(0));
    const onError = (err) => done(reject, err);
    const cleanup = () => {
      stream.off("readable", onReadable);
      stream.off("end", onEnd);
      stream.off("error", onError);
    };
    stream.on("readable", onReadable);
    stream.on("end", onEnd);
    stream.on("error", onError);
    // The stream may have ended or errored before the listeners were attached.
    if (stream.errored) return onError(stream.errored);
    if (stream.readableEnded) return onEnd();
    // The block may already be in the internal buffer but the event may have
    // fired before the listeners were attached.
    onReadable();
  });
}

/**
 * Stream an uploaded .db or .db.gz into a temp file, decompressing if needed.
 *
 * The compressed and decompressed sizes are both bounded: a small gzip can
 * expand without limit, and an import is an admin action, but not a reason to
 * fill the node's disk. Detection is done on the first two bytes, so a .gz is
 * decompressed straight into its destination - a 2 GiB incompressible upload
 * would otherwise need 2 GiB for the gzip and another 2 GiB for the database.
 */
export async function receiveDb(req, { maxBytes = MAX_IMPORT_BYTES } = {}) {
  const declared = Number(req.headers?.["content-length"] || 0);
  if (declared && declared > maxBytes + 1024 * 1024) {
    throw httpError(413, "too_large", `the upload is larger than ${maxBytes} bytes`);
  }
  const db = tempPath("import", "db");
  try {
    const head = await readHead(req, 2);
    const gzip = head.length >= 2 && head[0] === 0x1f && head[1] === 0x8b;
    if (gzip) {
      try {
        await pipeline(
          // A gzip of incompressible data can be a shade larger than the file
          // it holds, so the compressed stream gets a small allowance; the
          // decompressed stream is held to the real limit.
          req,
          meter(maxBytes + 1024 * 1024),
          createGunzip(),
          meter(maxBytes),
          createWriteStream(db, { mode: 0o600 }),
        );
      } catch (err) {
        if (err.status) throw err;
        if (err.code === "ENOSPC") {
          throw httpError(507, "no_space", "the console's temporary space is full");
        }
        throw httpError(400, "bad_gzip", "the upload is not a valid gzip file");
      }
    } else {
      await pipeline(req, meter(maxBytes), createWriteStream(db, { mode: 0o600 }));
    }
    const size = statSync(db).size;
    if (!size) throw httpError(400, "empty", "the upload was empty");
    return { path: db, gzip, bytes: size };
  } catch (err) {
    unlinkQuiet(db);
    if (err.status) throw err;
    if (err.code === "ENOSPC") {
      throw httpError(507, "no_space", "the console's temporary space is full");
    }
    throw err;
  }
}

/**
 * Stream a snapshot out as a gzipped attachment, then remove the temp file.
 *
 * The headers are committed before the stream starts, so a client that goes
 * away mid-download is not an error the request handler can still answer; the
 * cleanup is what matters.
 */
export async function sendDb(res, path, filename) {
  const head = res.req?.method === "HEAD";
  res.writeHead(200, {
    "content-type": "application/gzip",
    "content-disposition": `attachment; filename="${filename}"`,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  if (head) {
    res.end();
    unlinkQuiet(path);
    return;
  }
  try {
    await pipeline(createReadStream(path), createGzip({ level: 6 }), res);
  } catch (err) {
    // A broken pipe after the headers is the client's business. Anything
    // thrown before a byte was sent is still ours to report.
    if (!res.headersSent) throw err;
  } finally {
    unlinkQuiet(path);
  }
}

/**
 * Run a snapshot or a restore in a worker thread.
 *
 * `VACUUM INTO` and `PRAGMA integrity_check` are synchronous SQLite calls. On a
 * store that fills its 2 GiB claim they can hold the event loop for longer than
 * the liveness probe's patience, and a backup is not a reason to have the
 * console killed and restarted. The worker opens its own connection, does the
 * long work, and the HTTP loop keeps answering /livez and everything else.
 *
 * The store functions stay synchronous and directly testable; this is only the
 * thread boundary around them.
 */
export function runBackupJob(job) {
  if (!job || typeof job.kind !== "string") {
    throw new TypeError("a backup job needs a kind");
  }
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./backup-worker.js", import.meta.url), { workerData: job });
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      fn(value);
      worker.terminate().catch(() => {});
    };
    worker.once("message", (message) => {
      if (message?.ok) {
        finish(resolve, message.result);
        return;
      }
      const err = Object.assign(new Error(message?.error?.message || "the backup job failed"), {
        status: message?.error?.status || 0,
        code: message?.error?.code || "",
      });
      finish(reject, err);
    });
    worker.once("error", (err) => finish(reject, err));
    worker.once("exit", (code) => {
      if (settled) return;
      finish(reject, new Error(`the backup worker exited with code ${code}`));
    });
  });
}

/**
 * Check that a temp file is a SQLite database this console can read, with the
 * tables the store expects. `maxVersion` is the store's own schema version; a
 * backup from a newer console is refused rather than half-read.
 */
export function inspectDb(path, { tables = [], maxVersion = Number.POSITIVE_INFINITY } = {}) {
  let conn = null;
  try {
    // Read-only: inspecting an upload must not create a journal or take a
    // write lock on it. The job that later imports it opens it to write.
    conn = new DatabaseSync(path, { readOnly: true });
    const check = conn.prepare("PRAGMA integrity_check").get();
    if (String(check?.integrity_check || "").toLowerCase() !== "ok") {
      throw httpError(400, "corrupt", "the backup did not pass SQLite's integrity check");
    }
    const version = Number(conn.prepare("PRAGMA user_version").get()?.user_version || 0);
    if (version > maxVersion) {
      throw httpError(
        409,
        "schema_newer",
        `the backup is schema ${version}; this console reads up to ${maxVersion}`,
      );
    }
    const names = new Set(
      conn
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all()
        .map((row) => row.name),
    );
    for (const table of tables) {
      if (!names.has(table)) {
        throw httpError(400, "missing_table", `the backup has no '${table}' table`);
      }
    }
    return { version, tables: names };
  } catch (err) {
    if (err.status) throw err;
    // SQLite says "file is not a database" in its own words; the caller gets
    // the upload is wrong, not that the console broke.
    throw httpError(400, "not_sqlite", "the upload is not a SQLite database");
  } finally {
    try {
      conn?.close();
    } catch {}
  }
}

export function stamp(date = new Date()) {
  return date.toISOString().replace(/[-:]/g, "").replace(/\..+$/, "Z").replace("T", "-");
}
