// The memory store's rules: chunking, hashing, ranking and the embedding
// request shape. Pure, so none of this needs SQLite, a cluster or a network.
import test from "node:test";
import assert from "node:assert/strict";
import {
  CHUNK_OVERLAP,
  EMBED_BATCH,
  MAX_BATCH_READ,
  MAX_DOCUMENT_BYTES,
  MAX_VERSIONS,
  batchIdsArgs,
  chunkPlan,
  chunkText,
  contentHash,
  cosine,
  embeddingRequest,
  literalMatches,
  normaliseTags,
  packVector,
  parseEmbeddingResponse,
  putArgs,
  rank,
  readScope,
  rrfFuse,
  scanArgs,
  searchArgs,
  summarise,
  unpackVector,
  validDocId,
  weakness,
} from "../lib/rag.js";

test("a document id is a slug, and nothing else", () => {
  for (const ok of ["a", "deploy-notes", "v2.1_rc", "x".repeat(128)]) {
    assert.equal(validDocId(ok), true, ok);
  }
  for (const bad of ["", "UPPER", "-lead", "with space", "a/b", "a".repeat(129), null, undefined, 7]) {
    assert.equal(validDocId(bad), false, String(bad));
  }
});

test("short text is one chunk and empty text is none", () => {
  assert.deepEqual(chunkText("hello"), ["hello"]);
  assert.deepEqual(chunkText("   \n\n  "), []);
  assert.deepEqual(chunkText(""), []);
  assert.deepEqual(chunkText(null), []);
  // Windows line endings are normalised, so the hash is stable across platforms.
  assert.deepEqual(chunkText("a\r\nb"), ["a\nb"]);
});

test("long text splits, overlaps, and loses nothing", () => {
  const sentence = "This is one sentence about a deployment decision. ";
  const text = sentence.repeat(120); // ~6.4k chars, several chunks
  const chunks = chunkText(text);
  assert.ok(chunks.length > 1, "long text must split");
  // No chunk is absurdly large, and none is empty.
  for (const c of chunks) {
    assert.ok(c.length > 0);
    assert.ok(c.length <= 1300, `chunk too long: ${c.length}`);
  }
  // Overlap: consecutive chunks share text, so a fact on the boundary is found
  // from either side.
  assert.ok(chunks.length >= 2);
  const tail = chunks[0].slice(-50);
  assert.ok(chunks[1].includes(tail.slice(-20)), "consecutive chunks must overlap");
  // Every sentence survives somewhere: nothing is dropped between chunks.
  // The count is at least the original because chunks overlap on purpose, so a
  // sentence near a boundary appears in both - which is the point.
  const joined = chunks.join(" ");
  const seen = (joined.match(/deployment decision/g) || []).length;
  assert.ok(seen >= 120, `text was lost: ${seen} of 120 sentences survived`);
});

test("the split prefers a boundary over a hard cut", () => {
  // A paragraph break just past the floor should be where the chunk ends.
  const first = "a".repeat(800);
  const text = `${first}\n\n${"b".repeat(800)}`;
  const chunks = chunkText(text, { size: 1000, overlap: 100 });
  assert.equal(chunks[0], first, "the chunk should end at the paragraph break");
});

test("the same text hashes the same, and an edit changes it", () => {
  assert.equal(contentHash("hello"), contentHash("hello"));
  assert.notEqual(contentHash("hello"), contentHash("hello!"));
  assert.equal(contentHash(""), contentHash(null));
  // Stable across runs: a stored hash must still match tomorrow.
  assert.equal(contentHash("deployment decision"), contentHash("deployment decision"));
});

test("a repeat put reuses the vectors it already has", () => {
  // This is the difference between a usable store and one that re-embeds every
  // save: unchanged text must cost no embedding call.
  const fresh = ["one", "two", "three"];
  const existing = [
    { ordinal: 0, hash: contentHash("one"), embedding: Buffer.from([1]) },
    { ordinal: 1, hash: contentHash("two"), embedding: Buffer.from([2]) },
    { ordinal: 2, hash: contentHash("changed"), embedding: Buffer.from([3]) },
  ];
  const plan = chunkPlan(existing, fresh);
  assert.equal(plan[0].needsEmbed, false, "unchanged chunk must be reused");
  assert.equal(plan[1].needsEmbed, false);
  assert.equal(plan[2].needsEmbed, true, "changed chunk must be re-embedded");
  assert.deepEqual(plan[0].reuse, Buffer.from([1]));
  assert.equal(plan[2].reuse, null);
  // A brand new document embeds everything.
  assert.ok(chunkPlan([], fresh).every((p) => p.needsEmbed));
  // The trap the first version fell into: same text, but no vector in the row
  // (a store written by an older build). Reusing that would keep the document
  // readable while it can never be found again, and the natural repair - the
  // same put again - would be a no-op. A missing vector always re-embeds.
  const hollow = [{ ordinal: 0, hash: contentHash("one"), embedding: null }];
  assert.equal(chunkPlan(hollow, ["one"])[0].needsEmbed, true, "a row without a vector must re-embed");
});

