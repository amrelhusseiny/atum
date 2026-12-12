// The session archive on disk: sessions, transcripts, and the mark that says
// "this sandbox is gone and the rows are kept on purpose". On a real SQLite
// file in a temp directory, like the memory store's tests.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  closeSessions,
  getMessages,
  instanceRows,
  listSessions,
  markSourceDeleted,
  openSessions,
  replaceMessages,
  exportMessages,
  getSession,
  listInstanceSummaries,
  SCHEMA_VERSION,
  searchMessages,
  sessionExists,
  sessionStored,
  stats,
  syncMark,
  syncRows,
  upsertSeen,
  upsertSession,
  usageRange,
} from "../lib/history-store.js";

function session(over = {}) {
  return {
    id: over.id || "ses_1",
    title: over.title ?? "Deploy notes",
    agent: "build",
    created: 1000,
    updated: over.updated ?? 2000,
    cost: 0,
    tokensIn: 10,
    tokensOut: 2,
    ...over,
  };
}

function messages(n) {
  return Array.from({ length: n }, (_, i) => ({
    id: `msg_${i}`,
    type: i % 2 ? "assistant" : "user",
    time: 1000 + i,
    text: `message ${i}`,
    raw: JSON.stringify({ id: `msg_${i}`, type: "user", text: `message ${i}` }),
  }));
}

