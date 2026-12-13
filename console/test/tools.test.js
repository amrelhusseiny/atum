// The MCP tools are a view of the v1 API, not a second implementation. This
// catches a tool that points at a path the public contract does not have.
import test from "node:test";
import assert from "node:assert/strict";
import { TOOLS, toolAllowedFor, validate } from "../lib/tools.js";
import { openapi } from "../lib/v1.js";
import { KNOWN_GAPS } from "../lib/openapi.js";

const sample = {
  instance: "demo",
  name: "demo",
  id: "notes",
  provider: "commandcode",
  model: "deepseek/deepseek-v4-flash",
  text: "hello",
  session: "ses_test",
  port: 8080,
  query: "",
  limit: 1,
  cursor: 0,
  tail: 1,
  path: "",
  waitSeconds: 0,
};

test("every tool maps to a documented v1 path", () => {
  const paths = openapi("http://example.test").paths;
  // A tool whose route the implementation does not serve is a known bug, not
  // a reason to document a route that does not exist. Only the gaps declared
  // in lib/openapi.js may be missing; anything new fails this test.
  const known = new Set(
    KNOWN_GAPS.filter((g) => g.surface === "v1").map((g) => g.path),
  );
  assert.equal(TOOLS.length, 24);
  for (const tool of TOOLS) {
    const request = tool.request(sample);
    // Every placeholder the tools use: an instance is {name}, a document is
    // {id}. Without the second, a rag tool produced "/documents/" and the check
    // reported a missing path rather than a missing argument.
    const path = String(request.path)
      .split("?")[0]
      .replace(/\/demo(?![\w-])/g, "/{name}")
      .replace(/\/notes(?![\w-])/g, "/{id}");
    const full = `/api/v1${path}`;
    if (known.has(full)) {
      assert.equal(Boolean(paths[full]), false, `${full} is listed as a gap but is documented`);
      continue;
    }
    const operations = paths[full];
    assert.ok(operations, `${tool.name} points at ${full}, which is not in the OpenAPI document`);
    assert.ok(
      operations[String(request.method).toLowerCase()],
      `${tool.name} uses ${request.method} ${full}, which is not documented`,
    );
  }
});

test("sleep and wake are write tools with the right path", () => {
  const sleep = TOOLS.find((t) => t.name === "console_hibernate_instance");
  const wake = TOOLS.find((t) => t.name === "console_wake_instance");
  assert.ok(sleep && wake, "sleep/wake tools are missing");
  assert.deepEqual(sleep.scopes, ["write"]);
  assert.deepEqual(wake.scopes, ["write"]);
  assert.equal(sleep.request({ instance: "demo" }).path, "/instances/demo/hibernate");
  assert.equal(wake.request({ instance: "demo" }).path, "/instances/demo/wake");
  assert.equal(sleep.request({ instance: "demo" }).method, "POST");
  assert.equal(wake.request({ instance: "demo" }).method, "POST");
});

test("console_expose can unpublish through the documented DELETE", () => {
  const tool = TOOLS.find((item) => item.name === "console_expose");
  const request = tool.request({ ...sample, remove: true });
  assert.equal(request.method, "DELETE");
  assert.equal(request.path, "/instances/demo/expose/8080");
});

test("every tool name is unique and every request returns a method and path", () => {
  const names = TOOLS.map((t) => t.name);
  assert.equal(new Set(names).size, names.length, "a tool name is repeated");
  for (const tool of TOOLS) {
    const req = tool.request(sample);
    assert.ok(req.method, `${tool.name} has no method`);
    assert.ok(String(req.path).startsWith("/"), `${tool.name} has a bad path`);
    assert.ok(tool.description && tool.description.length > 20, `${tool.name} needs a description`);
  }
});