test("vectors survive the round trip through a blob", () => {
  const vector = Array.from({ length: 4096 }, (_, i) => Math.sin(i) / 10);
  const packed = packVector(vector);
  // 4096 float32 is 16 KiB, not the ~60 KiB JSON would cost.
  assert.equal(packed.byteLength, 4096 * 4);
  const back = unpackVector(packed);
  assert.equal(back.length, 4096);
  for (let i = 0; i < 4096; i += 97) {
    assert.ok(Math.abs(back[i] - vector[i]) < 1e-6);
  }
  assert.equal(unpackVector(null), null);
  // A blob that is not a whole number of floats is refused, not misread.
  assert.equal(unpackVector(Buffer.from([1, 2, 3])), null);
});

test("cosine ranks alike above unlike, and never divides by zero", () => {
  assert.ok(Math.abs(cosine([1, 0], [1, 0]) - 1) < 1e-9);
  assert.ok(Math.abs(cosine([1, 0], [0, 1])) < 1e-9);
  assert.ok(cosine([1, 0], [-1, 0]) < 0);
  // Degenerate inputs answer 0 rather than NaN.
  assert.equal(cosine([0, 0], [1, 1]), 0);
  assert.equal(cosine([1], [1, 2]), 0, "mismatched dimensions are not comparable");
  assert.equal(cosine(null, [1]), 0);
  assert.equal(cosine([], []), 0);
});

test("ranking groups a document's matches and honours the limit", () => {
  const q = new Float32Array([1, 0]);
  const rows = [
    { documentId: "a", ordinal: 0, text: "a0", embedding: packVector([1, 0]) },
    { documentId: "a", ordinal: 1, text: "a1", embedding: packVector([0.9, 0.1]) },
    { documentId: "b", ordinal: 0, text: "b0", embedding: packVector([0, 1]) },
    { documentId: "a", ordinal: 2, text: "a2", embedding: packVector([0.8, 0.2]) },
  ];
  const hits = rank(rows, q, { limit: 2 });
  assert.equal(hits.length, 2, "the limit caps documents, not chunks");
  assert.equal(hits[0].documentId, "a", "the best match comes first");
  assert.ok(hits[0].matches.length > 1, "a document's other matches are attached");
  assert.ok(hits[0].matches.length <= 3, "but only a few of them");
  assert.equal(hits[0].score, 1);
});

test("a minimum score filters, and a blob vector is accepted", () => {
  const q = new Float32Array([1, 0]);
  const rows = [
    { documentId: "close", ordinal: 0, embedding: packVector([1, 0]) },
    { documentId: "far", ordinal: 0, embedding: packVector([0, 1]) },
  ];
  assert.equal(rank(rows, q, { limit: 5 }).length, 2);
  const filtered = rank(rows, q, { limit: 5, minScore: 0.5 });
  assert.deepEqual(filtered.map((h) => h.documentId), ["close"]);
});

test("tags are lowercased, de-duplicated and validated", () => {
  assert.deepEqual(normaliseTags(["Docs", "docs", " API "]), ["api", "docs"]);
  assert.deepEqual(normaliseTags([]), []);
  assert.deepEqual(normaliseTags(null), []);
  assert.throws(() => normaliseTags(["with space"]), (e) => e.status === 400);
  assert.throws(() => normaliseTags(["-lead"]), (e) => e.status === 400);
});

test("a search clamps its limit and refuses an empty query", () => {
  assert.equal(searchArgs({ query: "x" }).limit, 8);
  assert.equal(searchArgs({ query: "x", limit: 999 }).limit, 50);
  assert.equal(searchArgs({ query: "x", limit: 0 }).limit, 8);
  assert.equal(searchArgs({ query: "x", limit: -3 }).limit, 8);
  assert.throws(() => searchArgs({}), (e) => e.status === 400);
  assert.throws(() => searchArgs({ query: "  " }), (e) => e.status === 400);
  assert.throws(() => searchArgs({ query: "x".repeat(4001) }), (e) => e.status === 400);
  // `text` is accepted as a synonym, so an agent that says "text" still works.
  assert.equal(searchArgs({ text: "x" }).text, "x");
});

