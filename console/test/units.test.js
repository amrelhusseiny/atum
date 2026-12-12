// The logic that can be tested without a cluster: names, hosts, limits,
// template rendering, agent routing, and the metrics arithmetic.
//
// Run with: node --test console/test
import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_MEMORY,
  appHost,
  appName,
  instanceName,
  memoryLimit,
  pageMessages,
  promptStatus,
  render,
  usageBytes,
  usageMillicores,
} from "../lib/units.js";

test("appHost puts the app under the instance", () => {
  assert.equal(appHost("demo", "blog", "example.test"), "blog.demo.example.test");
  assert.equal(appHost("demo", "api", "example.test"), "api.demo.example.test");
});

test("appName accepts a dns label, refuses what would break a host", () => {
  assert.equal(appName("blog"), "blog");
  assert.equal(appName("my-app-2"), "my-app-2");
  assert.equal(appName("BLOG"), "blog", "lowercased");
  assert.equal(appName(""), "app", "the default");
  assert.throws(() => appName("code"), /console's own name/);
  assert.throws(() => appName("bad_name"), /dns label/);
  assert.throws(() => appName("-lead"), /dns label/);
  assert.throws(() => appName("trail-"), /dns label/);
  assert.throws(() => appName("a".repeat(41)), /dns label/);
});

test("instanceName is a dns label and nothing else", () => {
  assert.equal(instanceName("demo-1"), "demo-1");
  assert.throws(() => instanceName("Demo"), /invalid instance name/);
  assert.throws(() => instanceName("demo_1"), /invalid instance name/);
  assert.throws(() => instanceName(""), /invalid instance name/);
});

test("memoryLimit keeps the value it was given and refuses the impossible", () => {
  assert.equal(memoryLimit(""), DEFAULT_MEMORY);
  assert.equal(memoryLimit(undefined), DEFAULT_MEMORY);
  assert.equal(memoryLimit("512Mi"), "512Mi");
  assert.equal(memoryLimit("8Gi"), "8Gi");
  assert.equal(memoryLimit("2G"), "2G");
  assert.throws(() => memoryLimit("lots"), /not a memory limit/);
  assert.throws(() => memoryLimit("0"), /not a memory limit/);
  assert.throws(() => memoryLimit("32Gi"), /more than 24Gi/);
});

test("render substitutes every placeholder and leaves the rest alone", () => {
  const out = render("a {{X}} b {{Y}} {{X}} c {{UNKNOWN}}", { X: "1", Y: "2" });
  assert.equal(out, "a 1 b 2 1 c {{UNKNOWN}}");
  assert.equal(render("no placeholders", { X: "1" }), "no placeholders");
  assert.equal(render("{{A}}", { A: "" }), "");
});

test("usageBytes reads the unit the metrics api used", () => {
  assert.equal(usageBytes("1024Ki"), 1024 * 1024);
  assert.equal(usageBytes("512Mi"), 512 * 1024 ** 2);
  assert.equal(usageBytes("2Gi"), 2 * 1024 ** 3);
  assert.equal(usageBytes("1000"), 1000);
  assert.equal(usageBytes(undefined), 0);
});

test("usageMillicores handles millicores and nanocores", () => {
  assert.equal(usageMillicores("250m"), 250);
  assert.equal(usageMillicores("16632520n"), 16.63252);
  assert.equal(usageMillicores("0"), 0);
  assert.equal(usageMillicores(undefined), 0);
});

test("pageMessages reads from the beginning and caps one page", () => {
  const list = ["a", "b", "c", "d", "e"];
  assert.deepEqual(pageMessages(list, 2, 0), { data: ["a", "b"], total: 5, nextCursor: 2 });
  assert.deepEqual(pageMessages(list, 2, 2), { data: ["c", "d"], total: 5, nextCursor: 4 });
  assert.deepEqual(pageMessages(list, 2, 4), { data: ["e"], total: 5, nextCursor: null });
  assert.deepEqual(pageMessages(list, 2, 99), { data: [], total: 5, nextCursor: null });
  assert.equal(pageMessages(list).data.length, 5);
  assert.equal(pageMessages(Array.from({ length: 250 }, (_, i) => i), 999).data.length, 200);
});

test("promptStatus does not call an error finish completed", () => {
  assert.equal(promptStatus("stop"), "completed");
  assert.equal(promptStatus(null), "completed");
  assert.equal(promptStatus("error"), "error");
  assert.equal(promptStatus("length"), "error");
  assert.equal(promptStatus("error", "timeout"), "timeout");
});
