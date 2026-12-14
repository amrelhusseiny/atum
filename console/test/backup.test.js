// Whole-store backup and restore. The stores are SQLite files on the console's
// volume; a backup is a `VACUUM INTO` snapshot, and an import is an ATTACHed
// copy. These tests exercise the round trip on real files, including the parts
// that are easy to lose: vectors, versions, FTS and the source_deleted mark.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable, Writable } from "node:stream";
import { DatabaseSync } from "node:sqlite";
import { gunzipSync, gzipSync } from "node:zlib";
import {
  inspectDb,
  receiveDb,
  runBackupJob,
  sendDb,
  stamp,
  tempPath,
  unlinkQuiet,
} from "../lib/backup.js";
import { runJob } from "../lib/backup-jobs.js";
import {
  chunksForSearch,
  closeRag,
  getDocument,
  inspectRagBackup,
  mergeRagFrom,
  openRag,
  putDocument,
  setRagMeta,
  snapshotRag,
} from "../lib/rag-store.js";
import {
  closeSessions,
  getMessages,
  getSession,
  markSourceDeleted,
  mergeSessionsFrom,
  openSessions,
  replaceMessages,
  searchMessages,
  snapshotSessions,
  upsertSeen,
  upsertSession,
} from "../lib/history-store.js";

// A fake embedder is enough: the backup cares that the bytes survive, not that
// the vectors mean anything.
function fakeEmbed(texts) {
  return texts.map((text) => {
    const v = new Array(64).fill(0);
    for (const word of String(text).toLowerCase().split(/\W+/)) {
      for (let i = 0; i < word.length; i += 1) {
        v[(word.charCodeAt(i) + i) % 64] += 1;
      }
    }
    const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
    return v.map((x) => x / norm);
  });
}

