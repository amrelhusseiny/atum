// history-sync.js - keeping the session archive current.
//
// The instance is the source of truth; the console holds a replica. Two ways
// to learn that something changed, in order of preference:
//
//   1. The instance's event stream (`/api/event`, SSE). Any event means "look
//      again" - the payload is not trusted, only the fact that it arrived.
//      A short debounce coalesces a burst, then one poll fetches the change.
//   2. A poll: list the sessions, refetch only the ones the instance says
//      changed since they were last stored. This is also the fallback when the
//      stream cannot be opened, and the safety net when it has gone quiet.
//
// The engine never throws at its callers: a sync that fails is recorded in
// sync_state and retried on the next tick, because an archive that lags is
// recoverable and one that crashes the console is not.
import { k8s, NAMESPACE, INSTANCE_PREFIX } from "./core.js";
import { instanceRequest, instanceAuthHeader, instanceOrigin } from "./instances.js";
import { SESSION_LIST_LIMIT, makeEventParser, normaliseSession, normaliseMessage } from "./history.js";
import {
  openSessions,
  sessionStored,
  upsertSession,
  upsertSeen,
  replaceMessages,
  markSourceDeleted,
  syncMark,
  syncRows,
} from "./history-store.js";

// How often the reconcile tick runs, and the debounce for a burst of events.
export const TICK_MS = Number(process.env.HISTORY_TICK_MS || 60000);
const DEBOUNCE_MS = Number(process.env.HISTORY_DEBOUNCE_MS || 3000);
// A stream can look open and be half-dead. Anything that has not been polled
// for this long is polled, whatever its mode says.
const MAX_QUIET_MS = Number(process.env.HISTORY_MAX_QUIET_MS || 10 * 60000);
// How long to wait for the pre-destroy full sync. Destroy must always win:
// the archive is best effort, the deletion is the operator's instruction.
const DESTROY_SYNC_TIMEOUT_MS = Number(process.env.HISTORY_DESTROY_TIMEOUT_MS || 20000);
// The instance API pages a transcript. Asking without a limit returns its
// default page - 50 - so an archive built that way silently lost everything
// after the fiftieth message of a long session. Ask for the largest page and
// follow the cursor; the cap only stops a runaway cursor from looping.
const MESSAGE_PAGE_SIZE = 200;
const MESSAGE_PAGE_MAX = 100;

// Names whose destroy has begun. The pre-destroy sync runs forced; every
// other sync (the tick, an event debounce) is refused, because a sync after
// the mark would call upsertSeen and quietly set destroyed back to 0 - which
// is exactly how seven destroyed instances still read as alive.
const destroying = new Set();

const states = new Map();

function ensure(name) {
  let state = states.get(name);
  if (!state) {
    state = { mode: "off", controller: null, timer: null, busy: false, lastSync: 0 };
    states.set(name, state);
  }
  return state;
}

// --- polling ------------------------------------------------------------------

/**
 * Poll one instance: list its sessions, store every row, and refetch the
 * transcript of each session the instance says changed since it was stored
 * (or that was never fetched). With `full`, everything is refetched.
 *
 * `request` is injectable so the engine is testable without a cluster.
 */