function fresh() {
  const dir = mkdtempSync(join(tmpdir(), "sessions-test-"));
  const path = join(dir, "sessions.db");
  openSessions(path);
  return {
    path,
    done() {
      closeSessions();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("a session is stored and read back with its facts", () => {
  const t = fresh();
  try {
    upsertSession("demo", session());
    upsertSeen("demo", 5000);
    const rows = listSessions("demo");
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, "ses_1");
    assert.equal(rows[0].title, "Deploy notes");
    assert.equal(rows[0].sourceDeleted, false);
    assert.equal(new Date(rows[0].created).getTime(), 1000);
    assert.equal(sessionExists("demo", "ses_1"), true);
    assert.equal(sessionExists("demo", "nope"), false);
    assert.equal(sessionExists("other", "ses_1"), false);
  } finally {
    t.done();
  }
});

test("re-storing a session keeps its transcript counters", () => {
  const t = fresh();
  try {
    upsertSession("demo", session());
    replaceMessages("demo", "ses_1", messages(4));
    assert.equal(sessionStored("demo", "ses_1").messages, 4);
    // A listing alone must not reset what only the transcript write knows:
    // the sync uses `synced === 0` to mean "never fetched".
    upsertSession("demo", session({ title: "renamed" }));
    const stored = sessionStored("demo", "ses_1");
    assert.equal(stored.messages, 4, "a listing must not drop the transcript");
    assert.ok(stored.synced > 0, "a listing must not mark the transcript unfetched");
    const rows = listSessions("demo");
    assert.equal(rows[0].title, "renamed");
    assert.equal(rows[0].messages, 4);
  } finally {
    t.done();
  }
});

test("a transcript is replaced wholesale, oldest first on read", () => {
  const t = fresh();
  try {
    upsertSession("demo", session());
    replaceMessages("demo", "ses_1", messages(5));
    let page = getMessages("demo", "ses_1", { limit: 2 });
    assert.equal(page.total, 5);
    assert.equal(page.data[0].id, "msg_0");
    assert.equal(page.data[0].text, "message 0");
    assert.equal(page.nextCursor, 2);
    // The second page, and the end of the list.
    page = getMessages("demo", "ses_1", { limit: 2, cursor: 2 });
    assert.equal(page.data[0].id, "msg_2");
    assert.equal(page.nextCursor, 4);
    page = getMessages("demo", "ses_1", { limit: 50, cursor: 4 });
    assert.equal(page.data.length, 1);
    assert.equal(page.nextCursor, null);

    // A re-replace drops what the instance dropped: the archive is a replica,
    // not a merge.
    replaceMessages("demo", "ses_1", messages(2));
    assert.equal(getMessages("demo", "ses_1").total, 2);
  } finally {
    t.done();
  }
});

test("raw payloads are opt-in, and a corrupt row does not fail the page", () => {
  const t = fresh();
  try {
    upsertSession("demo", session());
    replaceMessages("demo", "ses_1", [
      { ...messages(1)[0], raw: '{"id":"msg_0"' },
    ]);
    // Without raw=1 the payload stays lean: a reader wants the text.
    const lean = getMessages("demo", "ses_1");
    assert.equal("raw" in lean.data[0], false);
    assert.equal(lean.data[0].text, "message 0");
    // With raw=1 a row that is not valid JSON yields null rather than a crash
    // that takes the whole transcript page with it.
    const full = getMessages("demo", "ses_1", { raw: true });
    assert.deepEqual(full.data[0].raw, null);
  } finally {
    t.done();
  }
});

test("destroy marks what it keeps, and re-seeing a session clears the mark", () => {
  const t = fresh();
  try {
    upsertSession("demo", session());
    replaceMessages("demo", "ses_1", messages(3));
    upsertSession("demo", session({ id: "ses_2" }));

    const marked = markSourceDeleted("demo");
    assert.deepEqual(marked, { instance: "demo", marked: true, sessions: 2 });
    assert.equal(listSessions("demo").every((s) => s.sourceDeleted), true);
    assert.equal(instanceRows()[0].destroyed, 1);
    // The transcript survives: that is the point of the archive.
    assert.equal(getMessages("demo", "ses_1").total, 3);

    // An instance re-created under the same name, with its data volume, sees
    // the same session again: the mark clears, because the session is live.
    upsertSession("demo", session());
    // And the next sync, which is what upsertSeen models, says the instance
    // itself is alive again too.
    upsertSeen("demo", Date.now());
    assert.equal(sessionStored("demo", "ses_1").source_deleted, 0);
    assert.equal(sessionStored("demo", "ses_2").source_deleted, 1, "the other stays marked");
    assert.equal(instanceRows()[0].destroyed, 0, "the instance row says alive again");

    // An instance destroyed before its first sync has nothing to mark, and
    // inventing an empty "destroyed" row would only confuse the stats.
    const nothing = markSourceDeleted("ghost");
    assert.deepEqual(nothing, {
      instance: "ghost",
      marked: false,
      sessions: 0,
      skipped: "never archived",
    });
  } finally {
    t.done();
  }
});

test("live sessions list before the ones their sandbox left behind", () => {
  const t = fresh();
  try {
    upsertSession("demo", session({ id: "old", updated: 9000 }));
    upsertSession("demo", session({ id: "new", updated: 1000 }));
    markSourceDeleted("demo");
    upsertSession("demo", session({ id: "live", updated: 500 }));
    const ids = listSessions("demo", { limit: 10 }).map((s) => s.id);
    assert.equal(ids[0], "live", "a live session comes first, however old");
    assert.deepEqual([...ids.slice(1)].sort(), ["new", "old"]);
  } finally {
    t.done();
  }
});

test("sync state and stats count what an operator needs to see", () => {
  const t = fresh();
  try {
    syncMark("demo", { mode: "events" });
    syncMark("demo", { mode: "poll", error: "connection refused" });
    const rows = syncRows();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].mode, "poll");
    assert.equal(rows[0].error, "connection refused");

    upsertSession("demo", session());
    replaceMessages("demo", "ses_1", messages(7));
    upsertSeen("demo", Date.now());
    // A second instance that was synced, then destroyed: the real flow, so
    // its row exists and is counted among the destroyed.
    upsertSeen("other", Date.now());
    upsertSession("other", session({ id: "kept" }));
    markSourceDeleted("other");

    const s = stats();
    assert.equal(s.instances, 2);
    assert.equal(s.alive, 1);
    assert.equal(s.destroyed, 1);
    assert.equal(s.sessions, 2);
    assert.equal(s.deletedSessions, 1, "the destroyed instance's session is counted as kept");
    assert.ok(s.messages >= 7);
    assert.ok(s.bytes > 0, "the stats report the file the volume actually carries");
    assert.match(s.lastSync, /^\d{4}-\d{2}-\d{2}T/);
  } finally {
    t.done();
  }
});

test("the archive reopens on the same file and keeps its rows", () => {
  const t = fresh();
  try {
    upsertSession("demo", session());
    replaceMessages("demo", "ses_1", messages(3));
    markSourceDeleted("demo");
    closeSessions();
    openSessions(t.path);
    assert.equal(sessionExists("demo", "ses_1"), true);
    assert.equal(getMessages("demo", "ses_1").total, 3);
    // The mark is durable too: the sandbox being gone must outlive a restart.
    assert.equal(sessionStored("demo", "ses_1").source_deleted, 1);
  } finally {
    t.done();
  }
});

// --- usage --------------------------------------------------------------------

const DAY = 86_400_000;
const at = (iso) => Date.parse(iso);

