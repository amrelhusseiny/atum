// rag.js - the pure half of the memory store.
//
// "Memory" is a document store with embeddings: you put text in, and later ask
// what is related to a question. Nothing here touches SQLite or the network, so
// the parts that decide things - how text is split, how similarity is scored,
// what a document id may be - can be tested directly.
//
// Deliberately a flat store with tags, not collections: one table, one id space,
// and search can be narrowed by tag. A collection layer buys little and costs a
// join on every query.

export const MAX_DOCUMENT_BYTES = 256 * 1024;
export const MAX_CHUNK_CHARS = 1200;
export const CHUNK_OVERLAP = 150;
export const MAX_SEARCH_LIMIT = 50;
export const EMBED_BATCH = 20; // the arliai endpoint refuses 21 ("maximum of 20 inputs")
// How many earlier copies of a document are kept. Unbounded history is a quiet
// way to fill a volume - an agent re-saving a 256 KiB document a thousand times
// would otherwise cost 256 MiB of dead text - and the version list exists to
// answer "what did this used to say", not to be a complete archive.
export const MAX_VERSIONS = 50;
// A batch read is one request, so it must not become an unbounded scan.
export const MAX_BATCH_READ = 50;
export const MAX_SCAN_LIMIT = 50;
// The implicit namespace. Documents written before scopes existed carried no
// label; they are the shared ones, so the default must stay "shared" for their
// sakes as much as for a caller who never asks.
export const DEFAULT_SCOPE = "shared";
export const SCOPE_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;

// A document id is a URL segment and a primary key, so it is a slug.
export const DOC_ID_RE = /^[a-z0-9][a-z0-9._-]{0,127}$/;

// A scope is a namespace label: a slug like an id, plus "*" on reads, which
// means "every scope". Writes never accept "*" - a document belongs somewhere.
export function normaliseScope(scope, { allowAll = false } = {}) {
  const raw = String(scope ?? "").trim().toLowerCase();
  if (!raw) return DEFAULT_SCOPE;
  if (allowAll && raw === "*") return "*";
  if (!SCOPE_RE.test(raw)) {
    throw Object.assign(
      new Error("a scope is a slug: lowercase letters, digits, dot, dash or underscore"),
      { status: 400 },
    );
  }
  return raw;
}

// Reads are not writes: no scope means "every namespace", because a caller
// asking a question does not know which one an answer was filed under. A write
// always lands somewhere, so it defaults to `shared` instead.
export function readScope(scope) {
  const raw = String(scope ?? "").trim();
  if (!raw) return "*";
  return normaliseScope(raw, { allowAll: true });
}

export function validDocId(id) {
  return typeof id === "string" && DOC_ID_RE.test(id);
}

/**
 * Split text into chunks of roughly MAX_CHUNK_CHARS, on paragraph and sentence
 * boundaries where it can.
 *
 * The overlap is deliberate: a fact that straddles a boundary is retrievable
 * from both sides. Chunks are the unit that gets embedded, so their size is a
 * cost decision as much as a quality one.
 */
export function chunkText(text, { size = MAX_CHUNK_CHARS, overlap = CHUNK_OVERLAP } = {}) {
  const clean = String(text || "").replace(/\r\n/g, "\n").trim();
  if (!clean) return [];
  if (clean.length <= size) return [clean];

  const limit = Math.max(200, Math.floor(size));
  const step = Math.max(0, Math.min(Math.floor(overlap), Math.floor(limit / 2)));
  const chunks = [];
  let at = 0;

  while (at < clean.length) {
    let end = Math.min(at + limit, clean.length);
    if (end < clean.length) {
      // Prefer a paragraph break, then a sentence end, then a space - but only
      // within the last third, so a chunk is not cut absurdly short.
      const floor = at + Math.floor(limit * 0.6);
      const window = clean.slice(floor, end);
      const para = window.lastIndexOf("\n\n");
      const line = window.lastIndexOf("\n");
      const full = window.lastIndexOf(". ");
      const space = window.lastIndexOf(" ");
      const cut = [para, line, full, space].find((i) => i > 0);
      if (cut !== undefined) end = floor + cut + (cut === full ? 1 : 0);
    }
    const piece = clean.slice(at, end).trim();
    if (piece) chunks.push(piece);
    if (end >= clean.length) break;
    // Step back by the overlap, but always make progress.
    at = Math.max(at + 1, end - step);
  }
  return chunks;
}

