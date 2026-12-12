// core.send, the metrics cache and the usage cache. These are the pieces that
// make the console fast; a regression in them is invisible in a screenshot.
import test from "node:test";
import assert from "node:assert/strict";
import { gunzipSync } from "node:zlib";
import { send } from "../lib/core.js";
import { clearPodMetrics, podMetrics } from "../lib/metrics.js";
import { clearUsageCache, usageSummary } from "../lib/instances.js";

function fakeResponse({ method = "GET", accept = "" } = {}) {
  return {
    status: 0,
    headers: {},
    body: null,
    headersSent: false,
    req: { method, headers: { "accept-encoding": accept } },
    writeHead(status, headers = {}) {
      this.status = status;
      this.headers = { ...headers };
      this.headersSent = true;
    },
    end(chunk) {
      this.body = chunk === undefined ? null : Buffer.from(chunk);
    },
  };
}

test("send gzips a large JSON body when the client accepts gzip", () => {
  const res = fakeResponse({ accept: "gzip, deflate" });
  const body = { rows: Array.from({ length: 200 }, (_, i) => ({ i, text: "x".repeat(20) })) };
  send(res, 200, body);
  assert.equal(res.headers["content-encoding"], "gzip");
  assert.equal(res.headers.vary, "accept-encoding");
  assert.equal(res.headers["cache-control"], "no-store");
  assert.equal(res.headers["content-length"], res.body.length);
  assert.deepEqual(JSON.parse(gunzipSync(res.body).toString("utf8")), body);
});

test("send leaves a small body and a non-gzip client alone", () => {
  const small = fakeResponse({ accept: "gzip" });
  send(small, 200, { ok: true });
  assert.equal(small.headers["content-encoding"], undefined);
  assert.equal(small.headers.vary, undefined);
  assert.deepEqual(JSON.parse(small.body.toString("utf8")), { ok: true });

  const noGzip = fakeResponse({ accept: "identity" });
  const body = { rows: Array.from({ length: 200 }, (_, i) => i) };
  send(noGzip, 200, body);
  assert.equal(noGzip.headers["content-encoding"], undefined);
  assert.deepEqual(JSON.parse(noGzip.body.toString("utf8")), body);
});

test("send keeps HEAD and 304 bodies empty", () => {
  const head = fakeResponse({ method: "HEAD", accept: "gzip" });
  send(head, 200, { rows: Array.from({ length: 200 }, (_, i) => i) });
  assert.equal(head.body, null);
  assert.ok(head.headers["content-length"] > 0);

  const notModified = fakeResponse();
  send(notModified, 304, undefined);
  assert.equal(notModified.body, null);
  assert.equal(notModified.headers["content-length"], 0);
});

test("the metrics cache reads once within its TTL", async () => {
  clearPodMetrics();
  let calls = 0;
  const fetchMetrics = async () => {
    calls += 1;
    return { items: [{ metadata: { name: `pod-${calls}` } }] };
  };
  let clock = 1000;
  const now = () => clock;
  const first = await podMetrics({ fetchMetrics, now });
  const second = await podMetrics({ fetchMetrics, now });
  assert.equal(calls, 1);
  assert.equal(first, second);
  clock += 6000;
  await podMetrics({ fetchMetrics, now });
  assert.equal(calls, 2);
});

test("concurrent metrics reads share one request", async () => {
  clearPodMetrics();
  let calls = 0;
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const fetchMetrics = async () => {
    calls += 1;
    await gate;
    return { items: [] };
  };
  const a = podMetrics({ fetchMetrics });
  const b = podMetrics({ fetchMetrics });
  release();
  await Promise.all([a, b]);
  assert.equal(calls, 1);
});

test("a failed metrics read returns an empty list and is retried", async () => {
  clearPodMetrics();
  let calls = 0;
  const fetchMetrics = async () => {
    calls += 1;
    if (calls === 1) throw new Error("metrics down");
    return { items: [{ metadata: { name: "pod" } }] };
  };
  assert.deepEqual(await podMetrics({ fetchMetrics, now: () => 0 }), { items: [] });
  const recovered = await podMetrics({ fetchMetrics, now: () => 9000 });
  assert.equal(recovered.items.length, 1);
  assert.equal(calls, 2);
});

test("usage is cached, forced to refresh, and shares one flight", async () => {
  clearUsageCache();
  let instanceCalls = 0;
  const readInstances = async () => {
    instanceCalls += 1;
    return [
      {
        name: "demo",
        ready: true,
      },
      { name: "cold", ready: false },
    ];
  };
  const readUsage = async (name) => ({
    name,
    available: true,
    sessions: 2,
    prompts: 3,
    steps: 4,
    tokens: { input: 5, output: 6, reasoning: 0, cache: { read: 0, write: 0 } },
    cost: 0.5,
    tools: { calls: 1, succeeded: 1, failed: 0, unfinished: 0 },
    models: [],
  });
  let clock = 0;
  const now = () => clock;
  const first = await usageSummary({ readInstances, readUsage, now });
  assert.equal(instanceCalls, 1);
  assert.equal(first.totals.instances, 1);
  assert.equal(first.totals.prompts, 3);
  const second = await usageSummary({ readInstances, readUsage, now });
  assert.equal(second, first);
  assert.equal(instanceCalls, 1);
  clock += 31_000;
  await usageSummary({ readInstances, readUsage, now });
  assert.equal(instanceCalls, 2);
  await usageSummary({ force: true, readInstances, readUsage, now });
  assert.equal(instanceCalls, 3);
});

test("without a cluster the default metrics read is empty, not a throw", async () => {
  clearPodMetrics();
  const body = await podMetrics();
  assert.deepEqual(body, { items: [] });
});
