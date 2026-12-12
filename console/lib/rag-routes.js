// rag-routes.js - the memory HTTP surface, shared by the console API and v1.
//
// One implementation, two mounts. The console's `/api/rag/*` and the public
// `/api/v1/rag/*` differ only in how a caller authenticated - by the time a
// request reaches here, `access.js` has already decided whether it may.
import { send, readJson } from "./core.js";
import {
  MAX_IMPORT_BYTES,
  receiveDb,
  runBackupJob,
  sendDb,
  stamp,
  tempPath,
  unlinkQuiet,
} from "./backup.js";
import { putArgs, searchArgs, scanArgs, batchIdsArgs, rank, rrfFuse, weakness, summarise, readScope } from "./rag.js";
import {
  RAG_SCHEMA_VERSION,
  chunksForSearch,
  counts,
  deleteDocument,
  exactDocuments,
  getDocument,
  getDocuments,
  getVersion,
  listDocuments,
  literalScan,
  putDocument,
  ragPath,
  stats as storeStats,
} from "./rag-store.js";
import {
  DEFAULT_MODEL,
  DEFAULT_PROVIDER,
  DIMENSIONS,
  embedAll,
  embeddingStatus,
} from "./rag-embed.js";

// The embedder the store uses. Injected so the routes are testable: a test
// passes a fake and never touches the network.
function embedder(embed) {
  return embed || ((texts) => embedAll(texts));
}

// A malformed percent-escape (/documents/%) is the caller's mistake, not an
// internal one: decodeURIComponent would throw a raw URIError that surfaces as
// a 500. Answer 400 instead, on both mounts.
function pathId(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw Object.assign(new Error("the id is not valid URL encoding"), { status: 400 });
  }
}

function scopeMatches(doc, scope) {
  return !scope || scope === "*" || doc.scope === scope;
}

function numericScores(results) {
  return results
    .map((result) => result.score)
    .filter((score) => typeof score === "number" && Number.isFinite(score));
}

/**
 * The vector half of a search: embed the query, rank the chunks, return
 * document pointers. Kept separate from the literal half so a mode can ask for
 * one, the other, or both.
 */
async function semanticHits(args, embed) {
  // Peek before paying for anything: an empty store (or a tag filter nothing
  // carries) should not cost an embedding request.
  const stream = chunksForSearch({ tags: args.tags, anyTag: args.anyTag, scope: args.scope });
  const first = stream.next();
  if (first.done) return [];
  const [vector] = await embedder(embed)([args.text]);
  // Re-offer the peeked row, then the rest, without materialising them.
  const rows = (function* () {
    yield first.value;
    yield* stream;
  })();
  // Ask for one more than was requested, so "truncated" means there really are
  // more, not that the result count happened to land on the limit.
  const hits = rank(rows, vector, { limit: args.limit + 1, minScore: args.minScore });
  return hits.map((hit) => {
    // Every chunk already carried the document's title, tags and source (the
    // join reads them), so re-reading the document per result would fetch its
    // full text - up to 256 KiB each, 50 times - for nothing.
    const top = hit.matches[0];
    return {
      id: hit.documentId,
      title: top?.title || "",
      tags: top?.tags || [],
      source: top?.source || "",
      scope: hit.scope,
      version: hit.version ?? top?.version ?? 1,
      score: Number(hit.score.toFixed(6)),
      scoreKind: "cosine",
      exact: false,
      matches: hit.matches.map((m) => ({ ordinal: m.ordinal, text: m.text })),
    };
  });
}

/**
 * Handle a memory route. Returns true when it answered, so the caller can fall
 * through to its own 404.
 *
 * `rest` is the path after the mount, e.g. "/documents/notes" for
 * `/api/v1/rag/documents/notes`. The two mounts pass a different prefix and
 * this does not care.
 */