function scratch() {
  const dir = mkdtempSync(join(tmpdir(), "backup-test-"));
  return {
    dir,
    file: (name) => join(dir, name),
    done() {
      closeRag();
      closeSessions();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

async function put(connPath, id, text, tags = []) {
  openRag(connPath);
  return putDocument({ id, text, title: id, tags }, { embed: fakeEmbed, dimensions: 64 });
}

test("a memory snapshot carries documents, versions and the vectors", async () => {
  const t = scratch();
  try {
    await put(t.file("source.db"), "deploy", "deploy with make deploy", ["ops"]);
    await put(t.file("source.db"), "deploy", "deploy with make deploy, then wait", ["ops"]);
    setRagMeta({
      schema_version: 1,
      embedding_provider: "test",
      embedding_model: "fake-64",
      dimensions: 64,
    });
    snapshotRag(t.file("snap.db"));

    const bag = inspectRagBackup(t.file("snap.db"));
    assert.equal(bag.meta.embedding_model, "fake-64");
    assert.deepEqual(bag.dimensions, [64]);
    assert.equal(bag.documents, 1);
    assert.equal(bag.versions, 1);

    openRag(t.file("target.db"));
    const result = mergeRagFrom(t.file("snap.db"));
    assert.equal(result.added, 1);
    const doc = getDocument("deploy");
    assert.equal(doc.text, "deploy with make deploy, then wait");
    assert.equal(doc.versions.length, 1);
    const chunks = [...chunksForSearch()];
    assert.equal(chunks.length, 1);
    assert.equal(chunks[0].embedding.length, 64);
  } finally {
    t.done();
  }
});

test("merge keeps a local document; replace lets the snapshot win", async () => {
  const t = scratch();
  try {
    await put(t.file("source.db"), "same", "from the snapshot", ["snap"]);
    snapshotRag(t.file("snap.db"));
    await put(t.file("target.db"), "same", "already here", ["local"]);

    const merged = mergeRagFrom(t.file("snap.db"), { mode: "merge" });
    assert.equal(merged.added, 0);
    assert.equal(getDocument("same").text, "already here");

    const replaced = mergeRagFrom(t.file("snap.db"), { mode: "replace" });
    assert.equal(replaced.documents, 1);
    assert.equal(getDocument("same").text, "from the snapshot");
  } finally {
    t.done();
  }
});

test("a backup from a newer schema is refused, not half-read", () => {
  const t = scratch();
  try {
    openRag(t.file("future.db"));
    const conn = new DatabaseSync(t.file("future.db"));
    conn.exec("PRAGMA user_version = 9");
    conn.close();
    assert.throws(
      () => inspectDb(t.file("future.db"), { tables: ["documents"], maxVersion: 1 }),
      (err) => err.status === 409 && err.code === "schema_newer",
    );
    assert.throws(
      () => inspectDb(t.file("future.db"), { tables: ["no_such_table"], maxVersion: 9 }),
      (err) => err.status === 400 && err.code === "missing_table",
    );
  } finally {
    t.done();
  }
});

test("a corrupt backup is refused by the integrity check, not inspected as sound", () => {
  const t = scratch();
  try {
    const file = t.file("corrupt.db");
    const conn = new DatabaseSync(file);
    conn.exec("PRAGMA page_size = 512");
    conn.exec("CREATE TABLE documents (x TEXT)");
    conn.prepare("INSERT INTO documents VALUES (?)").run("A".repeat(400));
    conn.close();
    // Zero the leaf page's cell-pointer header: the file still opens as
    // SQLite, but PRAGMA integrity_check reports the corruption. That row,
    // not a thrown SQLite error, is what inspectDb must refuse on.
    const bytes = Buffer.from(readFileSync(file));
    bytes.fill(0, 512 + 3, 512 + 14);
    writeFileSync(file, bytes);
    assert.throws(
      () => inspectDb(file, { tables: ["documents"] }),
      (err) => err.status === 400 && err.code === "corrupt",
    );
  } finally {
    t.done();
  }
});

test("an upload is read raw or gunzipped, and a body over the cap is refused", async () => {
  const raw = Buffer.from("SQLite format 3\u0000a tiny pretend database");
  const plain = Readable.from([raw]);
  plain.headers = {};
  const got = await receiveDb(plain, { maxBytes: 1024 });
  try {
    assert.equal(got.gzip, false);
    assert.equal(readFileSync(got.path).toString(), raw.toString());
  } finally {
    unlinkQuiet(got.path);
  }

  const gz = gzipSync(raw);
  const zipped = Readable.from([gz]);
  zipped.headers = {};
  const packed = await receiveDb(zipped, { maxBytes: 1024 });
  try {
    assert.equal(packed.gzip, true);
    assert.equal(readFileSync(packed.path).toString(), raw.toString());
  } finally {
    unlinkQuiet(packed.path);
  }

  const big = Readable.from([Buffer.alloc(2048, 1)]);
  big.headers = {};
  await assert.rejects(
    receiveDb(big, { maxBytes: 16 }),
    (err) => err.status === 413 && err.code === "too_large",
  );

  // A file with the magic but not a valid stream is the uploader's mistake,
  // not a 500 from the decompressor.
  const broken = Readable.from([Buffer.from([0x1f, 0x8b, 0x08, 0x00, 0x00])]);
  broken.headers = {};
  await assert.rejects(
    receiveDb(broken, { maxBytes: 1024 }),
    (err) => err.status === 400 && err.code === "bad_gzip",
  );
});

test("the backup worker snapshots and restores, and a mismatch crosses the thread as 409", async () => {
  const t = scratch();
  try {
    await put(t.file("source.db"), "job", "job text", ["ops"]);
    const meta = {
      schema_version: 1,
      embedding_provider: "test",
      embedding_model: "fake-64",
      dimensions: 64,
    };

    // The direct job is the code the worker runs; the threaded one proves the
    // boundary carries results and typed errors.
    const direct = t.file("direct-snap.db");
    assert.equal(runJob({ kind: "rag-export", store: t.file("source.db"), dest: direct, meta }).path, direct);
    assert.equal(inspectRagBackup(direct).meta.embedding_model, "fake-64");

    const threaded = t.file("thread-snap.db");
    await runBackupJob({ kind: "rag-export", store: t.file("source.db"), dest: threaded, meta });
    const imported = await runBackupJob({
      kind: "rag-import",
      store: t.file("target.db"),
      upload: threaded,
      mode: "merge",
      model: "fake-64",
      provider: "test",
      dimensions: 64,
    });
    assert.equal(imported.result.added, 1);
    assert.equal(imported.source.model, "fake-64");
    openRag(t.file("target.db"));
    assert.equal(getDocument("job").text, "job text");

    const other = t.file("other-snap.db");
    await runBackupJob({
      kind: "rag-export",
      store: t.file("source.db"),
      dest: other,
      meta: { ...meta, embedding_model: "another-model" },
    });
    await assert.rejects(
      runBackupJob({
        kind: "rag-import",
        store: t.file("target2.db"),
        upload: other,
        mode: "merge",
        model: "fake-64",
        provider: "test",
        dimensions: 64,
      }),
      (err) => err.status === 409 && err.code === "model_mismatch",
    );

    // The archive's jobs are the same shape: a direct export and import, so
    // the code inside the worker is covered as well as the thread plumbing.
    openSessions(t.file("hist-source.db"));
    upsertSeen("demo", 1000);
    upsertSession("demo", {
      id: "ses_job",
      title: "Job",
      agent: "build",
      created: 1000,
      updated: 2000,
      messages: 1,
      cost: 0,
      tokensIn: 0,
      tokensOut: 0,
    });
    replaceMessages("demo", "ses_job", [
      { id: "m1", type: "user", time: 1000, text: "job history", raw: "" },
    ]);
    closeSessions();
    const histSnap = t.file("hist-snap.db");
    assert.equal(
      runJob({ kind: "history-export", store: t.file("hist-source.db"), dest: histSnap }).path,
      histSnap,
    );
    const histIn = runJob({
      kind: "history-import",
      store: t.file("hist-target.db"),
      upload: histSnap,
      mode: "merge",
    });
    assert.equal(histIn.result.sessions, 1);
    openSessions(t.file("hist-target.db"));
    assert.equal(getMessages("demo", "ses_job").data[0].text, "job history");
  } finally {
    t.done();
  }
});

test("an export streams a gzip attachment and removes the temp file", async () => {
  const file = tempPath("send-test", "db");
  writeFileSync(file, Buffer.from("a sqlite file, honest"));
  const chunks = [];
  let head = null;
  const res = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(chunk);
      callback();
    },
  });
  res.writeHead = (status, headers) => {
    head = { status, headers };
  };
  res.req = { method: "GET" };
  await sendDb(res, file, "store.db.gz");
  const body = Buffer.concat(chunks);
  assert.equal(head.status, 200);
  assert.match(head.headers["content-type"], /application\/gzip/);
  assert.equal(head.headers["content-disposition"], 'attachment; filename="store.db.gz"');
  assert.equal(body[0], 0x1f);
  assert.equal(body[1], 0x8b);
  assert.equal(gunzipSync(body).toString(), "a sqlite file, honest");
  assert.equal(existsSync(file), false);
  assert.equal(stamp(new Date("2026-11-30T12:34:56.789Z")), "20261130-123456Z");
});