test("anyTag defaults to any, and only an explicit false requires all tags", () => {
  // "Docs or decisions" is the common reading, so it is the default. The flag
  // means what its name says: true matches any of the given tags.
  assert.equal(searchArgs({ query: "x", tags: ["a", "b"] }).anyTag, true);
  assert.equal(searchArgs({ query: "x", tags: ["a", "b"], anyTag: true }).anyTag, true);
  // And requiring all of them is the narrowing operation, asked for explicitly.
  assert.equal(searchArgs({ query: "x", tags: ["a", "b"], anyTag: false }).anyTag, false);
  // Anything that is not an explicit false - a string, a number, null - is
  // read as the default rather than guessed at.
  assert.equal(searchArgs({ query: "x", anyTag: "no" }).anyTag, true);
});

test("a put validates its id, its text and its size", () => {
  const ok = putArgs({ id: "notes", text: "hello", tags: ["Docs"], title: "N" });
  assert.equal(ok.id, "notes");
  assert.deepEqual(ok.tags, ["docs"]);
  assert.equal(ok.title, "N");
  // `content` is a synonym for `text`.
  assert.equal(putArgs({ id: "n", content: "x" }).text, "x");
  assert.throws(() => putArgs({ id: "BAD", text: "x" }), (e) => e.status === 400);
  assert.throws(() => putArgs({ id: "x" }), (e) => e.status === 400);
  assert.throws(() => putArgs({ id: "x", text: "   " }), (e) => e.status === 400);
  // A document over the cap is 413, not 400: the request was well formed.
  const huge = "a".repeat(MAX_DOCUMENT_BYTES + 1);
  assert.throws(() => putArgs({ id: "x", text: huge }), (e) => e.status === 413);
});

test("the embedding request respects the provider's batch cap", () => {
  const one = embeddingRequest({ model: "m", inputs: ["a"] });
  assert.deepEqual(one, { model: "m", input: ["a"], encoding_format: "float" });
  // 20 is the documented maximum; 21 is refused by the endpoint, so it is
  // refused here first rather than costing a round trip.
  assert.equal(embeddingRequest({ model: "m", inputs: Array(EMBED_BATCH).fill("x") }).input.length, 20);
  assert.throws(() => embeddingRequest({ model: "m", inputs: Array(21).fill("x") }), /at most 20/);
  assert.throws(() => embeddingRequest({ model: "m", inputs: [] }), /at least one/);
});

test("an embeddings response is checked, not trusted", () => {
  const good = parseEmbeddingResponse(
    { data: [{ index: 0, embedding: [0.1, 0.2] }, { index: 1, embedding: [0.3] }] },
    2,
  );
  assert.deepEqual(good, [[0.1, 0.2], [0.3]]);
  // Out-of-order indices are sorted, so vector i belongs to input i.
  const sorted = parseEmbeddingResponse(
    { data: [{ index: 1, embedding: [9] }, { index: 0, embedding: [1] }] },
    2,
  );
  assert.deepEqual(sorted, [[1], [9]]);
  // A 200 with the wrong shape must fail loudly rather than store nulls.
  assert.throws(() => parseEmbeddingResponse({}, 1), /no data/);
  assert.throws(() => parseEmbeddingResponse({ data: [{ embedding: [1] }] }, 2), /expected 2/);
  assert.throws(() => parseEmbeddingResponse({ data: [{ embedding: [] }] }, 1), /empty/);
  assert.throws(() => parseEmbeddingResponse({ data: [{ embedding: [1, "x"] }] }, 1), /non-number/);
});

test("the stats summary has the same shape for the page and the API", () => {
  assert.deepEqual(summarise({}), {
    documents: 0,
    chunks: 0,
    bytes: 0,
    embeddedChunks: 0,
    lastWrite: "",
    model: "",
    dimensions: 0,
    versions: 0,
    versionBytes: 0,
    versionedDocuments: 0,
    scopes: [],
  });
  const s = summarise({ documents: 3, chunks: 9, bytes: 100, model: "m", dimensions: 4096 });
  assert.equal(s.documents, 3);
  assert.equal(s.dimensions, 4096);
});

