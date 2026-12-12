// history-routes.js - the session archive's HTTP surface, shared by the
// console API and v1.
//
// One implementation, two mounts (`/api/history/*` and `/api/v1/history/*`),
// exactly like the memory routes: a permission that is enforced on one mount
// and forgotten on the other is not a permission. Reading the archive is one
// capability; asking the engine to sync now is another, because a sync talks
// to every running instance and an agent has no business triggering that.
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
import { renderTranscript, summariseHistory } from "./history.js";
import {
  counts,
  exportMessages,
  getMessages,
  getSession,
  listInstanceSummaries,
  listSessions,
  searchMessages,
  sessionExists,
  sessionsPath,
  stats,
} from "./history-store.js";
import { parseUsageRange } from "./usage-range.js";
import { engineRows, syncAll, syncInstance } from "./history-sync.js";

// A malformed percent-escape is the caller's mistake: 400, on both mounts,
// not a 500 out of a raw URIError.
function pathId(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw Object.assign(new Error("the id is not valid URL encoding"), { status: 400 });
  }
}

/**
 * Handle a history route. Returns whatever it answered, or false when the path
 * is not one of ours, so the caller can fall through to its own 404.
 *
 * `rest` is the path after the mount, e.g. "/instances/demo/sessions".
 */
export async function historyRoutes(req, res, url, rest, { audit } = {}) {
  const method = req.method === "HEAD" ? "GET" : req.method;

  // The archive as one snapshot. Per-session Markdown/JSON stays where it is;
  // this is the "move the console" file.
  if (rest === "/export" && method === "GET") {
    const filename = `sessions-${stamp()}.db.gz`;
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
    const path = tempPath("sessions-export", "db");
    try {
      await runBackupJob({ kind: "history-export", store: sessionsPath(), dest: path });
      audit?.("history.export", `${store.sessions} session(s), ${store.messages} message(s)`, {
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
    req.setTimeout(0);
    const upload = await receiveDb(req, { maxBytes: MAX_IMPORT_BYTES });
    try {
      const outcome = await runBackupJob({
        kind: "history-import",
        store: sessionsPath(),
        upload: upload.path,
        mode,
      });
      audit?.(
        "history.import",
        `${outcome.result.sessions} session(s), ${outcome.result.messages} message(s), ${mode}`,
        { via: "api" },
      );
      return send(res, 200, { ok: true, mode, imported: outcome.result });
    } finally {
      unlinkQuiet(upload.path);
    }
  }

  if (rest === "/status" && method === "GET") {
    const store = stats();
    return send(res, 200, {
      ...summariseHistory(store),
      // The engine's own view: what mode each instance is in, when its sync
      // last succeeded, and the last error if it did not.
      engine: engineRows(),
    });
  }

  if (rest === "/sync" && method === "POST") {
    // A body is accepted ({"name":"demo"} to sync one instance) but not
    // required; an empty body syncs everything running.
    const body = await readJson(req);
    const one = String(body?.name || "").trim();
    if (one) {
      let result;
      try {
        result = await syncInstance(one, { full: true });
      } catch (err) {
        throw Object.assign(new Error(err.message || "the sync failed"), {
          status: err.status || 502,
        });
      }
      audit?.("history.sync", "one instance", { target: one });
      return send(res, 200, { instances: [result], at: new Date().toISOString() });
    }
    const result = await syncAll();
    audit?.("history.sync", `${result.instances.length} instance(s)`);
    return send(res, 200, result);
  }

  if (rest === "/instances" && method === "GET") {
    const instances = listInstanceSummaries();
    return send(res, 200, { instances, count: instances.length });
  }

  if (rest === "/search" && method === "GET") {
    const q = String(url.searchParams.get("q") || "").trim();
    if (!q) {
      throw Object.assign(new Error("q is required: search needs something to look for"), {
        status: 400,
      });
    }
    // The same window parser as usage: a date that cannot be read is a 400
    // naming the parameter, not a silently wider result set.
    const range = parseUsageRange(url.searchParams);
    const found = searchMessages(q, {
      instance: String(url.searchParams.get("instance") || "").trim(),
      since: range.since,
      until: range.until,
      limit: Number(url.searchParams.get("limit")) || 20,
      offset: Number(url.searchParams.get("offset")) || 0,
    });
    return send(res, 200, {
      ...found,
      range: { since: range.sinceISO, until: range.untilISO, all: range.all },
    });
  }

  const oneMatch = rest.match(/^\/instances\/([^/]+)\/sessions\/([^/]+)(\/export)?$/);
  if (oneMatch && method === "GET") {
    const name = pathId(oneMatch[1]);
    const id = pathId(oneMatch[2]);
    const session = getSession(name, id);
    if (!session) {
      throw Object.assign(new Error("no such session in the archive"), { status: 404 });
    }
    if (!oneMatch[3]) return send(res, 200, { instance: name, session });

    const format = url.searchParams.get("format") === "json" ? "json" : "md";
    const wantRaw = format === "json" && url.searchParams.get("raw") === "1";
    const messages = exportMessages(name, id, { raw: wantRaw });
    const file = renderTranscript(
      { instance: name, session, messages, destroyed: session.instanceDestroyed },
      { format },
    );
    // A file, not a JSON envelope: send() would json-stringify the Markdown,
    // and a download named .md whose bytes are quoted is not a download.
    res.writeHead(200, {
      "content-type": file.contentType,
      "content-disposition": `attachment; filename="${file.filename}"`,
      "cache-control": "no-store",
      "content-length": Buffer.byteLength(file.body),
    });
    return res.end(file.body);
  }

  const listMatch = rest.match(/^\/instances\/([^/]+)\/sessions$/);
  if (listMatch && method === "GET") {
    const name = pathId(listMatch[1]);
    const limit = Number(url.searchParams.get("limit")) || 50;
    const offset = Number(url.searchParams.get("offset")) || 0;
    const sessions = listSessions(name, { limit, offset });
    return send(res, 200, { instance: name, sessions, count: sessions.length });
  }

  const msgMatch = rest.match(/^\/instances\/([^/]+)\/sessions\/([^/]+)\/messages$/);
  if (msgMatch && method === "GET") {
    const name = pathId(msgMatch[1]);
    const id = pathId(msgMatch[2]);
    if (!sessionExists(name, id)) {
      throw Object.assign(new Error("no such session in the archive"), { status: 404 });
    }
    const page = getMessages(name, id, {
      limit: url.searchParams.get("limit"),
      cursor: url.searchParams.get("cursor"),
      raw: url.searchParams.get("raw") === "1",
    });
    return send(res, 200, { instance: name, session: id, ...page });
  }

  return false;
}
