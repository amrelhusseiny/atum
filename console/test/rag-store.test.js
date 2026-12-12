// The memory store on disk: put, read, list, delete, search and stats, on a
// real SQLite file in a temp directory.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  chunksForSearch,
  closeRag,
  deleteDocument,
  exactDocuments,
  getDocument,
  getDocuments,
  getVersion,
  listDocuments,
  literalScan,
  openRag,
  putDocument,
  stats,
} from "../lib/rag-store.js";
import { DatabaseSync } from "node:sqlite";
import { cosine, MAX_VERSIONS, rank } from "../lib/rag.js";

// A deterministic fake embedding: a vector whose first component says which
// word it contains, so ranking is predictable without a network.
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

function fresh() {
  const dir = mkdtempSync(join(tmpdir(), "rag-test-"));
  const path = join(dir, "rag.db");
  openRag(path);
  return {
    path,
    done() {
      closeRag();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("a put stores a document and its chunks, and reads back", async () => {
  const t = fresh();
  try {
    const result = await putDocument(
      { id: "deploy", text: "Deploy the console with make deploy.", title: "Deploy", tags: ["docs", "ops"], source: "handbook" },
      { embed: fakeEmbed, dimensions: 64 },
    );
    assert.equal(result.id, "deploy");
    assert.equal(result.chunks, 1);
    assert.equal(result.embedded, 1);
    assert.equal(result.dimensions, 64);

    const doc = getDocument("deploy");
    assert.equal(doc.title, "Deploy");
    assert.deepEqual(doc.tags, ["docs", "ops"]);
    assert.equal(doc.source, "handbook");
    assert.ok(doc.text.includes("make deploy"));
    assert.equal(doc.versions.length, 0, "a first write has nothing to version");
    assert.equal(getDocument("nope"), null);
  } finally {
    t.done();
  }
});

test("a re-put of unchanged text makes no embedding call", async () => {
  // The whole point: an agent re-saving a document must not cost an upstream
  // request, or the store is unusable.
  const t = fresh();
  try {
    let calls = 0;
    const embed = (texts) => {
      calls += 1;
      return fakeEmbed(texts);
    };
    await putDocument({ id: "a", text: "same text", tags: [] }, { embed, dimensions: 64 });
    assert.equal(calls, 1);
    const again = await putDocument({ id: "a", text: "same text", tags: [] }, { embed, dimensions: 64 });
    assert.equal(calls, 1, "unchanged text must not re-embed");
    assert.equal(again.embedded, 0);
    assert.equal(again.reused, 1);
    assert.equal(again.unchanged, true, "an identical re-put changes nothing");
    // And it must not add a version: a list of identical copies is noise.
    assert.equal(getDocument("a").versions.length, 0, "an unchanged re-put must not version");
    // The subtle one: an unchanged re-put must keep the vector it reused. If it
    // writes the text back with a null vector, the document still reads and
    // still lists, but nothing can find it ever again.
    assert.equal(stats().embeddedChunks, 1, "an unchanged re-put must keep the vector");
    const rows = [...chunksForSearch()];
    assert.ok(rows[0].embedding, "the reused chunk must still hold a vector");
    assert.equal(rank(rows, fakeEmbed(["same text"])[0], { limit: 1 })[0].documentId, "a");
    // An edit does embed.
    await putDocument({ id: "a", text: "same text, edited", tags: [] }, { embed, dimensions: 64 });
    assert.equal(calls, 2);
  } finally {
    t.done();
  }
});

test("an overwrite keeps the previous version, recoverable", async () => {
  const t = fresh();
  try {
    await putDocument({ id: "n", text: "first version", title: "v1", tags: ["x"] }, { embed: fakeEmbed, dimensions: 64 });
    await putDocument({ id: "n", text: "second version", title: "v2", tags: ["x"] }, { embed: fakeEmbed, dimensions: 64 });
    const doc = getDocument("n");
    assert.equal(doc.text, "second version");
    assert.equal(doc.versions.length, 1, "one change means one kept version");
    const old = getVersion("n", doc.versions[0].version);
    assert.equal(old.text, "first version", "the overwritten text is still there");
    assert.equal(old.title, "v1");
    assert.equal(getVersion("n", 99), null);
  } finally {
    t.done();
  }
});

test("long text becomes several chunks, all stored", async () => {
  const t = fresh();
  try {
    const text = "A sentence about the deployment decision. ".repeat(120);
    const r = await putDocument({ id: "long", text }, { embed: fakeEmbed, dimensions: 64 });
    assert.ok(r.chunks > 1, "long text must split into chunks");
    assert.equal(r.embedded, r.chunks);
    assert.equal(stats().chunks, r.chunks);
  } finally {
    t.done();
  }
});

test("search ranks the related document first, and filters by tag", async () => {
  const t = fresh();
  try {
    await putDocument({ id: "deploy", text: "make deploy ships the console", tags: ["ops"] }, { embed: fakeEmbed, dimensions: 64 });
    await putDocument({ id: "css", text: "dark mode uses a black page", tags: ["design"] }, { embed: fakeEmbed, dimensions: 64 });

    const rows = [...chunksForSearch()];
    assert.equal(rows.length, 2);
    const query = fakeEmbed(["deploy the console"])[0];
    const hits = rank(rows, query, { limit: 5 });
    assert.equal(hits[0].documentId, "deploy", "the related document must rank first");

    // The tag filter narrows before the vectors are scored.
    const onlyDesign = [...chunksForSearch({ tags: ["design"] })];
    assert.deepEqual(onlyDesign.map((r) => r.documentId), ["css"]);
    // A tag that matches nothing yields nothing rather than everything.
    assert.deepEqual([...chunksForSearch({ tags: ["nope"] })], []);
  } finally {
    t.done();
  }
});

test("a tag matches a whole tag, not a prefix inside another", async () => {
  const t = fresh();
  try {
    await putDocument({ id: "a", text: "x", tags: ["api"] }, { embed: fakeEmbed, dimensions: 64 });
    await putDocument({ id: "b", text: "y", tags: ["graphqlapi"] }, { embed: fakeEmbed, dimensions: 64 });
    // Stored comma-separated, so a LIKE on "api" would wrongly match graphqlapi.
    assert.deepEqual(listDocuments({ tag: "api" }).map((d) => d.id), ["a"]);
  } finally {
    t.done();
  }
});

test("list pages, and delete is real", async () => {
  const t = fresh();
  try {
    for (const id of ["a", "b", "c"]) {
      await putDocument({ id, text: `text ${id}`, tags: ["t"] }, { embed: fakeEmbed, dimensions: 64 });
    }
    assert.equal(listDocuments().length, 3);
    assert.equal(listDocuments({ limit: 2 }).length, 2);
    assert.equal(listDocuments({ limit: 2, offset: 2 }).length, 1);

    assert.deepEqual(deleteDocument("b"), { id: "b", deleted: true });
    assert.equal(getDocument("b"), null);
    assert.equal(listDocuments().length, 2);
    // The chunks go with it, so a deleted document cannot still be found.
    assert.deepEqual([...chunksForSearch()].map((r) => r.documentId).sort(), ["a", "c"]);
    assert.deepEqual(deleteDocument("b"), { id: "b", deleted: false });
  } finally {
    t.done();
  }
});

test("an empty document is refused, and a provider that misanswers throws", async () => {
  const t = fresh();
  try {
    await assert.rejects(
      () => putDocument({ id: "e", text: "   " }, { embed: fakeEmbed, dimensions: 64 }),
      (e) => e.status === 400,
    );
    // A provider returning the wrong number of vectors must fail, not store
    // nulls. This text is long enough to split, and the fake returns one vector
    // for all of it.
    const long = "A sentence that repeats to make several chunks. ".repeat(120);
    await assert.rejects(
      () => putDocument({ id: "m", text: long }, { embed: () => [[1, 2]], dimensions: 2 }),
      /returned 1 vectors for \d+ chunks/,
    );
    // Nothing was written by the failed put beyond the document row, and no
    // chunk holds a null embedding.
    assert.equal(stats().chunks, 0);
  } finally {
    t.done();
  }
});

test("stats count documents, chunks, bytes and the last write", async () => {
  const t = fresh();
  try {
    assert.equal(stats().documents, 0);
    await putDocument({ id: "s", text: "hello world", tags: [] }, { embed: fakeEmbed, dimensions: 64 });
    const s = stats();
    assert.equal(s.documents, 1);
    assert.equal(s.chunks, 1);
    assert.equal(s.embeddedChunks, 1);
    assert.ok(s.bytes > 0);
    assert.match(s.lastWrite, /^\d{4}-\d{2}-\d{2}T/);
  } finally {
    t.done();
  }
});

test("the store reopens on the same file and keeps its data", async () => {
  const t = fresh();
  try {
    await putDocument({ id: "keep", text: "persisted across a reopen", tags: [] }, { embed: fakeEmbed, dimensions: 64 });
    closeRag();
    openRag(t.path);
    const doc = getDocument("keep");
    assert.ok(doc, "the document survived the reopen");
    assert.ok(doc.text.includes("persisted"));
    // And the vector is still usable for a search.
    const rows = [...chunksForSearch()];
    assert.equal(rows.length, 1);
    assert.ok(cosine(rows[0].embedding, rows[0].embedding) > 0.99);
  } finally {
    t.done();
  }
});

test("a tag filter matches any of the tags by default, and every tag when asked", async () => {
  const t = fresh();
  try {
    await putDocument({ id: "both", text: "carries docs and ops", tags: ["docs", "ops"] }, { embed: fakeEmbed, dimensions: 64 });
    await putDocument({ id: "docs-only", text: "carries docs", tags: ["docs"] }, { embed: fakeEmbed, dimensions: 64 });
    await putDocument({ id: "ops-only", text: "carries ops", tags: ["ops"] }, { embed: fakeEmbed, dimensions: 64 });

    const ids = (opts) => [...chunksForSearch(opts)].map((r) => r.documentId).sort();
    // The default is the reading a caller means: "docs or decisions".
    assert.deepEqual(ids({ tags: ["docs", "ops"] }), ["both", "docs-only", "ops-only"]);
    // Requiring all of them is the narrowing operation, asked for explicitly.
    assert.deepEqual(ids({ tags: ["docs", "ops"], anyTag: false }), ["both"]);
    // A single tag is the same either way.
    assert.deepEqual(ids({ tags: ["ops"], anyTag: false }), ["both", "ops-only"]);
  } finally {
    t.done();
  }
});

test("a tag filter matches the tag exactly, never a LIKE wildcard", async () => {
  const t = fresh();
  try {
    // Both of these are legal tags; without escaping, "_" is a single-character
    // wildcard, so ?tag=a_b would match both, and % would match everything.
    await putDocument({ id: "under", text: "tagged with an underscore", tags: ["a_b"] }, { embed: fakeEmbed, dimensions: 64 });
    await putDocument({ id: "cross", text: "tagged with a cross", tags: ["aXb"] }, { embed: fakeEmbed, dimensions: 64 });

    const byTag = (tag) => listDocuments({ tag }).map((d) => d.id);
    assert.deepEqual(byTag("a_b"), ["under"], "the exact tag, not a wildcard for aXb");
    assert.deepEqual(byTag("aXb"), ["cross"]);
    assert.deepEqual(byTag("%"), [], "a percent is a literal, not a match-all");
    assert.deepEqual(byTag("_"), [], "an underscore is a literal, not a any-single-char");
    // And the search filter escapes the same way.
    const ids = (opts) => [...chunksForSearch(opts)].map((r) => r.documentId).sort();
    assert.deepEqual(ids({ tags: ["a_b"] }), ["under"]);
  } finally {
    t.done();
  }
});

test("a document whose vector is missing is healed by the next put", async () => {
  const t = fresh();
  try {
    let calls = 0;
    const embed = (texts) => {
      calls += 1;
      return fakeEmbed(texts);
    };
    await putDocument({ id: "hollow", text: "the vector under this text will vanish", tags: [] }, { embed, dimensions: 64 });
    // Simulate the row an older build could leave: same text and hash, no
    // vector. The document still reads; search cannot find it.
    openRag().prepare("UPDATE chunks SET embedding = NULL").run();
    assert.equal(stats().embeddedChunks, 0);

    // The natural repair is putting the same text again - and it must work,
    // not be swallowed by the "unchanged text costs nothing" path.
    const result = await putDocument({ id: "hollow", text: "the vector under this text will vanish", tags: [] }, { embed, dimensions: 64 });
    assert.equal(result.embedded, 1, "the missing vector must be re-embedded");
    assert.equal(stats().embeddedChunks, 1, "the document is searchable again");
    const rows = [...chunksForSearch()];
    assert.ok(rows[0].embedding, "the healed chunk holds a vector");
    assert.equal(calls, 2, "the first put plus the repair, nothing more");
  } finally {
    t.done();
  }
});

test("version history is capped at MAX_VERSIONS", async () => {
  const t = fresh();
  try {
    // MAX_VERSIONS plus a few more edits: the count must stop at the cap, and
    // what is kept must be the newest, not the first ones ever written.
    for (let i = 0; i < MAX_VERSIONS + 5; i += 1) {
      await putDocument({ id: "churn", text: `revision ${i}`, tags: [] }, { embed: fakeEmbed, dimensions: 64 });
    }
    const doc = getDocument("churn");
    assert.equal(doc.versions.length, MAX_VERSIONS, "history stops at the cap");
    assert.equal(doc.text, `revision ${MAX_VERSIONS + 4}`);
    // The oldest kept copy is the newest dropped plus one: nothing recent is
    // lost, only what fell off the end.
    assert.equal(getVersion("churn", doc.versions[MAX_VERSIONS - 1].version).text, "revision 4");
    assert.equal(getVersion("churn", doc.versions[0].version).text, `revision ${MAX_VERSIONS + 3}`);
    assert.equal(getVersion("churn", 1), null, "the very first copy is gone");
    // And the history is visible in the stats, so the panel can show it.
    assert.equal(stats().versions, MAX_VERSIONS);
    assert.ok(stats().versionBytes > 0);
  } finally {
    t.done();
  }
});

test("a first write is version 1, and the current version reads back", async () => {
  const t = fresh();
  try {
    const first = await putDocument({ id: "v", text: "one", tags: [] }, { embed: fakeEmbed, dimensions: 64 });
    assert.equal(first.version, 1);
    assert.equal(first.archived, null);
    assert.equal(getDocument("v").version, 1);
    const current = getVersion("v", 1);
    assert.equal(current.current, true, "the current number resolves too");
    assert.equal(current.text, "one");

    const second = await putDocument({ id: "v", text: "two", tags: [] }, { embed: fakeEmbed, dimensions: 64 });
    assert.equal(second.version, 2);
    assert.equal(second.archived, 1, "the replaced copy is archived under version 1");
    assert.equal(getVersion("v", 1).current, false);
    assert.equal(getVersion("v", 1).text, "one");
    assert.equal(getVersion("v", 2).text, "two");

    // An unchanged re-put neither increments nor archives.
    const again = await putDocument({ id: "v", text: "two", tags: [] }, { embed: fakeEmbed, dimensions: 64 });
    assert.equal(again.version, 2);
    assert.equal(again.archived, null);
    assert.equal(again.unchanged, true);
  } finally {
    t.done();
  }
});

test("ifVersion is optimistic concurrency: 0 creates, N replaces", async () => {
  const t = fresh();
  try {
    const created = await putDocument(
      { id: "c", text: "first", ifVersion: 0 },
      { embed: fakeEmbed, dimensions: 64 },
    );
    assert.equal(created.version, 1);
    await assert.rejects(
      () => putDocument({ id: "c", text: "again", ifVersion: 0 }, { embed: fakeEmbed, dimensions: 64 }),
      (e) => e.status === 409 && e.code === "version_conflict" && e.expected === 0 && e.actual === 1,
    );
    const replaced = await putDocument(
      { id: "c", text: "second", ifVersion: 1 },
      { embed: fakeEmbed, dimensions: 64 },
    );
    assert.equal(replaced.version, 2);
    await assert.rejects(
      () => putDocument({ id: "c", text: "stale", ifVersion: 1 }, { embed: fakeEmbed, dimensions: 64 }),
      (e) => e.status === 409 && e.expected === 1 && e.actual === 2,
    );
    // The stale write did not move the document.
    assert.equal(getDocument("c").text, "second");
    assert.equal(getDocument("c").version, 2);
  } finally {
    t.done();
  }
});

test("a batch read returns the asked-for order and names what is missing", async () => {
  const t = fresh();
  try {
    for (const id of ["a", "b", "c"]) {
      await putDocument({ id, text: `text ${id}`, tags: [] }, { embed: fakeEmbed, dimensions: 64 });
    }
    const found = getDocuments(["c", "missing", "a", "c"]);
    assert.deepEqual(found.documents.map((d) => d.id), ["c", "a"]);
    assert.deepEqual(found.missing, ["missing"]);
    assert.ok(found.documents[0].text.includes("text c"), "a batch read carries full text");
  } finally {
    t.done();
  }
});

test("a literal scan finds an identifier without a vector", async () => {
  const t = fresh();
  try {
    await putDocument(
      { id: "schema", text: "The constant is RAG_SCHEMA_VERSION and it is 2.", title: "RAG_SCHEMA_VERSION notes", tags: ["docs"] },
      { embed: fakeEmbed, dimensions: 64 },
    );
    await putDocument({ id: "other", text: "nothing relevant here" }, { embed: fakeEmbed, dimensions: 64 });

    const hits = literalScan({ term: "RAG_SCHEMA_VERSION" });
    assert.deepEqual(hits.map((h) => h.id), ["schema"]);
    assert.equal(hits[0].scoreKind, "literal");
    assert.equal(hits[0].exact, true, "the title is the term itself");
    assert.ok(hits[0].matches.length >= 1);
    assert.equal(hits[0].matches[0].text.slice(hits[0].matches[0].start, hits[0].matches[0].end), "RAG_SCHEMA_VERSION");
    // Case-sensitive is opt-in, and the default found the mixed-case text.
    assert.deepEqual(literalScan({ term: "RAG_SCHEMA_VERSION", caseSensitive: true }).map((h) => h.id), ["schema"]);
    assert.deepEqual(literalScan({ term: "rag_schema_version", caseSensitive: true }), []);
    // Exact id lookup is the same signal by a cheaper path, and it still
    // honours the tag filter: an exact title is not permission to ignore it.
    assert.deepEqual(exactDocuments({ term: "schema" }).map((d) => d.id), ["schema"]);
    assert.deepEqual(exactDocuments({ term: "schema", tags: ["docs"] }).map((d) => d.id), ["schema"]);
    assert.deepEqual(exactDocuments({ term: "schema", tags: ["ops"] }), []);
  } finally {
    t.done();
  }
});

test("scopes narrow reads, and a put cannot move a document between them", async () => {
  const t = fresh();
  try {
    await putDocument({ id: "team", text: "team secret", scope: "team-a" }, { embed: fakeEmbed, dimensions: 64 });
    await putDocument({ id: "shared", text: "shared note", scope: "shared" }, { embed: fakeEmbed, dimensions: 64 });

    assert.deepEqual(listDocuments({ scope: "team-a" }).map((d) => d.id), ["team"]);
    assert.deepEqual(listDocuments({ scope: "shared" }).map((d) => d.id), ["shared"]);
    assert.equal(listDocuments({ scope: "*" }).length, 2);
    assert.deepEqual([...chunksForSearch({ scope: "team-a" })].map((r) => r.documentId), ["team"]);
    assert.deepEqual(literalScan({ term: "note", scope: "shared" }).map((d) => d.id), ["shared"]);

    // Omitting scope on an update keeps the document where it was.
    const kept = await putDocument({ id: "team", text: "team secret v2" }, { embed: fakeEmbed, dimensions: 64 });
    assert.equal(kept.scope, "team-a");
    await assert.rejects(
      () => putDocument({ id: "team", text: "moved", scope: "team-b" }, { embed: fakeEmbed, dimensions: 64 }),
      (e) => e.status === 409 && e.code === "scope_conflict",
    );
    assert.deepEqual(stats().scopes.map((s) => s.scope), ["shared", "team-a"]);
  } finally {
    t.done();
  }
});

test("a near-identical document is reported, never merged", async () => {
  const t = fresh();
  try {
    await putDocument({ id: "original", text: "the deployment takes five seconds", tags: ["ops"] }, { embed: fakeEmbed, dimensions: 64 });
    const copy = await putDocument(
      { id: "copy", text: "the deployment takes five seconds", tags: ["ops"] },
      { embed: fakeEmbed, dimensions: 64 },
    );
    assert.equal(copy.similarTo.length, 1);
    assert.equal(copy.similarTo[0].id, "original");
    assert.ok(copy.similarTo[0].score >= 0.95);
    // Both documents still exist: the warning did not fold them together.
    assert.ok(getDocument("original"));
    assert.ok(getDocument("copy"));
    // A different scope is a different corpus, and does not warn.
    const elsewhere = await putDocument(
      { id: "other", text: "the deployment takes five seconds", scope: "team-a" },
      { embed: fakeEmbed, dimensions: 64 },
    );
    assert.deepEqual(elsewhere.similarTo, []);
  } finally {
    t.done();
  }
});

test("a schema-1 store migrates in place and keeps its documents", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rag-migrate-"));
  const path = join(dir, "rag.db");
  try {
    // A v1 file: no scope, no version, one archived copy.
    const old = new DatabaseSync(path);
    old.exec(`
      CREATE TABLE documents (id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '',
        source TEXT NOT NULL DEFAULT '', text TEXT NOT NULL, hash TEXT NOT NULL,
        dimensions INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, updated INTEGER NOT NULL);
      CREATE TABLE chunks (document_id TEXT NOT NULL, ordinal INTEGER NOT NULL, text TEXT NOT NULL,
        hash TEXT NOT NULL, embedding BLOB, PRIMARY KEY (document_id, ordinal));
      CREATE TABLE document_versions (document_id TEXT NOT NULL, version INTEGER NOT NULL,
        title TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT '',
        text TEXT NOT NULL, written INTEGER NOT NULL, PRIMARY KEY (document_id, version));
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO documents VALUES ('old', 'Old', '', '', 'current text', 'h', 0, 1, 2);
      INSERT INTO document_versions VALUES ('old', 1, 'Old', '', '', 'first text', 1);
      PRAGMA user_version = 1;
    `);
    old.close();

    openRag(path);
    const doc = getDocument("old");
    assert.equal(doc.text, "current text");
    assert.equal(doc.scope, "shared", "a pre-scope document is shared");
    assert.equal(doc.version, 2, "version is one past the newest archived copy");
    assert.equal(getVersion("old", 1).text, "first text");
    assert.equal(openRag(path).prepare("PRAGMA user_version").get().user_version, 2);
  } finally {
    closeRag();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a write that loses the race is re-read and refused, not applied", async () => {
  const t = fresh();
  try {
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    let calls = 0;
    const slow = async (texts) => {
      calls += 1;
      // The first put pauses inside the embedding request, after it has read
      // the absent row but before it opens the write transaction.
      if (calls === 1) await gate;
      return fakeEmbed(texts);
    };

    const losing = putDocument({ id: "race", text: "from a", ifVersion: 0 }, { embed: slow, dimensions: 64 });
    // The winning write lands while the first is still embedding.
    const winner = await putDocument(
      { id: "race", text: "from b", ifVersion: 0 },
      { embed: fakeEmbed, dimensions: 64 },
    );
    assert.equal(winner.version, 1);
    release();

    await assert.rejects(
      losing,
      (e) => e.status === 409 && e.code === "version_conflict",
      "the stale create must not overwrite the winner",
    );
    assert.equal(getDocument("race").text, "from b");
    assert.equal(getDocument("race").version, 1);
  } finally {
    t.done();
  }
});