test("a history snapshot restores sessions, messages and the search index", () => {
  const t = scratch();
  try {
    openSessions(t.file("source.db"));
    upsertSeen("demo", 1000);
    upsertSession("demo", {
      id: "ses_1",
      title: "Deploy notes",
      agent: "build",
      created: 1000,
      updated: 2000,
      messages: 2,
      cost: 0,
      tokensIn: 3,
      tokensOut: 4,
    });
    replaceMessages("demo", "ses_1", [
      { id: "m1", type: "user", time: 1000, text: "how do I deploy with make", raw: "" },
      { id: "m2", type: "assistant", time: 2000, text: "run make deploy", raw: "" },
    ]);
    markSourceDeleted("demo");
    snapshotSessions(t.file("snap.db"));
    closeSessions();

    openSessions(t.file("target.db"));
    const result = mergeSessionsFrom(t.file("snap.db"));
    assert.equal(result.sessions, 1);
    assert.equal(result.messages, 2);
    assert.equal(getSession("demo", "ses_1").sourceDeleted, true);
    assert.equal(getMessages("demo", "ses_1").data.length, 2);
    // The FTS trigger followed the INSERT, so search works on the restored rows.
    const found = searchMessages("make");
    assert.equal(found.total, 2);
    assert.equal(found.results[0].instance, "demo");
  } finally {
    t.done();
  }
});

test("merge keeps a local message; replace lets the snapshot win", () => {
  const t = scratch();
  try {
    openSessions(t.file("source.db"));
    upsertSeen("demo", 1000);
    upsertSession("demo", {
      id: "ses_1",
      title: "From snapshot",
      agent: "build",
      created: 1000,
      updated: 2000,
      messages: 1,
      cost: 0,
      tokensIn: 0,
      tokensOut: 0,
    });
    replaceMessages("demo", "ses_1", [
      { id: "m1", type: "user", time: 1000, text: "snapshot text", raw: "" },
    ]);
    snapshotSessions(t.file("snap.db"));
    closeSessions();

    openSessions(t.file("target.db"));
    upsertSeen("demo", 1000);
    upsertSession("demo", {
      id: "ses_1",
      title: "Local",
      agent: "build",
      created: 1000,
      updated: 3000,
      messages: 1,
      cost: 0,
      tokensIn: 0,
      tokensOut: 0,
    });
    replaceMessages("demo", "ses_1", [
      { id: "m1", type: "user", time: 3000, text: "local text", raw: "" },
    ]);

    mergeSessionsFrom(t.file("snap.db"), { mode: "merge" });
    assert.equal(getSession("demo", "ses_1").title, "Local");
    assert.equal(getMessages("demo", "ses_1").data[0].text, "local text");

    mergeSessionsFrom(t.file("snap.db"), { mode: "replace" });
    assert.equal(getSession("demo", "ses_1").title, "From snapshot");
    assert.equal(getMessages("demo", "ses_1").data[0].text, "snapshot text");
  } finally {
    t.done();
  }
});
