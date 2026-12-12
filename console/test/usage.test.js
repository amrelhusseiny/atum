// Usage: the durable half merged with the live half.
//
// The regression this file exists for: every sandbox was destroyed after a
// laptop restart, and the Usage tab went to zero, because the totals were only
// ever a snapshot of running instances. The archive had the numbers the whole
// time. These tests hold the merge to three promises - it survives destroy, it
// never counts a session twice, and its daily series adds up to its own total.
import test from "node:test";
import assert from "node:assert/strict";
import { clearUsageCache, usageSummary } from "../lib/instances.js";

const NOW = Date.parse("2026-11-27T12:00:00.000Z");
const now = () => NOW;
const ZERO = { cost: 0, tokensIn: 0, tokensOut: 0, sessions: 0 };

function archiveOf({ rows = [], byInstance = {}, undated = ZERO } = {}) {
  const totals = { ...ZERO };
  for (const row of rows) {
    totals.cost += row.cost;
    totals.tokensIn += row.tokensIn;
    totals.tokensOut += row.tokensOut;
    totals.sessions += row.sessions;
  }
  return { rows, byInstance, totals, undated };
}

function liveOf(over = {}) {
  return {
    name: "demo",
    available: true,
    sessions: 1,
    prompts: 1,
    steps: 2,
    tokens: { input: 100, output: 10, reasoning: 0, cache: { read: 0, write: 0 } },
    cost: 1,
    tools: { calls: 1, succeeded: 1, failed: 0, unfinished: 0 },
    models: [],
    activity: [],
    ...over,
  };
}

const one = (name, ready = true) => ({ name, ready });

test("a destroyed instance's spend is still in the total", async () => {
  clearUsageCache();
  const out = await usageSummary({
    now,
    readInstances: async () => [],
    readUsage: async () => {
      throw new Error("a destroyed instance must not be asked for live stats");
    },
    readArchive: () =>
      archiveOf({
        rows: [{ instance: "daily-digest", day: "2026-11-24", cost: 4.44, tokensIn: 10_000, tokensOut: 500, sessions: 1 }],
        byInstance: { "daily-digest": { cost: 4.44, tokensIn: 10_000, tokensOut: 500, sessions: 1 } },
      }),
  });

  assert.equal(out.totals.instances, 1);
  assert.equal(out.totals.cost, 4.44);
  assert.equal(out.totals.tokens.input, 10_000);
  assert.equal(out.instances[0].name, "daily-digest");
  assert.equal(out.instances[0].source, "archive");
  assert.equal(out.instances[0].available, false);
  // The whole point: the row is not a placeholder saying "no stats".
  assert.equal(out.instances[0].cost, 4.44);
});

test("a session in both stores is counted once, and the larger wins", async () => {
  clearUsageCache();
  const archive = archiveOf({
    rows: [{ instance: "demo", day: "2026-11-27", cost: 8, tokensIn: 80, tokensOut: 8, sessions: 4 }],
    byInstance: { demo: { cost: 8, tokensIn: 80, tokensOut: 8, sessions: 4 } },
  });
  const out = await usageSummary({
    now,
    readInstances: async () => [one("demo")],
    readUsage: async () => liveOf({ cost: 10, sessions: 5, tokens: { input: 90, output: 9, reasoning: 0, cache: { read: 0, write: 0 } } }),
    readArchive: () => archive,
  });
  assert.equal(out.totals.cost, 10, "live is ahead: 10, not 18");
  assert.equal(out.totals.sessions, 5);
  assert.equal(out.instances[0].source, "live");
});

test("the archive wins when the instance has since deleted a session", async () => {
  clearUsageCache();
  const archive = archiveOf({
    rows: [{ instance: "demo", day: "2026-11-24", cost: 6, tokensIn: 60, tokensOut: 6, sessions: 3 }],
    byInstance: { demo: { cost: 6, tokensIn: 60, tokensOut: 6, sessions: 3 } },
  });
  const out = await usageSummary({
    now,
    readInstances: async () => [one("demo")],
    readUsage: async () => liveOf({ cost: 2, sessions: 1, tokens: { input: 20, output: 2, reasoning: 0, cache: { read: 0, write: 0 } } }),
    readArchive: () => archive,
  });
  assert.equal(out.totals.cost, 6, "the only surviving copy of the deleted session");
  assert.equal(out.totals.sessions, 3);
});

test("the same window goes to both sides", async () => {
  clearUsageCache();
  let liveWindow = null;
  let archiveWindow = null;
  const since = Date.parse("2026-11-01T00:00:00.000Z");
  const until = Date.parse("2026-11-28T00:00:00.000Z");
  await usageSummary({
    now,
    since,
    until,
    readInstances: async () => [one("demo")],
    readUsage: async (name, window) => {
      liveWindow = window;
      return liveOf();
    },
    readArchive: (window) => {
      archiveWindow = window;
      return archiveOf();
    },
  });
  assert.deepEqual(liveWindow, { from: since, to: until });
  assert.deepEqual(archiveWindow, { since, until, includeUndated: false });
});