// A stable content hash, so a re-put of unchanged text does not re-embed it.
// djb2 is enough here: this detects edits, it is not a security boundary.
export function contentHash(text) {
  let h = 5381;
  const s = String(text || "");
  for (let i = 0; i < s.length; i += 1) {
    h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  }
  return (h >>> 0).toString(16);
}

// Float32 vectors are stored as BLOBs: 4096 dims is 16 KiB packed, against
// roughly 60 KiB as JSON, and they round-trip exactly.
export function packVector(values) {
  const f = Float32Array.from(values);
  return Buffer.from(f.buffer, f.byteOffset, f.byteLength);
}

export function unpackVector(blob) {
  if (!blob) return null;
  const buf = Buffer.isBuffer(blob) ? blob : Buffer.from(blob);
  if (buf.byteLength % 4 !== 0) return null;
  return new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
}

/**
 * Cosine similarity, in the range -1..1. Vectors from an embedding API are
 * already unit length, so this is a dot product in practice - but normalising
 * keeps it correct if a provider ever stops normalising.
 */
export function cosine(a, b) {
  if (!a || !b || a.length !== b.length || !a.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (!na || !nb) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

// Tags are lowercased and de-duplicated, so `Docs` and `docs` are one tag.
export function normaliseTags(tags) {
  if (!Array.isArray(tags)) return [];
  const seen = new Set();
  for (const raw of tags) {
    const tag = String(raw || "").trim().toLowerCase();
    if (!tag) continue;
    if (!/^[a-z0-9][a-z0-9._:-]{0,63}$/.test(tag)) {
      throw Object.assign(new Error(`invalid tag '${raw}'`), { status: 400 });
    }
    seen.add(tag);
  }
  return [...seen].sort();
}

// What a caller may ask for. Clamped rather than refused: a search with an odd
// limit still deserves an answer.
export const SEARCH_MODES = ["semantic", "literal", "hybrid"];

export function searchArgs(body = {}) {
  // A negative limit is a mistake, not a request for one result: fall back to
  // the default rather than clamping up to the minimum.
  const asked = Number(body.limit);
  const limit = Number.isFinite(asked) && asked > 0
    ? Math.min(Math.max(Math.floor(asked), 1), MAX_SEARCH_LIMIT)
    : 8;
  const text = String(body.query ?? body.text ?? "").trim();
  if (!text) throw Object.assign(new Error("a query is required"), { status: 400 });
  if (text.length > 4000) {
    throw Object.assign(new Error("the query is longer than 4000 characters"), { status: 400 });
  }
  // An unknown mode is a typo, not a request for the default: guessing would
  // silently answer a different question than the caller asked.
  // Hybrid is the default because "find the document called X" is the common
  // question, and a semantic-only default still loses an exact identifier.
  const mode = body.mode === undefined ? "hybrid" : String(body.mode).toLowerCase();
  if (!SEARCH_MODES.includes(mode)) {
    throw Object.assign(
      new Error(`mode must be one of ${SEARCH_MODES.join(", ")}`),
      { status: 400 },
    );
  }
  const askedMargin = Number(body.minMargin);
  return {
    text,
    mode,
    limit,
    tags: normaliseTags(body.tags),
    // "Docs or decisions" is what a reader means, so matching any of the given
    // tags is the default. Requiring all of them is the narrowing operation, and
    // an explicit anyTag: false is how a caller asks for it.
    anyTag: body.anyTag !== false,
    minScore: Math.min(Math.max(Number(body.minScore) || 0, 0), 1),
    // minMargin is deliberately not clamped to 1: an RRF score lives far below
    // that, and the caller may know their corpus better than a constant.
    minMargin: Number.isFinite(askedMargin) && askedMargin > 0 ? askedMargin : undefined,
    scope: readScope(body.scope),
    caseSensitive: body.caseSensitive === true,
  };
}

// A literal scan: find the token itself, not something that means it.
export function scanArgs(body = {}) {
  const term = String(body.term ?? body.query ?? body.text ?? "").trim();
  if (!term) throw Object.assign(new Error("a term is required"), { status: 400 });
  if (term.length > 4000) {
    throw Object.assign(new Error("the term is longer than 4000 characters"), { status: 400 });
  }
  const asked = Number(body.limit);
  const limit = Number.isFinite(asked) && asked > 0
    ? Math.min(Math.max(Math.floor(asked), 1), MAX_SCAN_LIMIT)
    : 20;
  const askedContext = Number(body.context);
  return {
    term,
    limit,
    tags: normaliseTags(body.tags),
    anyTag: body.anyTag !== false,
    scope: readScope(body.scope),
    caseSensitive: body.caseSensitive === true,
    context: Number.isFinite(askedContext)
      ? Math.min(Math.max(Math.floor(askedContext), 0), 400)
      : 80,
  };
}

// The ids a batch read may ask for: de-duplicated, validated, capped.
export function batchIdsArgs(body = {}) {
  const raw = Array.isArray(body.ids) ? body.ids : String(body.ids ?? "").split(",");
  const ids = [];
  const seen = new Set();
  for (const item of raw) {
    const id = String(item ?? "").trim();
    if (!id || seen.has(id)) continue;
    if (!validDocId(id)) {
      throw Object.assign(
        new Error(`'${id}' is not a document id (lowercase letters, digits, dot, dash or underscore)`),
        { status: 400 },
      );
    }
    seen.add(id);
    ids.push(id);
  }
  if (!ids.length) throw Object.assign(new Error("at least one id is required"), { status: 400 });
  if (ids.length > MAX_BATCH_READ) {
    throw Object.assign(new Error(`at most ${MAX_BATCH_READ} ids may be read at once`), { status: 413 });
  }
  return { ids };
}

// A put's arguments, validated before anything is written.
export function putArgs(body = {}) {
  const id = String(body.id || "").trim();
  if (!validDocId(id)) {
    throw Object.assign(
      new Error("a document id is 1-128 lowercase letters, digits, dot, dash or underscore"),
      { status: 400 },
    );
  }
  const text = String(body.text ?? body.content ?? "");
  if (!text.trim()) {
    throw Object.assign(new Error("a document needs text"), { status: 400 });
  }
  if (Buffer.byteLength(text, "utf8") > MAX_DOCUMENT_BYTES) {
    throw Object.assign(
      new Error(`a document is limited to ${MAX_DOCUMENT_BYTES} bytes`),
      { status: 413 },
    );
  }
  // 0 is a create-if-absent precondition; N>0 is "replace exactly version N".
  let ifVersion;
  if (body.ifVersion !== undefined && body.ifVersion !== null && body.ifVersion !== "") {
    const n = Number(body.ifVersion);
    if (!Number.isInteger(n) || n < 0) {
      throw Object.assign(new Error("ifVersion must be a non-negative integer"), { status: 400 });
    }
    ifVersion = n;
  }
  // A put never accepts "*", and omitted means "the document's current scope,
  // or shared for a new one". Returning undefined preserves that distinction.
  const scope =
    body.scope === undefined || body.scope === null || String(body.scope).trim() === ""
      ? undefined
      : normaliseScope(body.scope);
  return {
    id,
    text,
    title: String(body.title || "").slice(0, 200),
    tags: normaliseTags(body.tags),
    // Free-form provenance: which sandbox, which file, which session. Kept as
    // text so nothing has to know its shape.
    source: String(body.source || "").slice(0, 300),
    ...(scope === undefined ? {} : { scope }),
    ...(ifVersion === undefined ? {} : { ifVersion }),
  };
}

/**
 * Which chunks need embedding.
 *
 * A put of unchanged text must cost nothing, so the existing chunks are
 * compared by their own hash: same text, same position, no call. This is the
 * difference between a usable store and one that re-embeds a document every
 * time an agent re-saves it.
 */
export function chunkPlan(existing, fresh) {
  const byIndex = new Map(existing.map((c) => [c.ordinal, c]));
  return fresh.map((text, ordinal) => {
    const prev = byIndex.get(ordinal);
    const hash = contentHash(text);
    // Reuse the vector only when the text at this position is byte-identical
    // AND a vector is actually in the row. A row can hold the same text with a
    // null embedding - a store written by an older build, or a write that was
    // interrupted - and treating that as reusable keeps the document readable
    // but permanently unfindable: the natural repair, putting the same text
    // again, would be a no-op. A missing vector always re-embeds.
    const reusable = Boolean(prev && prev.hash === hash && prev.embedding && prev.embedding.length);
    return {
      ordinal,
      text,
      hash,
      reuse: reusable ? prev.embedding : null,
      needsEmbed: !reusable,
    };
  });
}

/**
 * Rank chunks against a query vector.
 *
 * `rows` may be an array or any iterable: the store streams them one row at a
 * time, so what stays in memory is what survives minScore, not the store
 * itself - at 4096 dimensions a vector is 16 KiB, and a store that filled its
 * volume would be gigabytes of vectors, more than the console's budget.
 *
 * The best chunk per document is what surfaces, with that document's other
 * matching chunks attached: a reader wants the document, not five fragments of
 * it. Kept matches deliberately carry no vector - it was only needed to score
 * them - and the fields the caller shows (title, tags, source) ride along on
 * every chunk, so nothing has to be read back.
 */
export function rank(rows, queryVector, { limit = 8, minScore = 0 } = {}) {
  const query = queryVector || [];
  // The query is the same for every row. Its norm is one loop, not one per
  // chunk: at 4096 dimensions and a store's worth of vectors that is a third
  // of the multiply-adds in the hot loop.
  let querySquare = 0;
  for (let i = 0; i < query.length; i += 1) querySquare += query[i] * query[i];
  const queryNorm = Math.sqrt(querySquare);
  const byDoc = new Map();
  for (const row of rows) {
    const vector = row.embedding instanceof Float32Array ? row.embedding : unpackVector(row.embedding);
    if (!vector) continue;
    let score = 0;
    if (query.length && query.length === vector.length) {
      let dot = 0;
      let vectorSquare = 0;
      for (let i = 0; i < query.length; i += 1) {
        dot += query[i] * vector[i];
        vectorSquare += vector[i] * vector[i];
      }
      score = vectorSquare ? dot / (queryNorm * Math.sqrt(vectorSquare)) : 0;
    }
    if (score < minScore) continue;
    const hit = {
      documentId: row.documentId,
      ordinal: row.ordinal,
      text: row.text,
      title: row.title,
      tags: row.tags,
      source: row.source,
      scope: row.scope,
      version: row.version,
      score,
    };
    const entry = byDoc.get(row.documentId);
    if (!entry) {
      byDoc.set(row.documentId, {
        documentId: row.documentId,
        score,
        scope: row.scope,
        version: row.version,
        matches: [hit],
      });
    } else {
      // The best score decides the document's place, even when its chunk is
      // not one of the three matches kept for display.
      if (score > entry.score) entry.score = score;
      if (entry.matches.length < 3) entry.matches.push(hit);
    }
  }
  for (const entry of byDoc.values()) entry.matches.sort((a, b) => b.score - a.score);
  return [...byDoc.values()].sort((a, b) => b.score - a.score).slice(0, limit);
}

/**
 * Every occurrence of a literal term in one passage, with a small window of
 * context. Case-insensitive by default because an identifier is still the same
 * identifier in a heading and in a log line.
 *
 * The offsets are character offsets into `text`, so a caller can show an
 * excerpt without re-searching; `snippet` is the same window with whitespace
 * collapsed, ready to print.
 */
export function literalMatches(text, term, { caseSensitive = false, context = 80, max = 3 } = {}) {
  const source = String(text || "");
  const needle = String(term || "");
  if (!source || !needle) return [];
  const hay = caseSensitive ? source : source.toLowerCase();
  const find = caseSensitive ? needle : needle.toLowerCase();
  const matches = [];
  let at = 0;
  while (matches.length < max) {
    const index = hay.indexOf(find, at);
    if (index < 0) break;
    const start = Math.max(0, index - context);
    const end = Math.min(source.length, index + needle.length + context);
    const snippet =
      (start > 0 ? "…" : "") +
      source.slice(start, end).replace(/\s+/g, " ").trim() +
      (end < source.length ? "…" : "");
    matches.push({ start: index, end: index + needle.length, snippet });
    // Advance past the hit; a zero-length term cannot loop forever.
    at = index + Math.max(1, needle.length);
  }
  return matches;
}

function mergeMatches(left, right) {
  const out = [];
  const seen = new Set();
  for (const match of [...(left || []), ...(right || [])]) {
    if (!match) continue;
    const key = `${match.ordinal ?? ""}:${match.start ?? ""}:${match.end ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(match);
  }
  return out;
}

/**
 * Reciprocal-rank fusion. Cosine scores and literal hit counts are not on the
 * same scale, so ranking them by position is the honest merge: a document that
 * is first in either list is first here, and one that is near the top of both
 * beats either.
 */
export function rrfFuse(lists, { k = 60, limit = 8 } = {}) {
  const byId = new Map();
  for (const list of lists || []) {
    const items = list?.items || [];
    items.forEach((item, index) => {
      if (!item || !item.id) return;
      const entry = byId.get(item.id) || { id: item.id, item: {}, score: 0, ranks: [] };
      entry.score += (list.weight ?? 1) / (k + index + 1);
      entry.ranks.push({ kind: list.kind || "list", rank: index + 1 });
      // Keep the richer representation: the vector hit carries passages, the
      // literal hit carries offsets. Merging fields preserves both.
      entry.item = {
        ...entry.item,
        ...item,
        exact: Boolean(entry.item.exact || item.exact),
        idMatch: Boolean(entry.item.idMatch || item.idMatch),
        titleMatch: Boolean(entry.item.titleMatch || item.titleMatch),
        matches: mergeMatches(entry.item.matches, item.matches),
      };
      byId.set(item.id, entry);
    });
  }
  return [...byId.values()]
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .slice(0, limit)
    .map((entry) => ({
      ...entry.item,
      score: entry.score,
      scoreKind: "rrf",
      ranks: entry.ranks,
    }));
}

/**
 * Whether the top result is distinguishable from the next one.
 *
 * Absolute cosine values depend on the embedding model and the corpus, so a
 * fixed "0.7 is good" rule is a lie. The margin between the first and second
 * result is the signal a caller can actually use: when they are within a few
 * percent, the ranking has not decided anything. `minMargin` lets a caller
 * override the relative default.
 */
export function weakness(scores, { minMargin } = {}) {
  if (!Array.isArray(scores) || scores.length < 2) {
    return { margin: null, weak: false, weakReason: "" };
  }
  const top = Number(scores[0]) || 0;
  const margin = top - (Number(scores[1]) || 0);
  const threshold = Number.isFinite(minMargin) && minMargin > 0
    ? minMargin
    : Math.max(0.002, Math.abs(top) * 0.05);
  return margin < threshold
    ? {
        margin,
        weak: true,
        weakReason: `the top two results are within ${threshold.toFixed(4)} of each other`,
      }
    : { margin, weak: false, weakReason: "" };
}

// --- embeddings ---------------------------------------------------------------

/**
 * The embedding endpoint, as an OpenAI-compatible client.
 *
 * The broker proxies this for the console's own instances; the console calls it
 * through the same broker so the key is never in the console's environment
 * either. `fetchImpl` is injectable so the tests need no network.
 */
export function embeddingRequest({ model, inputs }) {
  if (!Array.isArray(inputs) || !inputs.length) {
    throw new Error("at least one input is required");
  }
  if (inputs.length > EMBED_BATCH) {
    throw new Error(`at most ${EMBED_BATCH} inputs may be embedded in one request`);
  }
  return {
    model,
    input: inputs.map((t) => String(t || "")),
    encoding_format: "float",
  };
}

// The shape an OpenAI-compatible embeddings endpoint returns, checked rather
// than trusted: a provider that answers 200 with a different shape must fail
// loudly here, not corrupt the store with nulls.
export function parseEmbeddingResponse(body, expected) {
  const data = Array.isArray(body?.data) ? body.data : null;
  if (!data) throw new Error("the embeddings response had no data");
  if (data.length !== expected) {
    throw new Error(`expected ${expected} embeddings, got ${data.length}`);
  }
  const sorted = [...data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  return sorted.map((entry) => {
    const vector = entry?.embedding;
    if (!Array.isArray(vector) || !vector.length) {
      throw new Error("an embedding was empty");
    }
    if (!vector.every((v) => typeof v === "number" && Number.isFinite(v))) {
      throw new Error("an embedding contained a non-number");
    }
    return vector;
  });
}

// What the stats panel shows. Pure, so the page and the API agree.
export function summarise(stats) {
  return {
    documents: stats.documents || 0,
    chunks: stats.chunks || 0,
    bytes: stats.bytes || 0,
    embeddedChunks: stats.embeddedChunks || 0,
    lastWrite: stats.lastWrite || "",
    model: stats.model || "",
    dimensions: stats.dimensions || 0,
    // Version history is on the volume whether or not anything shows it, and
    // an operator deciding whether the store is too big needs to see it.
    versions: stats.versions || 0,
    versionBytes: stats.versionBytes || 0,
    // `versions` counts archived snapshots; this is how many documents have
    // moved past version 1. Two numbers, so neither reading is ambiguous.
    versionedDocuments: stats.versionedDocuments || 0,
    scopes: Array.isArray(stats.scopes) ? stats.scopes : [],
  };
}
