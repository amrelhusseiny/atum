// The memory HTTP surface: search modes, literal scan, batch reads and the
// conditional put, exercised through the same handler both mounts use.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeRag, openRag } from "../lib/rag-store.js";
import { ragRoutes } from "../lib/rag-routes.js";

// 4096 dimensions because the route passes the configured size through; the
// values are deterministic so ranking is predictable without a network.
function fakeEmbed(texts) {
  return texts.map((text) => {
    const v = new Array(4096).fill(0);
    for (const word of String(text).toLowerCase().split(/\W+/)) {
      if (!word) continue;
      v[word.charCodeAt(0) % 4096] += 1;
      v[(word.length * 7) % 4096] += 1;
    }
    const norm = Math.sqrt(v.reduce((sum, x) => sum + x * x, 0)) || 1;
    return v.map((x) => x / norm);
  });
}

function fresh() {
  const dir = mkdtempSync(join(tmpdir(), "rag-routes-"));
  openRag(join(dir, "rag.db"));
  return {
    done() {
      closeRag();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

function request(method, body) {
  return {
    method,
    headers: {},
    async *[Symbol.asyncIterator]() {
      if (body !== undefined) yield Buffer.from(JSON.stringify(body));
    },
  };
}

async function call(method, rest, { body, query = "", embed = fakeEmbed } = {}) {
  const req = request(method, body);
  const res = {
    req,
    status: 0,
    headers: null,
    body: null,
    writeHead(status, headers) {
      this.status = status;
      this.headers = headers;
    },
    end(buffer) {
      this.body = buffer && buffer.length ? JSON.parse(buffer.toString("utf8")) : null;
    },
  };
  const answered = await ragRoutes(
    req,
    res,
    new URL(`http://example.test/api/v1/rag${rest}${query}`),
    rest,
    { actor: { name: "test" }, embed },
  );
  assert.notEqual(answered, false, `${method} ${rest} should be handled`);
  return res;
}

test("a conditional put creates, then refuses a stale version", async () => {
  const t = fresh();
  try {
    const first = await call("PUT", "/documents/notes", {
      body: { text: "first text", title: "Notes", scope: "team-a", ifVersion: 0 },
    });
    assert.equal(first.status, 200);
    assert.equal(first.body.version, 1);
    assert.equal(first.body.scope, "team-a");

    // The same precondition on an existing document is a 409 the route throws,
    // so the server's error envelope can report it on both mounts.
    await assert.rejects(
      () => call("PUT", "/documents/notes", { body: { text: "again", ifVersion: 0 } }),
      (e) => e.status === 409 && e.code === "version_conflict",
    );

    const second = await call("PUT", "/documents/notes", {
      body: { text: "second text", ifVersion: 1 },
    });
    assert.equal(second.body.version, 2);
    assert.equal(second.body.archived, 1);

    const current = await call("GET", "/documents/notes/versions/2");
    assert.equal(current.body.current, true);
    assert.equal(current.body.text, "second text");
  } finally {
    t.done();
  }
});

test("hybrid search puts an exact title first, labels its score and reports margin", async () => {
  const t = fresh();
  try {
    await call("PUT", "/documents/rag_schema_version", {
      body: { text: "the constant is defined here", title: "RAG_SCHEMA_VERSION" },
    });
    await call("PUT", "/documents/unrelated", {
      body: { text: "the constant is defined here", title: "Something else" },
    });

    const found = await call("POST", "/search", {
      body: { query: "RAG_SCHEMA_VERSION", mode: "hybrid" },
    });
    assert.equal(found.status, 200);
    assert.equal(found.body.mode, "hybrid");
    assert.equal(found.body.scoreKind, "rrf");
    assert.equal(found.body.results[0].id, "rag_schema_version");
    assert.equal(found.body.results[0].exact, true);
    assert.equal(found.body.results[0].scoreKind, "rrf");
    assert.ok(found.body.results[0].ranks.length >= 1);
    // The response names the scale and the gap instead of calibrating them.
    assert.equal(typeof found.body.margin, "number");
    assert.equal(typeof found.body.weak, "boolean");

    // A literal search makes no embedding request at all.
    let embedded = 0;
    const literal = await call("POST", "/search", {
      body: { query: "the constant", mode: "literal" },
      embed: (texts) => {
        embedded += 1;
        return fakeEmbed(texts);
      },
    });
    assert.equal(literal.body.scoreKind, "literal");
    assert.equal(literal.body.results.length, 2);
    assert.equal(embedded, 0, "literal mode must not call the embedder");
  } finally {
    t.done();
  }
});

test("scan returns offsets, and batch read returns full documents", async () => {
  const t = fresh();
  try {
    await call("PUT", "/documents/a", {
      body: { text: "one RAG_SCHEMA_VERSION two", title: "A", scope: "team-a" },
    });
    await call("PUT", "/documents/b", {
      body: { text: "nothing", title: "B", scope: "team-a" },
    });

    const scan = await call("POST", "/scan", {
      body: { term: "rag_schema_version", scope: "team-a" },
    });
    assert.deepEqual(scan.body.results.map((r) => r.id), ["a"]);
    assert.equal(scan.body.results[0].matches[0].start, 4);
    assert.match(scan.body.results[0].matches[0].snippet, /RAG_SCHEMA_VERSION/);

    const batch = await call("POST", "/documents/batch", {
      body: { ids: ["b", "missing", "a"] },
    });
    assert.deepEqual(batch.body.documents.map((d) => d.id), ["b", "a"]);
    assert.deepEqual(batch.body.missing, ["missing"]);
    assert.equal(batch.body.documents[0].text, "nothing");
    assert.equal(batch.body.documents[0].scope, "team-a");
  } finally {
    t.done();
  }
});

test("a scope filter narrows search and a mismatched read is a 404", async () => {
  const t = fresh();
  try {
    await call("PUT", "/documents/team", { body: { text: "team note", scope: "team-a" } });
    await call("PUT", "/documents/shared", { body: { text: "shared note", scope: "shared" } });

    const all = await call("POST", "/search", { body: { query: "note", mode: "literal" } });
    assert.equal(all.body.results.length, 2);
    const team = await call("POST", "/search", {
      body: { query: "note", mode: "literal", scope: "team-a" },
    });
    assert.deepEqual(team.body.results.map((r) => r.id), ["team"]);

    // A direct read with the wrong namespace is a 404, not a document from
    // another namespace.
    await assert.rejects(
      () => call("GET", "/documents/team", { query: "?scope=shared" }),
      (err) => err.status === 404,
    );
  } finally {
    t.done();
  }
});