export async function ragRoutes(req, res, url, rest, { actor, embed, audit } = {}) {
  const method = req.method === "HEAD" ? "GET" : req.method;

  // A backup is the whole store, not one document: access.js gives it its own
  // capability, held by an admin, and the store's model is recorded in the
  // snapshot so an import can refuse vectors it cannot compare.
  if (rest === "/export" && method === "GET") {
    const filename = `rag-${stamp()}.db.gz`;
    // A HEAD is a presence check, not a request to copy the store. The GET
    // branch below is what snapshots it.
    if (req.method === "HEAD") {
      res.writeHead(200, {
        "content-type": "application/gzip",
        "content-disposition": `attachment; filename="${filename}"`,
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      });
      return res.end();
    }
    const store = counts();
    const path = tempPath("rag-export", "db");
    try {
      // The worker owns the long SQLite call; the console keeps answering.
      await runBackupJob({
        kind: "rag-export",
        store: ragPath(),
        dest: path,
        meta: {
          schema_version: RAG_SCHEMA_VERSION,
          embedding_provider: DEFAULT_PROVIDER,
          embedding_model: DEFAULT_MODEL,
          dimensions: DIMENSIONS,
          exported_at: new Date().toISOString(),
        },
      });
      audit?.("rag.export", `${store.documents} document(s), ${store.chunks} chunk(s)`, {
        via: "api",
      });
      return await sendDb(res, path, filename);
    } catch (err) {
      unlinkQuiet(path);
      throw err;
    }
  }

  if (rest === "/import" && method === "POST") {
    const mode = url.searchParams.get("mode") === "replace" ? "replace" : "merge";
    const allowModelMismatch = url.searchParams.get("allowModelMismatch") === "1";
    // A 2 Gi upload is not a reason to time out on an idle socket.
    req.setTimeout(0);
    const upload = await receiveDb(req, { maxBytes: MAX_IMPORT_BYTES });
    try {
      const outcome = await runBackupJob({
        kind: "rag-import",
        store: ragPath(),
        upload: upload.path,
        mode,
        model: DEFAULT_MODEL,
        provider: DEFAULT_PROVIDER,
        dimensions: DIMENSIONS,
        allowModelMismatch,
      });
      audit?.("rag.import", `${outcome.result.added} document(s) added, ${mode}`, {
        via: "api",
      });
      return send(res, 200, {
        ok: true,
        mode,
        imported: outcome.result,
        source: outcome.source,
      });
    } finally {
      unlinkQuiet(upload.path);
    }
  }

  if (rest === "/status" && method === "GET") {
    const store = storeStats();
    const target = await embeddingStatus();
    return send(res, 200, {
      ...summarise({ ...store, model: target.model, dimensions: DIMENSIONS }),
      embedding: target,
    });
  }

  if (rest === "/search" && method === "POST") {
    const args = searchArgs(await readJson(req));
    let results;
    let truncated = false;
    let scoreKind;

    if (args.mode === "literal") {
      // A literal search is a scan, not a vector lookup: no embedding call, and
      // the score is a hit count labelled as one.
      const scanned = literalScan({
        term: args.text,
        tags: args.tags,
        anyTag: args.anyTag,
        scope: args.scope,
        caseSensitive: args.caseSensitive,
        context: 80,
        limit: args.limit + 1,
      });
      truncated = scanned.length > args.limit;
      results = scanned.slice(0, args.limit);
      scoreKind = "literal";
    } else {
      const semantic = await semanticHits(args, embed);
      const limited = semantic.slice(0, args.limit);
      truncated = semantic.length > args.limit;

      if (args.mode === "semantic") {
        // The exact id/title match is the one answer vectors are worst at
        // finding, so it goes first. Its score stays the cosine when it had
        // one; an exact-only hit has no comparable score and says so with null
        // rather than inventing a number.
        const exact = exactDocuments({
          term: args.text,
          tags: args.tags,
          anyTag: args.anyTag,
          scope: args.scope,
          limit: args.limit + 1,
        });
        const byId = new Map(limited.map((hit) => [hit.id, hit]));
        const front = exact.map((doc) => {
          const hit = byId.get(doc.id);
          return hit ? { ...hit, exact: true } : { ...doc, score: null, scoreKind: "exact" };
        });
        const frontIds = new Set(front.map((hit) => hit.id));
        results = [...front, ...limited.filter((hit) => !frontIds.has(hit.id))].slice(0, args.limit);
        truncated = truncated || exact.length > args.limit;
        scoreKind = "cosine";
      } else {
        // Hybrid: three ranked lists on three scales. Reciprocal-rank fusion
        // merges them by position, which is the only honest common denominator.
        // Exact is weighted so an id or title match outranks a merely-close
        // vector hit.
        const exact = exactDocuments({
          term: args.text,
          tags: args.tags,
          anyTag: args.anyTag,
          scope: args.scope,
          limit: args.limit + 1,
        });
        const literal = literalScan({
          term: args.text,
          tags: args.tags,
          anyTag: args.anyTag,
          scope: args.scope,
          caseSensitive: args.caseSensitive,
          context: 80,
          limit: args.limit + 1,
        });
        const fused = rrfFuse(
          [
            { kind: "exact", weight: 2, items: exact },
            { kind: "literal", items: literal },
            { kind: "semantic", items: limited },
          ],
          { limit: args.limit + 1 },
        );
        truncated = truncated || fused.length > args.limit;
        results = fused.slice(0, args.limit);
        scoreKind = "rrf";
      }
    }

    // Absolute cosine values depend on the model and the corpus, so the answer
    // carries the margin between the first two results instead of a verdict
    // pretending 0.7 is meaningful.
    const verdict = weakness(numericScores(results), { minMargin: args.minMargin });
    return send(res, 200, {
      query: args.text,
      mode: args.mode,
      scope: args.scope,
      scoreKind,
      // The whole document is not returned: a search result is a pointer with
      // enough text to judge it. `GET /documents/:id` is how you read it.
      results,
      matches: results.length,
      truncated,
      ...verdict,
    });
  }

  if (rest === "/scan" && method === "POST") {
    // The operator's microscope: every place a literal term occurs, with
    // offsets, and no embedding request at all.
    const args = scanArgs(await readJson(req));
    const scanned = literalScan({ ...args, limit: args.limit + 1 });
    const truncated = scanned.length > args.limit;
    const results = scanned.slice(0, args.limit);
    return send(res, 200, {
      term: args.term,
      scope: args.scope,
      scoreKind: "literal",
      results,
      matches: results.length,
      truncated,
    });
  }

  if (rest === "/documents/batch" && method === "POST") {
    const { ids } = batchIdsArgs(await readJson(req));
    const found = getDocuments(ids);
    return send(res, 200, {
      documents: found.documents,
      missing: found.missing,
      count: found.documents.length,
    });
  }

  if (rest === "/documents" && method === "GET") {
    const tag = String(url.searchParams.get("tag") || "").trim().toLowerCase();
    const limit = Number(url.searchParams.get("limit")) || 50;
    const offset = Number(url.searchParams.get("offset")) || 0;
    const scope = readScope(url.searchParams.get("scope"));
    const documents = listDocuments({ tag, scope, limit, offset });
    return send(res, 200, { documents, count: documents.length, scope });
  }

  const versionMatch = rest.match(/^\/documents\/([^/]+)\/versions\/(\d+)$/);
  if (versionMatch && method === "GET") {
    const found = getVersion(pathId(versionMatch[1]), versionMatch[2]);
    const scope = readScope(url.searchParams.get("scope"));
    // Thrown, not returned: the server's catch shapes a thrown 404 into the
    // v1 envelope on the public mount and a plain error on the console's own,
    // which is exactly the split every other route respects.
    if (!found || !scopeMatches(found, scope)) {
      throw Object.assign(new Error("no such version"), { status: 404 });
    }
    return send(res, 200, found);
  }

  const docMatch = rest.match(/^\/documents\/([^/]+)$/);
  if (docMatch) {
    const id = pathId(docMatch[1]);
    const scope = readScope(url.searchParams.get("scope"));

    if (method === "GET") {
      const doc = getDocument(id);
      if (!doc || !scopeMatches(doc, scope)) {
        throw Object.assign(new Error("no such document"), { status: 404 });
      }
      return send(res, 200, doc);
    }

    if (method === "PUT") {
      const body = await readJson(req);
      const args = putArgs({ ...body, id });
      const result = await putDocument(args, {
        embed: embedder(embed),
        dimensions: DIMENSIONS,
      });
      audit?.("rag.put", `version ${result.version}, ${result.chunks} chunk(s), ${result.embedded} embedded`, {
        actor: actor?.name,
        target: id,
      });
      return send(res, 200, result);
    }

    if (method === "DELETE") {
      const result = deleteDocument(id);
      if (!result.deleted) throw Object.assign(new Error("no such document"), { status: 404 });
      audit?.("rag.delete", "removed", { actor: actor?.name, target: id });
      return send(res, 200, result);
    }
  }

  return false;
}