test("the memory tools build the requests the console routes expect", () => {
  const tool = (name) => TOOLS.find((t) => t.name === name);

  // put: the body carries only what was given, so an omitted field is not sent
  // as an empty string that would blank a title.
  const put = tool("rag_put").request({ id: "notes", text: "hello" });
  assert.equal(put.method, "PUT");
  assert.equal(put.path, "/rag/documents/notes");
  assert.deepEqual(put.body, { text: "hello" });
  const full = tool("rag_put").request({
    id: "notes",
    text: "hello",
    title: "T",
    tags: ["a"],
    source: "s",
  });
  assert.deepEqual(full.body, { text: "hello", title: "T", tags: ["a"], source: "s" });
  // Scope and ifVersion travel only when given: an omitted scope means "keep
  // the existing one", not "move it to shared".
  const guarded = tool("rag_put").request({ id: "notes", text: "hello", scope: "team-a", ifVersion: 0 });
  assert.deepEqual(guarded.body, { text: "hello", scope: "team-a", ifVersion: 0 });

  // get: with and without a version.
  assert.equal(tool("rag_get").request({ id: "notes" }).path, "/rag/documents/notes");
  assert.equal(
    tool("rag_get").request({ id: "notes", version: 2 }).path,
    "/rag/documents/notes/versions/2",
  );
  // version 0 is a value, not "absent".
  assert.equal(tool("rag_get").request({ id: "notes", version: 0 }).path, "/rag/documents/notes/versions/0");

  // list: no filters means no query string.
  assert.equal(tool("rag_list").request({}).path, "/rag/documents");
  assert.equal(tool("rag_list").request({ tag: "ops" }).path, "/rag/documents?tag=ops");
  assert.equal(tool("rag_list").request({ limit: 5, offset: 10 }).path, "/rag/documents?limit=5&offset=10");

  // search: every optional filter travels, and anyTag=false is sent rather than
  // dropped.
  const search = tool("rag_search").request({ query: "q", tags: ["a"], anyTag: false, minScore: 0.2, limit: 3 });
  assert.equal(search.method, "POST");
  assert.deepEqual(search.body, { query: "q", limit: 3, tags: ["a"], anyTag: false, minScore: 0.2 });
  assert.deepEqual(tool("rag_search").request({ query: "q" }).body, { query: "q" });
  const exactSearch = tool("rag_search").request({ query: "q", mode: "hybrid", minMargin: 0.01, scope: "team-a" });
  assert.deepEqual(exactSearch.body, { query: "q", mode: "hybrid", minMargin: 0.01, scope: "team-a" });

  // batch read and literal scan are their own calls, not a loop over rag_get.
  const batch = tool("rag_get_many").request({ ids: ["a", "b"] });
  assert.equal(batch.method, "POST");
  assert.equal(batch.path, "/rag/documents/batch");
  assert.deepEqual(batch.body, { ids: ["a", "b"] });
  const scan = tool("rag_scan").request({ term: "RAG_SCHEMA_VERSION", scope: "team-a", caseSensitive: true });
  assert.equal(scan.method, "POST");
  assert.equal(scan.path, "/rag/scan");
  assert.deepEqual(scan.body, { term: "RAG_SCHEMA_VERSION", scope: "team-a", caseSensitive: true });

  // delete and status.
  assert.equal(tool("rag_delete").request({ id: "notes" }).method, "DELETE");
  assert.equal(tool("rag_status").request({}).path, "/rag/status");
});

test("memory is a separate capability from instances", () => {
  // A token that may read instances must not silently gain memory access, and
  // the role matrix is what decides.
  const byName = Object.fromEntries(TOOLS.map((t) => [t.name, t.capability]));
  assert.equal(byName.rag_search, "rag:read");
  assert.equal(byName.rag_put, "rag:write");
  assert.equal(byName.rag_delete, "rag:delete");
  assert.equal(byName.console_run_prompt, "instances:prompt");
  // An agent may write memory but not erase it.
  const agent = { role: "agent" };
  assert.equal(toolAllowedFor(agent, TOOLS.find((t) => t.name === "rag_put")), true);
  assert.equal(toolAllowedFor(agent, TOOLS.find((t) => t.name === "rag_delete")), false);
  // A viewer may search but not write.
  const viewer = { role: "viewer" };
  assert.equal(toolAllowedFor(viewer, TOOLS.find((t) => t.name === "rag_search")), true);
  assert.equal(toolAllowedFor(viewer, TOOLS.find((t) => t.name === "rag_put")), false);
});

test("validate refuses a wrong type before a request reaches a pod", () => {
  // Deliberately small validation, but every type guard is a branch a caller
  // can reach: a string where an integer belongs should be refused here, not
  // discovered by the instance as a 400 nobody can act on.
  const tool = { inputSchema: { properties: {
    n: { type: "integer" }, s: { type: "string" }, b: { type: "boolean" },
    o: { type: "object" }, a: { type: "array" },
  } } };
  assert.equal(validate(tool, { n: 1, s: "x", b: true, o: {}, a: [] }), null);
  assert.match(validate(tool, { n: "1" }), /must be an integer/);
  assert.match(validate(tool, { n: 1.5 }), /must be an integer/);
  assert.match(validate(tool, { s: 1 }), /must be a string/);
  assert.match(validate(tool, { b: "true" }), /must be a boolean/);
  assert.match(validate(tool, { o: [] }), /must be an object/);
  assert.match(validate(tool, { a: "x" }), /must be an array/);
  // An unknown key is not validated, and a null value is "not given".
  assert.equal(validate(tool, { unknown: 5, s: null }), null);
  // The argument must be an object at all.
  assert.match(validate(tool, null), /must be a JSON object/);
  assert.match(validate(tool, []), /must be a JSON object/);
});