test("usage is grouped by instance and UTC day, and the parts add up", () => {
  const t = fresh();
  try {
    upsertSession("demo", session({ id: "ses_a", updated: at("2026-11-24T09:00:00Z"), cost: 1.25, tokensIn: 100, tokensOut: 10 }));
    upsertSession("demo", session({ id: "ses_b", updated: at("2026-11-24T18:00:00Z"), cost: 2.75, tokensIn: 200, tokensOut: 20 }));
    upsertSession("demo", session({ id: "ses_c", updated: at("2026-11-25T01:00:00Z"), cost: 3, tokensIn: 300, tokensOut: 30 }));
    upsertSession("other", session({ id: "ses_d", updated: at("2026-11-24T12:00:00Z"), cost: 4, tokensIn: 400, tokensOut: 40 }));

    const range = usageRange({});
    const demoDay = range.rows.find((r) => r.instance === "demo" && r.day === "2026-11-24");
    assert.equal(demoDay.cost, 4);
    assert.equal(demoDay.tokensIn, 300);
    assert.equal(demoDay.sessions, 2);

    assert.equal(range.byInstance.demo.cost, 7);
    assert.equal(range.byInstance.demo.sessions, 3);
    assert.equal(range.byInstance.other.cost, 4);
    assert.equal(range.totals.cost, 11);
    assert.equal(range.totals.sessions, 4);
    // The series' own days sum to the same total: a chart that disagrees with
    // its own header is worse than no chart.
    const summed = range.rows.reduce((sum, r) => sum + r.cost, 0);
    assert.equal(summed, range.totals.cost);
  } finally {
    t.done();
  }
});

test("the usage window is half-open: since is in, until is out", () => {
  const t = fresh();
  try {
    const start = at("2026-11-24T00:00:00Z");
    upsertSession("demo", session({ id: "ses_before", updated: start - 1, cost: 1 }));
    upsertSession("demo", session({ id: "ses_inside", updated: start, cost: 2 }));
    upsertSession("demo", session({ id: "ses_after", updated: start + DAY, cost: 4 }));
    const range = usageRange({ since: start, until: start + DAY });
    assert.equal(range.totals.cost, 2, "only the session on the boundary belongs");
    assert.equal(range.totals.sessions, 1);
  } finally {
    t.done();
  }
});

test("a session with no timestamp is reported, and only an all-time scan counts it", () => {
  const t = fresh();
  try {
    upsertSession("demo", session({ id: "ses_dated", updated: at("2026-11-24T09:00:00Z"), cost: 2 }));
    upsertSession("demo", session({ id: "ses_undated", updated: 0, created: 0, cost: 5 }));

    const ranged = usageRange({ since: at("2026-11-01T00:00:00Z") });
    assert.equal(ranged.totals.cost, 2, "no timestamp means no day, so it cannot be inside a window");
    assert.deepEqual(ranged.undated, { cost: 5, tokensIn: 10, tokensOut: 2, sessions: 1 });

    const all = usageRange({ includeUndated: true });
    assert.equal(all.totals.cost, 7, "an all-time total must not lose it");
    assert.equal(all.totals.sessions, 2);
    assert.equal(all.undated.cost, 5, "and still says how much of it was undated");
  } finally {
    t.done();
  }
});

test("the usage index is migrated once, and opening the file again is a no-op", () => {
  const t = fresh();
  try {
    assert.equal(
      openSessions().prepare("PRAGMA user_version").get().user_version,
      SCHEMA_VERSION,
    );
    const index = openSessions()
      .prepare("PRAGMA index_list(sessions)")
      .all()
      .find((row) => row.name === "sessions_updated");
    assert.ok(index, "the range query needs an index on updated");

    // Re-opening an already-migrated file must not try to rewrite it.
    closeSessions();
    openSessions(t.path);
    assert.equal(
      openSessions().prepare("PRAGMA user_version").get().user_version,
      SCHEMA_VERSION,
    );
  } finally {
    t.done();
  }
});

// --- searching the archive ----------------------------------------------------

test("a transcript can be searched by word, prefix and phrase", () => {
  const t = fresh();
  try {
    upsertSession("demo", session({ id: "ses_1", title: "Deployment notes" }));
    replaceMessages("demo", "ses_1", [
      { id: "m1", type: "assistant", time: 1000, text: "the deployment failed because the token expired", raw: "{}" },
      { id: "m2", type: "user", time: 2000, text: "we redeployed after rotating the key", raw: "{}" },
    ]);
    upsertSeen("demo", 3000);

    // Prefix: "deploy" must find "deployment" and "redeployed" is a different
    // token, so it must not be counted as a second hit for the same word.
    const prefix = searchMessages("deploy");
    assert.equal(prefix.total, 1);
    assert.equal(prefix.results[0].session, "ses_1");
    assert.equal(prefix.results[0].title, "Deployment notes");
    assert.match(prefix.results[0].snippet, /\[deployment\]/);

    const both = searchMessages("rotating");
    assert.equal(both.total, 1);
    assert.match(both.results[0].snippet, /\[rotating\]/);

    // A phrase is just two quoted tokens ANDed, so it finds the pair.
    assert.equal(searchMessages("token expired").total, 1);
    assert.equal(searchMessages("token banana").total, 0);
  } finally {
    t.done();
  }
});

