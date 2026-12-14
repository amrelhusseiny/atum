// The sync engine's decisions, without a cluster: an injected `request` stands
// in for the instance API, and the archive lives on a temp file.
//
// What matters here is the cost contract: a session the instance says has not
// changed is never refetched, and destroying an instance is the one time
// everything is, because there will not be another chance.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.HISTORY_DEBOUNCE_MS = "10";

const { openSessions, closeSessions, sessionStored, stats, syncRows } = await import(
  "../lib/history-store.js"
);
const { syncInstance, syncBeforeDestroy, resetEngine, beginDestroy, endDestroy, isDestroying } = await import(
  "../lib/history-sync.js"
);

function fresh() {
  const dir = mkdtempSync(join(tmpdir(), "sync-test-"));
  const path = join(dir, "sessions.db");
  openSessions(path);
  return {
    path,
    done() {
      resetEngine();
      closeSessions();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

// A fake instance API. Calls are counted, because the whole point of the
// engine is to make few of them. The sessions array and the transcript map
// are returned too, so a test can make the instance "report a change".
function fakeApi({ sessions = [], messagesBySession = {}, pagesBySession = {} } = {}) {
  const calls = [];
  const request = async (name, path) => {
    calls.push(path);
    const list = path.match(/^\/api\/session\/([^/]+)\/message(?:\?(.*))?$/);
    if (list) {
      const id = decodeURIComponent(list[1]);
      if (pagesBySession[id]) {
        const cursor = new URLSearchParams(list[2] || "").get("cursor") || "";
        return pagesBySession[id][cursor] || { data: [] };
      }
      return { data: messagesBySession[id] || [] };
    }
    return { data: sessions };
  };
  return { request, calls, sessions, messagesBySession };
}

const sessionRow = (id, updated, over = {}) => ({
  id,
  title: `session ${id}`,
  agent: "build",
  time: { created: 100, updated },
  cost: 0,
  tokens: { input: 1, output: 1 },
  ...over,
});

test("a first sync stores the sessions and fetches every transcript", async () => {
  const t = fresh();
  try {
    const api = fakeApi({
      sessions: [sessionRow("ses_1", 500), sessionRow("ses_2", 600)],
      messagesBySession: { ses_1: [{ id: "m1", type: "user", time: { created: 5 }, text: "hi" }] },
    });
    const result = await syncInstance("demo", { request: api.request });
    assert.equal(result.sessions, 2);
    assert.equal(result.refetched, 2, "nothing was stored yet, so everything is fetched");
    assert.equal(result.messages, 1);
    assert.equal(sessionStored("demo", "ses_1").messages, 1);
    assert.equal(sessionStored("demo", "ses_2").messages, 0, "an empty transcript is a stored fact");
    // The archive records its own state, so the panel can say how fresh it is.
    assert.equal(syncRows()[0].name, "demo");
  } finally {
    t.done();
  }
});

test("an unchanged session is never refetched", async () => {
  const t = fresh();
  try {
    const api = fakeApi({
      sessions: [sessionRow("ses_1", 500)],
      messagesBySession: { ses_1: [{ id: "m1", type: "user", time: { created: 5 }, text: "hi" }] },
    });
    await syncInstance("demo", { request: api.request });
    const before = api.calls.length;
    const again = await syncInstance("demo", { request: api.request });
    assert.equal(again.refetched, 0, "the instance says nothing changed");
    assert.equal(api.calls.length - before, 1, "exactly the list call, nothing more");
    // The transcript is still there: not refetched is not lost.
    assert.equal(sessionStored("demo", "ses_1").messages, 1);
  } finally {
    t.done();
  }
});

test("a session the instance says changed is refetched, and only that one", async () => {
  const t = fresh();
  try {
    // The array is shared with the fake: mutating it is how the instance
    // "reports a change".
    const sessions = [sessionRow("ses_1", 500), sessionRow("ses_2", 700)];
    const api = fakeApi({
      sessions,
      messagesBySession: {
        ses_1: [{ id: "m1", type: "user", time: { created: 5 }, text: "hi" }],
        ses_2: [{ id: "m2", type: "assistant", time: { created: 6 }, text: "hello" }],
      },
    });
    await syncInstance("demo", { request: api.request });
    // ses_2 gets a new message: its `updated` moves.
    sessions[1] = sessionRow("ses_2", 900);
    api.messagesBySession.ses_2.push({ id: "m3", type: "user", time: { created: 7 }, text: "again" });
    const result = await syncInstance("demo", { request: api.request });
    assert.equal(result.refetched, 1);
    assert.equal(result.messages, 2);
    assert.equal(sessionStored("demo", "ses_2").messages, 2);
    assert.equal(sessionStored("demo", "ses_1").messages, 1, "the untouched one costs nothing");
  } finally {
    t.done();
  }
});

test("a full sync refetches everything, changed or not", async () => {
  const t = fresh();
  try {
    const api = fakeApi({
      sessions: [sessionRow("ses_1", 500), sessionRow("ses_2", 600)],
      messagesBySession: { ses_1: [{ id: "m1", type: "user", time: { created: 5 }, text: "hi" }] },
    });
    await syncInstance("demo", { request: api.request });
    const result = await syncInstance("demo", { request: api.request, full: true });
    assert.equal(result.refetched, 2, "full means full");
  } finally {
    t.done();
  }
});

test("a sync that fails is recorded, not thrown away", async () => {
  const t = fresh();
  try {
    const failing = async () => {
      throw Object.assign(new Error("fetch failed"), { status: 502 });
    };
    await assert.rejects(() => syncInstance("demo", { request: failing }), /fetch failed/);
    const row = syncRows().find((r) => r.name === "demo");
    assert.ok(row, "the failure left its mark in the engine state");
    assert.match(row.error, /fetch failed/);
    assert.equal(row.mode, "poll", "with no stream to trust, the mode is the fallback");
  } finally {
    t.done();
  }
});

test("a payload the instance cannot explain is skipped, not stored", async () => {
  const t = fresh();
  try {
    const api = fakeApi({
      sessions: [sessionRow("ses_1", 500), { title: "no id, not a session" }],
      messagesBySession: { ses_1: [{ id: "m1", type: "user", time: { created: 5 }, text: "hi" }] },
    });
    const result = await syncInstance("demo", { request: api.request });
    assert.equal(result.sessions, 1, "an entry without an id cannot be fetched back");
  } finally {
    t.done();
  }
});

test("destroy copies everything once, then marks what it keeps", async () => {
  const t = fresh();
  try {
    const sessions = [sessionRow("ses_1", 500)];
    const api = fakeApi({
      sessions,
      messagesBySession: { ses_1: [{ id: "m1", type: "user", time: { created: 5 }, text: "hi" }] },
    });
    // An ordinary sync first: the archive knows the instance.
    await syncInstance("demo", { request: api.request });
    // The instance gained a message that no tick has seen yet.
    sessions[0] = sessionRow("ses_1", 900);
    api.messagesBySession.ses_1.push({ id: "m2", type: "assistant", time: { created: 6 }, text: "hello" });

    const result = await syncBeforeDestroy("demo", { request: api.request, archived: async () => true });
    // The last-chance copy was full, so the unsent message was caught.
    assert.deepEqual(result, { instance: "demo", marked: true, sessions: 1 });
    assert.equal(sessionStored("demo", "ses_1").messages, 2);
    assert.equal(sessionStored("demo", "ses_1").source_deleted, 1);
    assert.equal(stats().destroyed, 1);
    assert.equal(stats().messages, 2, "kept, not deleted");
  } finally {
    t.done();
  }
});

test("destroy still marks when the instance is already unreachable", async () => {
  const t = fresh();
  try {
    const api = fakeApi({
      sessions: [sessionRow("ses_1", 500)],
      messagesBySession: { ses_1: [{ id: "m1", type: "user", time: { created: 5 }, text: "hi" }] },
    });
    await syncInstance("demo", { request: api.request });
    // The pod is going, going... the last-chance sync finds nobody home.
    const gone = async () => {
      throw new Error("connection refused");
    };
    const result = await syncBeforeDestroy("demo", { request: gone, archived: async () => true });
    // The rows are marked kept-from-a-destroyed-source either way: the
    // archive must never turn a destroy into a deletion.
    assert.deepEqual(result, { instance: "demo", marked: true, sessions: 1 });
    assert.equal(sessionStored("demo", "ses_1").source_deleted, 1);
    assert.equal(stats().messages, 1, "what was already copied is still there");
  } finally {
    t.done();
  }
});

test("destroy never archives an instance the operator opted out", async () => {
  const t = fresh();
  try {
    // An instance created with the archive off. Nothing has ever copied it, and
    // destroy is the last moment anything could - which is exactly why the
    // switch has to be read here and not only in the tick.
    const api = fakeApi({
      sessions: [sessionRow("ses_1", 500)],
      messagesBySession: { ses_1: [{ id: "m1", type: "user", time: { created: 5 }, text: "hi" }] },
    });
    const result = await syncBeforeDestroy("demo", {
      request: api.request,
      archived: async () => false,
    });
    assert.deepEqual(result, {
      instance: "demo",
      marked: false,
      sessions: 0,
      skipped: "not archived",
    });
    // Not one session was fetched, not one row written, and no "destroyed
    // instance with no history" row invented either.
    assert.deepEqual(api.calls, [], "the instance was never asked");
    assert.equal(stats().sessions, 0);
    assert.equal(stats().instances, 0);
    assert.equal(stats().messages, 0);
  } finally {
    t.done();
  }
});

test("destroy skips the copy but still stops the engine for an unarchived instance", async () => {
  const t = fresh();
  try {
    // An archived instance first, so the engine is watching it.
    const api = fakeApi({
      sessions: [sessionRow("ses_1", 500)],
      messagesBySession: { ses_1: [{ id: "m1", type: "user", time: { created: 5 }, text: "hi" }] },
    });
    await syncInstance("demo", { request: api.request });
    const before = stats().sessions;
    // The operator turns the archive off, then destroys it.
    const result = await syncBeforeDestroy("demo", {
      request: api.request,
      archived: async () => false,
    });
    // What was already copied stays; nothing new is added, and the rows are
    // not marked, because the archive never claimed this instance.
    assert.equal(result.marked, false);
    assert.equal(stats().sessions, before, "destroy added nothing");
    assert.equal(stats().deletedSessions, 0, "and marked nothing");
  } finally {
    t.done();
  }
});

test("destroy of an instance the archive never saw is a no-op, not a row", async () => {
  const t = fresh();
  try {
    const gone = async () => {
      throw new Error("connection refused");
    };
    const result = await syncBeforeDestroy("ghost", { request: gone, archived: async () => true });
    // The ghost was never archived, so there is nothing to mark - and the
    // answer says which of the two reasons applied.
    assert.deepEqual(result, { instance: "ghost", marked: false, sessions: 0, skipped: "never archived" });
    assert.equal(stats().instances, 0, "nothing was invented to be destroyed");
  } finally {
    t.done();
  }
});

test("a concurrent sync is coalesced, not raced", async () => {
  const t = fresh();
  try {
    const api = fakeApi({
      sessions: [sessionRow("ses_1", 500)],
      messagesBySession: {},
    });
    // Two callers at once - a tick and an event - must produce one poll.
    const [a, b] = await Promise.all([
      syncInstance("demo", { request: api.request }),
      syncInstance("demo", { request: api.request }),
    ]);
    assert.equal(Boolean(a.skipped) !== Boolean(b.skipped), true, "exactly one ran");
    assert.equal(api.calls.filter((c) => c.includes("/message")).length <= 1, true);
  } finally {
    t.done();
  }
});

test("an unreadable switch is not an operator saying no", async () => {
  // The failure this pins: archiveEnabled collapsed a timeout or a 502 into
  // "not archived", so destroy skipped the one copy that can never be retried -
  // silently, because the next statement deletes the sandbox.
  const t = fresh();
  try {
    const api = fakeApi({
      sessions: [sessionRow("ses_1", 500)],
      messagesBySession: { ses_1: [{ id: "m1", type: "user", time: { created: 5 }, text: "hi" }] },
    });
    // The read fails the way k8s does: a throw with a status.
    const unreadable = async () => {
      throw Object.assign(new Error("the api server is restarting"), { status: 503 });
    };
    const result = await syncBeforeDestroy("demo", { request: api.request, archived: unreadable });
    // Destroy still happens - that is the operator's instruction - but the copy
    // is attempted rather than skipped, and the failure is recorded where the
    // panel can show it.
    // Nothing was copied, so there is nothing to mark: `marked` is a fact about
    // the store, not a report on the attempt.
    assert.equal(result.marked, false);
    const row = syncRows().find((r) => r.name === "demo");
    assert.match(row.error, /api server is restarting/, "the failure is recorded, not swallowed");
  } finally {
    t.done();
  }
});

test("a genuinely absent deployment is an opt-out, not an error", async () => {
  // 404 is the one answer that really means "there is nothing here": with the
  // deployment gone there is nothing to archive, so the answer is an opt-out.
  // Every other failure - including having no cluster at all, which the k8s
  // client reports as a status-less throw - must propagate, never collapse
  // into false. The k8s call is injected: the ambient environment (a stray
  // KUBERNETES_SERVICE_HOST) must never decide what this test does.
  const { archiveEnabled } = await import("../lib/history-sync.js");
  const absent = async () => {
    throw Object.assign(new Error("deployments.apps \"opencode-demo\" not found"), { status: 404 });
  };
  assert.equal(await archiveEnabled("demo", { k8s: absent }), false);
  const noCluster = async () => {
    throw new Error("no kubernetes api available");
  };
  await assert.rejects(() => archiveEnabled("demo", { k8s: noCluster }), /no kubernetes api available/);
  const withAnnotation = (value) => async () => ({
    metadata: { annotations: value === null ? {} : { "opencode.dev/archive": value } },
  });
  assert.equal(await archiveEnabled("demo", { k8s: withAnnotation("true") }), true);
  assert.equal(await archiveEnabled("demo", { k8s: withAnnotation("false") }), false);
  assert.equal(await archiveEnabled("demo", { k8s: withAnnotation(null) }), false);
});

test("a long transcript is read a page at a time, not cut at the default page", async () => {
  const t = fresh();
  try {
    // The instance API pages at 50 by default. Without a limit and a cursor the
    // archive silently kept only the first page - which is what it had done.
    const m = (id) => ({ id, type: "user", time: { created: 5 }, text: id });
    const api = fakeApi({
      sessions: [sessionRow("ses_long", 500)],
      pagesBySession: {
        ses_long: {
          "": { data: [m("m1"), m("m2")], cursor: { next: "c1" } },
          c1: { data: [m("m3")], cursor: { next: "" } },
        },
      },
    });
    const result = await syncInstance("demo", { request: api.request });
    assert.equal(result.messages, 3);
    assert.equal(sessionStored("demo", "ses_long").messages, 3);
    const pages = api.calls.filter((call) => call.includes("/message"));
    assert.equal(pages.length, 2);
    assert.match(pages[0], /limit=200/);
    assert.match(pages[1], /cursor=c1/);
  } finally {
    t.done();
  }
});

test("a sync is refused between the destroy mark and the deployment going", async () => {
  const t = fresh();
  try {
    const api = fakeApi({
      sessions: [sessionRow("ses_1", 500)],
      messagesBySession: { ses_1: [{ id: "m1", type: "user", time: { created: 5 }, text: "hi" }] },
    });
    beginDestroy("demo");
    assert.equal(isDestroying("demo"), true);
    const refused = await syncInstance("demo", { request: api.request });
    assert.equal(refused.skipped, true);
    assert.equal(api.calls.length, 0, "no request may run while the destroy is in flight");

    endDestroy("demo");
    assert.equal(isDestroying("demo"), false);
    const after = await syncInstance("demo", { request: api.request });
    assert.equal(after.sessions, 1);
  } finally {
    t.done();
  }
});
