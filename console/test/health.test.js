// "Is this instance okay, and since when" - the rules, without a cluster.
import test from "node:test";
import assert from "node:assert/strict";
import { CRASHLOOP_RESTARTS, SEVERITY, STATES, instanceHealth, summarise, transition } from "../lib/health.js";

const NOW = Date.parse("2026-11-15T12:00:00Z");
const row = (extra = {}) => ({
  ready: true,
  readyReplicas: 1,
  replicas: 1,
  restarts: 0,
  phase: "Running",
  lastCrash: null,
  created: "2026-11-15T09:00:00Z",
  ...extra,
});

test("a ready, quiet instance is ok", () => {
  const h = instanceHealth(row(), NOW);
  assert.equal(h.state, "ok");
  assert.equal(h.reason, "ready");
  assert.equal(SEVERITY[h.state], "accent");
});

test("asleep is a deliberate state, not a fault", () => {
  const h = instanceHealth(row({ hibernated: true, ready: false, readyReplicas: 0 }), NOW);
  assert.equal(h.state, "asleep");
  // It must not be coloured like something is wrong.
  assert.equal(SEVERITY.asleep, "muted");
});

test("a brand new instance is starting, not down", () => {
  // Without this, every create flashes red for the first few seconds, which
  // trains the reader to ignore red.
  const fresh = instanceHealth(
    row({ ready: false, readyReplicas: 0, created: new Date(NOW - 20_000).toISOString() }),
    NOW,
  );
  assert.equal(fresh.state, "starting");
  // A pending pod is starting however old it claims to be.
  const pending = instanceHealth(row({ ready: false, readyReplicas: 0, phase: "Pending" }), NOW);
  assert.equal(pending.state, "starting");
});

test("an old instance with no ready replica is down, and says why", () => {
  const h = instanceHealth(row({ ready: false, readyReplicas: 0 }), NOW);
  assert.equal(h.state, "down");
  assert.match(h.reason, /no ready replica/);
  // With a crash, the reason is the crash rather than a generic message.
  const crashed = instanceHealth(
    row({
      ready: false,
      readyReplicas: 0,
      lastCrash: { reason: "OOMKilled", exitCode: 137, finishedAt: "2026-11-15T11:00:00Z", oom: true },
    }),
    NOW,
  );
  assert.equal(crashed.state, "down");
  assert.match(crashed.reason, /OOMKilled/);
  assert.match(crashed.reason, /137/);
  // "Since" is the crash, so the page can say how long it has been down.
  assert.equal(crashed.since, "2026-11-15T11:00:00Z");
});

test("ready but restarting over and over is crash looping", () => {
  const h = instanceHealth(
    row({
      restarts: CRASHLOOP_RESTARTS,
      lastCrash: { reason: "Error", exitCode: 1, finishedAt: "2026-11-15T11:30:00Z", oom: false },
    }),
    NOW,
  );
  assert.equal(h.state, "crashloop");
  assert.match(h.reason, new RegExp(`${CRASHLOOP_RESTARTS} restarts`));
  // Ready-but-looping is its own state: it is up right now, which is exactly
  // why the restart count has to be said out loud.
  assert.equal(SEVERITY.crashloop, "signal");
});

test("ready after one crash is degraded, not ok", () => {
  const h = instanceHealth(
    row({
      restarts: 1,
      lastCrash: { reason: "OOMKilled", exitCode: 137, finishedAt: "2026-11-15T11:00:00Z", oom: true },
    }),
    NOW,
  );
  assert.equal(h.state, "degraded");
  assert.match(h.reason, /recovered from OOMKilled/);
  assert.match(h.reason, /1 restart/);
});

test("the summary finds the worst state", () => {
  const s = summarise(
    [
      row(),
      row({ hibernated: true, ready: false, readyReplicas: 0 }),
      row({ ready: false, readyReplicas: 0 }),
    ],
    NOW,
  );
  assert.equal(s.worst, "down");
  assert.equal(s.healthy, false);
  assert.equal(s.counts.ok, 1);
  assert.equal(s.counts.asleep, 1);
  // All fine, or all asleep, is healthy.
  assert.equal(summarise([row()], NOW).healthy, true);
  assert.equal(summarise([row({ hibernated: true, ready: false })], NOW).healthy, true);
  assert.equal(summarise([], NOW).worst, "ok");
});

test("a transition is reported once, and only when the state changed", () => {
  const down = { state: "down", reason: "no ready replica" };
  // The first observation is a change from "nothing known": an instance that is
  // already broken when the console starts is worth recording.
  assert.deepEqual(transition(undefined, down), { from: null, to: "down", reason: "no ready replica" });
  // The same state twice is not.
  assert.equal(transition(down, down), null);
  const t = transition(down, { state: "ok", reason: "ready" });
  assert.deepEqual(t, { from: "down", to: "ok", reason: "ready" });
  assert.equal(transition(down, undefined), null);
});

test("every state is known, ordered worst first, and coloured", () => {
  assert.deepEqual(STATES, ["down", "crashloop", "starting", "degraded", "asleep", "ok"]);
  for (const s of STATES) {
    assert.ok(SEVERITY[s], `${s} has a severity`);
  }
  // The order is used to pick the worst, so down must come first.
  assert.equal(STATES[0], "down");
});
