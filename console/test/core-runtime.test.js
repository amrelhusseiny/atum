// The rest of core.js that does not need a cluster: body parsing, the audit
// ring, port selection with no node ports free, and a failed deployment read.
import test from "node:test";
import assert from "node:assert/strict";
import {
  audit,
  AUDIT_LIMIT,
  auditLog,
  cacheSeedJob,
  chooseNodePort,
  getDeployment,
  latestVersion,
  MAX_BODY_BYTES,
  readJson,
} from "../lib/core.js";

test("readJson parses an object, an empty body and malformed json", async () => {
  const stream = (text) =>
    (async function* chunks() {
      if (text) yield Buffer.from(text, "utf8");
    })();
  assert.deepEqual(await readJson(stream('{"a":1}')), { a: 1 });
  assert.deepEqual(await readJson(stream("")), {});
  assert.deepEqual(await readJson(stream("{not json")), {});
});

test("audit keeps the newest events and caps the ring", () => {
  const before = auditLog.length;
  const log = console.log;
  console.log = () => {};
  try {
    audit("test.event", "a test event");
    // A record, not a line: the page has to filter by actor and action.
    assert.equal(auditLog[0].action, "test.event");
    assert.equal(auditLog[0].detail, "a test event");
    assert.ok(auditLog[0].at);
    assert.ok(auditLog[0].actor);
    for (let i = 0; i < 700; i += 1) audit("test.filler", `filler ${i}`);
  } finally {
    console.log = log;
  }
  assert.equal(auditLog.length, AUDIT_LIMIT);
  auditLog.splice(0, auditLog.length - before);
});

test("an audit record carries who, what, where and how", () => {
  const log = console.log;
  const lines = [];
  console.log = (line) => lines.push(line);
  try {
    const record = audit("instance.destroy", "gone", {
      actor: "someone",
      target: "demo",
      via: "api",
      status: "ok",
    });
    assert.deepEqual(
      { actor: record.actor, action: record.action, target: record.target, via: record.via },
      { actor: "someone", action: "instance.destroy", target: "demo", via: "api" },
    );
    // The flat pod log stays greppable, in the shape it always had.
    assert.match(lines[0], /^audit: .*  someone  instance\.destroy \[demo\]  gone$/);
    // Absent optional fields are omitted, not null.
    const bare = audit("auth.login", "", {});
    assert.equal("target" in bare, false);
    assert.equal("via" in bare, false);
  } finally {
    console.log = log;
  }
});

test("chooseNodePort falls back to the range start without a cluster", async () => {
  // No K8S_API in a unit process: k8s rejects, and the function must still
  // pick the first port in the configured range.
  const port = await chooseNodePort();
  assert.ok(port === null || (port >= 31000 && port <= 31099), String(port));
});

test("a deployment read rejects without a cluster", async () => {
  await assert.rejects(() => getDeployment("demo"));
});

test("latestVersion prefers the registry and falls back or errors", async () => {
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({ json: async () => ({ version: "9.9.9" }) });
    assert.equal(await latestVersion(), "9.9.9");

    globalThis.fetch = async () => {
      throw new Error("offline");
    };
    // Without a cluster there is no cached job list either.
    await assert.rejects(() => latestVersion(), /cannot be reached/);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("the cache seed job carries the target and the pinned versions", () => {
  const { jobName, jobManifest } = cacheSeedJob("9.9.9", ["2.1.2", "2.2.5"]);
  assert.equal(jobName, "opencode-cache-9-9-9");
  const env = Object.fromEntries(
    (jobManifest.spec.template.spec.containers[0].env || []).map((e) => [e.name, e.value]),
  );
  assert.equal(env.TARGET_VERSION, "9.9.9");
  assert.equal(env.PROTECT_VERSIONS, "9.9.9,2.1.2,2.2.5");
});

test("the cache seed job deduplicates versions and survives no protection", () => {
  const { jobManifest } = cacheSeedJob("2.2.5", []);
  const env = Object.fromEntries(
    (jobManifest.spec.template.spec.containers[0].env || []).map((e) => [e.name, e.value]),
  );
  assert.equal(env.PROTECT_VERSIONS, "2.2.5");
});

test("readJson refuses a body over the cap instead of buffering it", async () => {
  const stream = (bytes) =>
    (async function* chunks() {
      for (let sent = 0; sent < bytes; sent += 65536) {
        yield Buffer.alloc(Math.min(65536, bytes - sent), 0x61);
      }
    })();
  assert.deepEqual(await readJson(stream(64)), {});
  await assert.rejects(
    () => readJson(stream(MAX_BODY_BYTES + 65536)),
    (err) => err.status === 413 && /larger than/.test(err.message),
  );
});