test("search is narrowed by instance and by time, and an empty query finds nothing", () => {
  const t = fresh();
  try {
    upsertSession("a", session({ id: "s1" }));
    upsertSession("b", session({ id: "s2" }));
    replaceMessages("a", "s1", [{ id: "m1", type: "user", time: 1000, text: "alpha beta", raw: "{}" }]);
    replaceMessages("b", "s2", [{ id: "m2", type: "user", time: 5000, text: "alpha gamma", raw: "{}" }]);

    assert.equal(searchMessages("alpha").total, 2);
    assert.equal(searchMessages("alpha", { instance: "a" }).total, 1);
    assert.equal(searchMessages("alpha", { instance: "a" }).results[0].instance, "a");

    const early = searchMessages("alpha", { since: 0, until: 2000 });
    assert.equal(early.total, 1);
    assert.equal(early.results[0].time, new Date(1000).toISOString());

    assert.equal(searchMessages("", {}).total, 0);
    // FTS5 syntax in the user's text is text, not an operator: "OR" is a word
    // that must also appear, so this finds nothing rather than widening to a
    // union - and a stray quote must not throw.
    assert.equal(searchMessages("alpha OR").total, 0);
    assert.equal(searchMessages('alpha"').total, 2);
  } finally {
    t.done();
  }
});

test("replacing a transcript removes the old text from the index", () => {
  const t = fresh();
  try {
    upsertSession("demo", session({ id: "ses_1" }));
    replaceMessages("demo", "ses_1", [{ id: "m1", type: "user", time: 1000, text: "the old wording", raw: "{}" }]);
    assert.equal(searchMessages("wording").total, 1);
    replaceMessages("demo", "ses_1", [{ id: "m1", type: "user", time: 1000, text: "the new wording", raw: "{}" }]);
    assert.equal(searchMessages("old").total, 0);
    assert.equal(searchMessages("new").total, 1);
  } finally {
    t.done();
  }
});

test("the instance summary counts what the archive holds, destroyed first-class", () => {
  const t = fresh();
  try {
    upsertSession("live", session({ id: "s1", cost: 1, tokensIn: 10, tokensOut: 1 }));
    replaceMessages("live", "s1", [
      { id: "m1", type: "user", time: 1000, text: "one", raw: "{}" },
      { id: "m2", type: "assistant", time: 2000, text: "two", raw: "{}" },
    ]);
    upsertSeen("live", 3000);
    upsertSession("gone", session({ id: "s2", cost: 2, tokensIn: 20, tokensOut: 2 }));
    markSourceDeleted("gone");

    const rows = listInstanceSummaries();
    assert.equal(rows.length, 2);
    const live = rows.find((r) => r.name === "live");
    assert.equal(live.sessions, 1);
    assert.equal(live.messages, 2);
    assert.equal(live.cost, 1);
    assert.equal(live.keptSessions, 0);
    assert.equal(live.destroyed, false);
    const gone = rows.find((r) => r.name === "gone");
    assert.equal(gone.destroyed, true);
    assert.equal(gone.keptSessions, 1);
    // A destroyed instance sorts after a live one: what is running is the more
    // urgent question, and a gone source is still there when you scroll.
    assert.ok(rows.indexOf(live) < rows.indexOf(gone));
  } finally {
    t.done();
  }
});

test("one session reads back with its source's fate, and an export returns every message", () => {
  const t = fresh();
  try {
    upsertSession("demo", session({ id: "ses_1" }));
    replaceMessages("demo", "ses_1", [
      { id: "m1", type: "user", time: 1000, text: "one", raw: JSON.stringify({ id: "m1" }) },
      { id: "m2", type: "assistant", time: 2000, text: "two", raw: JSON.stringify({ id: "m2" }) },
    ]);
    upsertSeen("demo", 3000);
    assert.equal(getSession("demo", "ses_1").title, "Deploy notes");
    assert.equal(getSession("demo", "ses_1").instanceDestroyed, false);
    assert.equal(getSession("demo", "nope"), null);

    assert.equal(exportMessages("demo", "ses_1").length, 2);
    assert.equal(exportMessages("demo", "ses_1").at(-1).text, "two");
    assert.equal(exportMessages("demo", "ses_1", { raw: true })[0].raw.id, "m1");

    markSourceDeleted("demo");
    assert.equal(getSession("demo", "ses_1").instanceDestroyed, true);
  } finally {
    t.done();
  }
});