test("the chunk cap is a real number a reader can act on", () => {
  // Pinned so the docs and the code cannot disagree.
  assert.equal(MAX_DOCUMENT_BYTES, 256 * 1024);
  assert.ok(CHUNK_OVERLAP > 0 && CHUNK_OVERLAP < 1200);
  assert.equal(EMBED_BATCH, 20);
  assert.equal(MAX_VERSIONS, 50, "the version cap the store prunes to");
});

test("a literal match reports offsets and a printable snippet", () => {
  const text = "alpha RAG_SCHEMA_VERSION is two\nand the old one was one";
  const matches = literalMatches(text, "rag_schema_version");
  assert.equal(matches.length, 1, "case-insensitive by default");
  assert.equal(text.slice(matches[0].start, matches[0].end), "RAG_SCHEMA_VERSION");
  assert.match(matches[0].snippet, /RAG_SCHEMA_VERSION/);
  // Case-sensitive matching still exists for a caller who needs it.
  assert.equal(literalMatches(text, "rag_schema_version", { caseSensitive: true }).length, 0);
  // A term with no hit yields nothing, and an empty term cannot loop.
  assert.deepEqual(literalMatches(text, "absent"), []);
  assert.deepEqual(literalMatches(text, ""), []);
});

test("reciprocal-rank fusion puts a document near the top of two lists first", () => {
  const fused = rrfFuse([
    { kind: "exact", weight: 2, items: [{ id: "exact" }, { id: "both" }] },
    { kind: "literal", items: [{ id: "literal" }] },
    { kind: "semantic", items: [{ id: "both" }, { id: "semantic" }] },
  ]);
  assert.equal(fused[0].id, "both", "a hit in two lists beats a single-list hit");
  assert.equal(fused[0].scoreKind, "rrf");
  assert.equal(fused[0].ranks.length, 2);
  assert.ok(fused.some((hit) => hit.id === "exact"));
});

test("the margin says when the top two results are not distinguishable", () => {
  const clear = weakness([0.81, 0.4]);
  assert.equal(clear.weak, false);
  assert.ok(clear.margin > 0.4);
  const tied = weakness([0.7001, 0.7]);
  assert.equal(tied.weak, true);
  assert.match(tied.weakReason, /within/);
  // Fewer than two results cannot be weak: there is nothing to compare.
  assert.deepEqual(weakness([0.9]), { margin: null, weak: false, weakReason: "" });
  // The default is relative to the top score, and an explicit margin wins.
  assert.equal(weakness([10, 9.4], { minMargin: 1 }).weak, true);
});

test("search modes are named, and an unknown mode is refused", () => {
  assert.equal(searchArgs({ query: "x" }).mode, "hybrid", "exact retrieval works without opting in");
  assert.equal(searchArgs({ query: "x", mode: "semantic" }).mode, "semantic");
  assert.equal(searchArgs({ query: "x", mode: "hybrid" }).mode, "hybrid");
  assert.throws(() => searchArgs({ query: "x", mode: "fuzzy" }), (e) => e.status === 400);
  // Reads default to every scope; a write defaults to shared.
  assert.equal(searchArgs({ query: "x" }).scope, "*");
  assert.equal(searchArgs({ query: "x", scope: "team-a" }).scope, "team-a");
  assert.equal(readScope(""), "*");
  assert.equal(putArgs({ id: "n", text: "x" }).scope, undefined, "an omitted scope keeps the existing one");
  assert.equal(putArgs({ id: "n", text: "x", scope: "team-a" }).scope, "team-a");
});

test("a batch read validates, de-duplicates and caps its ids", () => {
  assert.deepEqual(batchIdsArgs({ ids: ["a", "b", "a"] }), { ids: ["a", "b"] });
  assert.deepEqual(batchIdsArgs({ ids: "a,b" }), { ids: ["a", "b"] });
  assert.throws(() => batchIdsArgs({ ids: [] }), (e) => e.status === 400);
  assert.throws(() => batchIdsArgs({ ids: ["BAD"] }), (e) => e.status === 400);
  const tooMany = Array.from({ length: MAX_BATCH_READ + 1 }, (_, i) => `d${i}`);
  assert.throws(() => batchIdsArgs({ ids: tooMany }), (e) => e.status === 413);
});

test("a literal scan has its own arguments, including context", () => {
  const args = scanArgs({ term: "x", scope: "team-a", context: 999 });
  assert.equal(args.term, "x");
  assert.equal(args.scope, "team-a");
  assert.equal(args.context, 400, "context is clamped");
  assert.equal(scanArgs({ term: "x" }).caseSensitive, false);
  assert.throws(() => scanArgs({}), (e) => e.status === 400);
});