/** Every page of a transcript, oldest first. */
async function fetchTranscript(name, id, request) {
  const items = [];
  let cursor = "";
  for (let page = 0; page < MESSAGE_PAGE_MAX; page += 1) {
    const query = `?limit=${MESSAGE_PAGE_SIZE}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
    const payload = await request(
      name,
      `/api/session/${encodeURIComponent(id)}/message${query}`,
    );
    const data = Array.isArray(payload?.data) ? payload.data : Array.isArray(payload) ? payload : [];
    items.push(...data);
    const next = payload?.cursor?.next || "";
    if (!next || next === cursor || data.length === 0) break;
    cursor = next;
  }
  return items;
}

export async function syncInstance(name, { request = instanceRequest, full = false, force = false } = {}) {
  // A destroy is in progress: only its own final sync may write.
  if (destroying.has(name) && !force) {
    return { instance: name, skipped: true, reason: "being destroyed" };
  }
  const state = ensure(name);
  if (state.busy) return { instance: name, skipped: true };
  state.busy = true;
  try {
    openSessions();
    const at = Date.now();
    const body = await request(name, `/api/session?limit=${SESSION_LIST_LIMIT}&order=desc`);
    const list = Array.isArray(body?.data) ? body.data : Array.isArray(body) ? body : [];
    let refetched = 0;
    let messages = 0;
    let stored = 0;
    for (const raw of list) {
      const session = normaliseSession(raw);
      if (!session) continue;
      const prev = sessionStored(name, session.id);
      upsertSession(name, session);
      stored += 1;
      if (full || !prev || prev.updated < session.updated || prev.synced === 0) {
        const items = await fetchTranscript(name, session.id, request);
        // The normalised fields are for reading; the raw payload is kept whole,
        // because the archive's job is to remember what it was given.
        const rows = items
          .map((m) => {
            const n = normaliseMessage(m);
            return n ? { ...n, raw: JSON.stringify(m) } : null;
          })
          .filter(Boolean);
        replaceMessages(name, session.id, rows);
        refetched += 1;
        messages += rows.length;
      }
    }
    upsertSeen(name, at);
    state.lastSync = at;
    syncMark(name, { mode: state.mode === "events" ? "events" : "poll", at });
    return { instance: name, sessions: stored, refetched, messages, at };
  } catch (err) {
    syncMark(name, { mode: state.mode === "events" ? "events" : "poll", error: err.message || String(err), at: Date.now() });
    throw err;
  } finally {
    state.busy = false;
  }
}

/** Poll every running instance now. Used by the operator route and the tick. */
export async function syncAll({ request = instanceRequest } = {}) {
  // Only what the operator asked to archive. An explicit sync of one instance
  // is still allowed - see the route - because that is a deliberate act.
  const names = (await archivedInstances()).archived;
  const results = [];
  for (const name of names) {
    try {
      results.push(await syncInstance(name, { request }));
    } catch (err) {
      results.push({ instance: name, error: err.message || String(err) });
    }
  }
  return { instances: results, at: new Date().toISOString() };
}

// The names of instances with a pod right now, and which of them the archive
// is meant to hold. Deliberately a cheap listing rather than listInstances():
// the tick runs every minute and does not need metrics, secrets or passwords
// to know which deployments are awake.
//
// The archive switch is read here, from the deployment's own annotation, in
// the one place the engine decides what to sync: an instance created with the
// archive off is never subscribed to, never polled, and never merged - its
// sessions stay in the sandbox, which is what asking for it means. An instance
// from before the switch has no annotation, and is not archived.
export async function archivedInstances() {
  const deps = await k8s(
    `/apis/apps/v1/namespaces/${NAMESPACE}/deployments?labelSelector=app.kubernetes.io/name%3Datum-sandbox`,
  ).catch(() => ({ items: [] }));
  const awake = (deps.items || []).filter((d) => (d.spec?.replicas || 0) > 0);
  const name = (d) => d.metadata?.labels?.["app.kubernetes.io/instance"];
  return {
    running: awake.map(name).filter(Boolean),
    archived: awake
      .filter((d) => d.metadata?.annotations?.["atum.dev/archive"] === "true")
      .map(name)
      .filter(Boolean),
  };
}


// --- the event stream ---------------------------------------------------------

// A burst of events becomes one poll, a little after the first of them: the
// poll is cheap and idempotent, and re-listing per event is not.
function touch(name) {
  const state = ensure(name);
  if (state.timer) return;
  state.timer = setTimeout(() => {
    state.timer = null;
    syncInstance(name).catch(() => {});
  }, DEBOUNCE_MS);
  state.timer.unref?.();
}

/**
 * Subscribe to one instance's event stream. Runs until the stream ends or
 * fails, then leaves the instance in poll mode for the next tick to resubscribe.
 * Aborting the controller is the deliberate way to stop.
 */
export async function watchEvents(name) {
  const state = ensure(name);
  const controller = new AbortController();
  state.controller = controller;
  try {
    // requireAwake happens inside: a sleeping instance has no stream to read.
    const header = await instanceAuthHeader(name);
    const res = await fetch(`${instanceOrigin(name)}/api/event`, {
      headers: { authorization: header, accept: "text/event-stream" },
      signal: controller.signal,
    });
    if (!res.ok || !res.body) throw new Error(`the event stream answered HTTP ${res.status}`);
    state.mode = "events";
    syncMark(name, { mode: "events" });
    const parser = makeEventParser();
    for await (const chunk of res.body) {
      // Any event is a signal to look; none of them is trusted for content.
      for (const _event of parser.push(Buffer.from(chunk).toString("utf8"))) touch(name);
      if (states.get(name) !== state || state.controller !== controller) break;
    }
  } catch (err) {
    if (!controller.signal.aborted) {
      state.mode = "poll";
      syncMark(name, { mode: "poll", error: err.message || String(err) });
    }
  } finally {
    if (states.get(name) === state && state.controller === controller) {
      state.controller = null;
      // The stream ended, deliberately or not: the tick will either resubscribe
      // or keep polling, whichever it decides next time around.
      if (state.mode === "events") state.mode = "off";
    }
  }
}

function stopFor(name) {
  const state = states.get(name);
  if (!state) return;
  if (state.timer) {
    clearTimeout(state.timer);
    state.timer = null;
  }
  if (state.controller) {
    state.controller.abort();
    state.controller = null;
  }
  state.mode = "off";
}

// --- the tick -----------------------------------------------------------------

/**
 * Reconcile once: subscribe to streams that are down, stop the ones whose
 * instance is no longer running, and poll anything stale or in fallback mode.
 */
export async function historyTick() {
  const { running: awake, archived } = await archivedInstances();
  const running = new Set(awake);
  const wanted = new Set([...archived].filter((name) => !destroying.has(name)));
  for (const name of [...states.keys()]) {
    // Asleep, or the operator turned the archive off: either way, stop.
    if (!wanted.has(name)) stopFor(name);
  }
  for (const name of wanted) {
    const state = ensure(name);
    if (state.mode === "off") watchEvents(name).catch(() => {});
    const quiet = Date.now() - state.lastSync > MAX_QUIET_MS;
    if (state.mode === "poll" || quiet) {
      syncInstance(name).catch(() => {});
    }
  }
  return wanted;
}

/** Start the reconcile loop. Called once at console boot. */
export function startHistoryLoop() {
  historyTick().catch(() => {});
  const timer = setInterval(() => {
    historyTick().catch(() => {});
  }, TICK_MS);
  timer.unref?.();
  return timer;
}

// --- destruction ---------------------------------------------------------------

/**
 * Is this instance meant to be archived? Read from the deployment's own
 * annotation, which is what the tick uses too - one answer, one place.
 *
 * A missing annotation means "no": an instance from before the switch existed
 * was never copied, and destroy must not start copying it now.
 *
 * An unreadable deployment is **not** "no". Collapsing a timeout or a 502
 * into the same answer as an operator's decision would silently skip the one
 * copy that can never be retried, because the sandbox is deleted next. So only
 * a 404 - the deployment genuinely absent - answers false; every other failure
 * is thrown, and the caller reports it like a failed copy.
 */
export async function archiveEnabled(name, { k8s: k8sCall = k8s } = {}) {
  const dep = await k8sCall(
    `/apis/apps/v1/namespaces/${NAMESPACE}/deployments/${INSTANCE_PREFIX}${name}`,
  ).catch((err) => {
    if (err?.status === 404) return null;
    throw err;
  });
  return dep?.metadata?.annotations?.["atum.dev/archive"] === "true";
}

/**
 * The last chance to copy an instance's history before it goes. Best effort
 * with a hard timeout - destroy must never wait on the archive - and the rows
 * are marked `source_deleted` either way, because kept-but-stale beats gone.
 *
 * But only for an instance the operator asked to archive. Every other path
 * honours the switch (the tick, syncAll); without this check the one path that
 * runs when it can no longer be undone would quietly copy a sandbox that was
 * created with the archive off - the switch inverted at the last moment, with
 * nothing to show for it.
 */
export function beginDestroy(name) {
  destroying.add(name);
  stopFor(name);
}

export function endDestroy(name) {
  destroying.delete(name);
}

export function isDestroying(name) {
  return destroying.has(name);
}

export async function syncBeforeDestroy(name, { request = instanceRequest, archived = archiveEnabled } = {}) {
  beginDestroy(name);
  try {
    if (!(await archived(name))) {
      // Not marked `source_deleted` either: there is nothing of ours to mark,
      // and inventing a "destroyed instance with no history" row would make the
      // stats claim the archive holds something it never had.
      return { instance: name, marked: false, sessions: 0, skipped: "not archived" };
    }
    await Promise.race([
      syncInstance(name, { request, full: true, force: true }),
      new Promise((_, reject) => {
        const t = setTimeout(() => reject(new Error("the pre-destroy sync timed out")), DESTROY_SYNC_TIMEOUT_MS);
        t.unref?.();
      }),
    ]);
  } catch (err) {
    // Inside the try on purpose: a deployment that cannot be read is a failed
    // copy, and destroy still has to happen. Reported, not swallowed.
    console.error(`history: the pre-destroy sync of '${name}' failed: ${err.message}`);
    syncMark(name, { mode: "poll", error: err.message || String(err) });
  }
  return markSourceDeleted(name);
}

// The engine's own view, for the status route: what each instance is doing
// and when it last succeeded. The store holds the durable facts; this adds
// the live mode the process knows.
export function engineRows() {
  const rows = syncRows();
  return rows.map((r) => {
    const state = states.get(r.name);
    return {
      name: r.name,
      mode: state?.mode === "events" ? "events" : r.mode || "off",
      lastRun: r.last_run ? new Date(r.last_run).toISOString() : "",
      error: r.error || "",
    };
  });
}

// Tests use these to reset the in-memory bookkeeping between cases.
export function resetEngine() {
  for (const name of [...states.keys()]) stopFor(name);
  states.clear();
  destroying.clear();
}