test("all time is the open window both sides understand", async () => {
  clearUsageCache();
  let liveWindow = null;
  let archiveWindow = null;
  await usageSummary({
    now,
    readInstances: async () => [one("demo")],
    readUsage: async (name, window) => {
      liveWindow = window;
      return liveOf();
    },
    readArchive: (window) => {
      archiveWindow = window;
      return archiveOf();
    },
  });
  assert.deepEqual(liveWindow, { from: undefined, to: undefined });
  assert.equal(archiveWindow.includeUndated, true);
});

test("the daily series adds up to the total, with the unsynced minute on today", async () => {
  clearUsageCache();
  const archive = archiveOf({
    rows: [{ instance: "demo", day: "2026-11-24", cost: 8, tokensIn: 80, tokensOut: 8, sessions: 4 }],
    byInstance: { demo: { cost: 8, tokensIn: 80, tokensOut: 8, sessions: 4 } },
  });
  const out = await usageSummary({
    now,
    readInstances: async () => [one("demo")],
    readUsage: async () => liveOf({ cost: 10, sessions: 5, tokens: { input: 90, output: 9, reasoning: 0, cache: { read: 0, write: 0 } } }),
    readArchive: () => archive,
  });
  const summed = out.series.reduce((sum, day) => sum + day.cost, 0);
  assert.ok(Math.abs(summed - out.totals.cost) < 1e-9, `${summed} should equal ${out.totals.cost}`);
  assert.equal(out.series.find((day) => day.date === "2026-11-24").cost, 8);
  assert.equal(out.series.find((day) => day.date === "2026-11-27").cost, 2);
});

test("a live instance with no archived history still lands on today", async () => {
  clearUsageCache();
  const out = await usageSummary({
    now,
    readInstances: async () => [one("fresh")],
    readUsage: async () => liveOf({ name: "fresh", cost: 3 }),
    readArchive: () => archiveOf(),
  });
  assert.equal(out.totals.cost, 3);
  assert.deepEqual(out.series, [
    { date: "2026-11-27", cost: 3, tokens: { input: 100, output: 10 }, sessions: 1 },
  ]);
});

test("an instance with nothing to report is a placeholder, not a total", async () => {
  clearUsageCache();
  const out = await usageSummary({
    now,
    readInstances: async () => [one("demo"), one("cold", false)],
    readUsage: async () => liveOf(),
    readArchive: () => archiveOf(),
  });
  assert.equal(out.totals.instances, 1, "only the instance with numbers counts");
  const cold = out.instances.find((row) => row.name === "cold");
  assert.equal(cold.source, "none");
  assert.equal(cold.cost, 0);
});

test("the cache is per window, and force re-reads it", async () => {
  clearUsageCache();
  let calls = 0;
  const readUsage = async () => {
    calls += 1;
    return liveOf();
  };
  const base = {
    now,
    readInstances: async () => [one("demo")],
    readUsage,
    readArchive: () => archiveOf(),
  };
  const first = await usageSummary(base);
  const again = await usageSummary(base);
  assert.equal(again, first, "the cached object is returned, not a copy");
  assert.equal(calls, 1);

  const other = await usageSummary({ ...base, since: Date.parse("2026-11-01T00:00:00.000Z") });
  assert.notEqual(other, first, "a different window is a different answer");
  assert.equal(calls, 2);

  await usageSummary({ ...base, force: true });
  assert.equal(calls, 3);
});

test("a window in the past does not invent a live delta", async () => {
  clearUsageCache();
  const archive = archiveOf({
    rows: [{ instance: "demo", day: "2026-11-24", cost: 8, tokensIn: 80, tokensOut: 8, sessions: 4 }],
    byInstance: { demo: { cost: 8, tokensIn: 80, tokensOut: 8, sessions: 4 } },
  });
  const out = await usageSummary({
    now,
    since: Date.parse("2026-11-20T00:00:00.000Z"),
    until: Date.parse("2026-11-25T00:00:00.000Z"),
    readInstances: async () => [one("demo")],
    readUsage: async () => liveOf({ cost: 10 }),
    readArchive: () => archive,
  });
  assert.equal(out.totals.cost, 10, "the totals still take the larger reading");
  assert.equal(out.partial, false);
  assert.equal(out.series.find((day) => day.date === "2026-11-27"), undefined);
});

test("the range and the undated count are reported, not implied", async () => {
  clearUsageCache();
  const out = await usageSummary({
    now,
    since: Date.parse("2026-11-01T00:00:00.000Z"),
    readInstances: async () => [],
    readUsage: async () => liveOf(),
    readArchive: () =>
      archiveOf({ undated: { cost: 1.5, tokensIn: 5, tokensOut: 1, sessions: 2 } }),
  });
  assert.equal(out.range.since, "2026-11-01T00:00:00.000Z");
  assert.equal(out.range.until, "");
  assert.equal(out.range.all, false);
  assert.deepEqual(out.undated, { cost: 1.5, tokensIn: 5, tokensOut: 1, sessions: 2 });
});
