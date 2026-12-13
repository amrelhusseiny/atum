// The authorization model, tested as a model.
//
// M2 found a fail-open branch in the console's request gate: an HTTP method
// with no capability rule was allowed through as long as the *path* had a rule
// for some other method. Two handlers were already in that hole (the terminal
// DELETE and the file proxy's HEAD). These tests state the invariants the gate
// is supposed to hold, so the hole is reproduced before it is closed and does
// not come back.
//
// They are deliberately split in two:
//   * the table/handler comparison reads the source that actually routes;
//   * the gate tests call `authorize`, the one function server.js and v1.js
//     call too, so they assert the shipped decision rather than a copy of it.
import test from "node:test";
import assert from "node:assert/strict";
import {
  ROUTE_CAPABILITIES,
  V1_CAPABILITIES,
  authorize,
  capabilityFor,
} from "../lib/access.js";
import { allowedV1, createV1, hashToken } from "../lib/v1.js";
import { adminAuthorized } from "../lib/admin-auth.js";
import {
  CONSOLE_PUBLIC,
  V1_PUBLIC,
  asCapabilityMethod,
  concrete,
  consoleHandlers,
  read,
  v1Handlers,
} from "./routes.js";

// The gate both surfaces call. server.js and v1.js use `authorize` too; this is
// the same call, so these assertions are about the shipped decision.
function consoleGate(method, path, actor) {
  return authorize(ROUTE_CAPABILITIES, method, path, actor);
}

// v1 answers 405 from `allowedV1` before the credential; for a method it does
// serve, the capability gate is the same `authorize` call.
function v1Gate(method, path, actor) {
  return authorize(V1_CAPABILITIES, method, path, actor);
}

const denied = (verdict) => verdict.ok === false;
const statusOf = (verdict) => (verdict.ok ? 200 : verdict.status);

const anon = null;
const viewer = { kind: "user", name: "viewer", role: "viewer" };
const operator = { kind: "user", name: "operator", role: "operator" };
const admin = { kind: "user", name: "admin", role: "admin" };
const agent = { kind: "token", name: "agent-token", role: "agent", instances: [] };
const scoped = (instances) => ({
  kind: "token",
  name: "scoped",
  role: "operator",
  instances,
});

// --- every route has a rule ------------------------------------------------

test("every method a console handler serves has a capability rule", () => {
  const missing = consoleHandlers
    .map(([method, path]) => [
      method,
      path,
      capabilityFor(ROUTE_CAPABILITIES, asCapabilityMethod(method), concrete(path)),
    ])
    .filter(([method, path, cap]) => !cap && !CONSOLE_PUBLIC.has(`${method} ${path}`));
  assert.deepEqual(
    missing,
    [],
    `handlers the table does not cover: ${missing.map(([m, p]) => `${m} ${p}`).join(", ")}`,
  );
});

test("every method a v1 handler serves has a capability rule", () => {
  const missing = v1Handlers
    .map(([method, path]) => [
      method,
      path,
      capabilityFor(V1_CAPABILITIES, asCapabilityMethod(method), concrete(path)),
    ])
    .filter(([method, path, cap]) => !cap && !V1_PUBLIC.has(`${method} ${path}`));
  assert.deepEqual(
    missing,
    [],
    `handlers the table does not cover: ${missing.map(([m, p]) => `${m} ${p}`).join(", ")}`,
  );
});

test("every v1 handler method is also in allowedV1, the 405 table", () => {
  // The 405 answer comes before authentication. A method the handler serves
  // but allowedV1 does not list never runs - or worse, runs through the gate's
  // no-rule branch. The two tables are written by hand and must agree.
  const wrong = [];
  for (const [method, path] of v1Handlers) {
    if (method === "HEAD") continue;
    const allow = allowedV1(path);
    if (allow && !allow.includes(method)) wrong.push(`${method} ${path}`);
  }
  assert.deepEqual(wrong, []);
});

test("every method allowedV1 lists has a capability rule", () => {
  // allowedV1 is what makes a method reachable at all. If it gains a method
  // that the capability table does not know, that method falls through the
  // gate's no-rule branch as allowed.
  const wrong = [];
  for (const [method, path] of v1Handlers) {
    if (path.startsWith("/api/v1/tokens")) continue; // password-gated before the gate
    if (V1_PUBLIC.has(`${method} ${path}`)) continue;
    const allow = allowedV1(path);
    if (!allow) continue;
    for (const listed of allow) {
      if (listed === "OPTIONS" || listed === "HEAD") continue;
      if (!capabilityFor(V1_CAPABILITIES, listed, path)) wrong.push(`${listed} ${path}`);
    }
  }
  assert.deepEqual([...new Set(wrong)], []);
});

// --- an unregistered method must fail closed -------------------------------

test("an unsupported method on a protected path is refused, not passed", () => {
  // PATCH is not a console method anywhere; /api/state is a protected path.
  // Today the gate treats "the path is known" as "no check needed".
  assert.ok(denied(consoleGate("PATCH", "/api/state", anon)), "anonymous PATCH reached the gate as allowed");
  assert.ok(denied(consoleGate("PATCH", "/api/state", admin)), "a caller with the right role still bypassed");
});

test("HEAD is checked as GET, not as an unregistered method", () => {
  // The file proxy answers HEAD; the table only says GET. Without the
  // normalisation the gate skipped both authentication and instances:files,
  // and an anonymous HEAD could probe a workspace file.
  assert.equal(statusOf(consoleGate("HEAD", "/i/demo/workspace/secret.txt", anon)), 401);
  assert.equal(statusOf(consoleGate("HEAD", "/i/demo/workspace/secret.txt", viewer)), 403);
  assert.equal(consoleGate("HEAD", "/i/demo/workspace/secret.txt", operator).ok, true);
});

test("an unknown path is refused, and a known path with a wrong method is a 405", () => {
  assert.ok(denied(consoleGate("GET", "/api/nope", admin)), "an unknown path was not refused");
  const wrong = consoleGate("PATCH", "/api/instances/demo/logs", admin);
  assert.equal(statusOf(wrong), 405, "a method the path does not serve must be a 405");
});

// --- the terminal route, which is the reported defect ----------------------

const TERMINAL = "/api/instances/demo/terminal";

test("an unauthenticated caller cannot delete a terminal", () => {
  assert.equal(statusOf(consoleGate("DELETE", TERMINAL, anon)), 401);
});

test("an authenticated caller without instances:shell cannot delete a terminal", () => {
  assert.equal(statusOf(consoleGate("DELETE", TERMINAL, viewer)), 403);
  assert.equal(statusOf(consoleGate("DELETE", TERMINAL, agent)), 403);
});

test("a token allowlisted to another instance cannot delete this instance's terminal", () => {
  assert.equal(statusOf(consoleGate("DELETE", TERMINAL, scoped(["other"]))), 403);
});

test("an operator with instances:shell can delete a terminal", () => {
  assert.equal(consoleGate("DELETE", TERMINAL, operator).ok, true);
  assert.equal(consoleGate("DELETE", TERMINAL, scoped(["demo"])).ok, true);
});

test("a terminal session belongs to the instance and the caller that opened it", () => {
  // A terminal is looked up by an id from the request body or query. The id
  // must not be a capability of its own: the session has to be bound to the
  // {name} in the path, or a token allowlisted to one instance can close a
  // shell on another. This is the seam the fix introduces; before it, every
  // terminal handler called `terminals.get(id)` with no comparison at all.
  const source = read("server.js");
  const helperAt = source.indexOf("function terminalFor(");
  assert.ok(
    helperAt >= 0,
    "terminal lookups are not bound to the path's instance and the opener",
  );
  // The helper needs one raw lookup; every other lookup must go through it.
  const helperEnd = source.indexOf("\n}", helperAt);
  const outside = helperEnd > helperAt
    ? source.slice(0, helperAt) + source.slice(helperEnd)
    : source;
  const unbound = [...outside.matchAll(/(?:const|let) \w+ = terminals\.get\(([^)]+)\);/g)]
    .map((m) => m[1])
    .filter((arg) => !String(arg).includes(","));
  assert.deepEqual(unbound, [], `raw terminal lookups remain: ${unbound.join(", ")}`);
});

// --- public endpoints are the named exceptions -----------------------------

// This drives createV1 directly. server.js routes only "/api/v1/", so the
// no-slash form is a separate routing finding; see the audit report.
test("the v1 handler's public endpoints answer without a token, and nothing else does", async () => {
  const ctx = fakeV1();
  for (const path of ["/api/v1/health", "/api/v1/openapi.json", "/api/v1/", "/api/v1"]) {
    const res = response();
    await ctx.handle(request("GET", path), res);
    assert.equal(res.statusCode, 200, `${path} should be public`);
  }
  for (const path of ["/api/v1/instances", "/api/v1/me", "/api/v1/models", "/api/v1/nope"]) {
    const res = response();
    await ctx.handle(request("GET", path), res);
    assert.equal(res.statusCode, 401, `${path} must require a token`);
  }
});

test("the two discovery path forms are the same public answer", async () => {
  const ctx = fakeV1();
  const plain = response();
  await ctx.handle(request("GET", "/api/v1"), plain);
  const slash = response();
  await ctx.handle(request("GET", "/api/v1/"), slash);
  assert.equal(plain.statusCode, 200);
  assert.equal(slash.statusCode, 200);
  assert.equal(plain.payload, slash.payload, "the alias must not drift from the canonical index");
  assert.deepEqual(allowedV1("/api/v1"), allowedV1("/api/v1/"));
  // The bug was in routing: server.js sent only the slash form to createV1, so
  // the canonical form hit the console gate. Both forms must go to one handler.
  const source = read("server.js");
  assert.match(source, /path === "\/api\/v1" \|\| path\.startsWith\("\/api\/v1\/"\)/);
});

test("the console's public routes are the ones handled before the gate", () => {
  // login, logout, liveness, readiness and the PWA shell. Everything under
  // /api/ that is not login/logout must be behind the gate.
  const source = read("server.js");
  for (const literal of ["/api/login", "/api/logout", "/healthz", "/livez"]) {
    assert.ok(source.includes(`path === "${literal}"`), `${literal} is not routed`);
  }
  const gateAt = source.indexOf("const actor = caller ?");
  for (const literal of ["/api/login", "/api/logout", "/healthz", "/livez"]) {
    assert.ok(
      source.indexOf(`path === "${literal}"`) < gateAt,
      `${literal} is not before the capability gate`,
    );
  }
});

test("delegated mounts are authorized by the console gate, not by the sub-router", () => {
  // /api/rag and /api/history are dispatched to their own modules after the
  // gate. Their paths live in the same table, so a capability cannot be
  // enforced inside one mount and forgotten in the other.
  assert.equal(consoleGate("GET", "/api/history/status", viewer).ok, true);
  assert.equal(consoleGate("DELETE", "/api/rag/documents/notes", viewer).status, 403);
  assert.equal(consoleGate("DELETE", "/api/rag/documents/notes", agent).status, 403);
  assert.equal(consoleGate("DELETE", "/api/rag/documents/notes", operator).ok, true);
  assert.equal(consoleGate("DELETE", "/api/rag/documents/notes", admin).ok, true);
});

// --- v1 method and unknown-path behaviour ----------------------------------

test("v1 answers 405 for an unserved method before it asks for a token", async () => {
  const ctx = fakeV1();
  const res = response();
  await ctx.handle(request("PUT", "/api/v1/instances"), res);
  assert.equal(res.statusCode, 405);
  assert.match(res.headers.allow || "", /GET/);
});

test("v1 token management needs the console password, not a capability", async () => {
  // A token cannot mint or revoke another token, so this door is the console
  // password (or an admin session), checked before the bearer-token gate. An
  // unset password used to make that check `true`; it must refuse instead.
  const ctx = fakeV1();
  for (const [method, path, body] of [
    ["GET", "/api/v1/tokens", {}],
    ["POST", "/api/v1/tokens", { name: "sneaky" }],
    ["GET", "/api/v1/tokens/viewer", {}],
    ["DELETE", "/api/v1/tokens/viewer", {}],
  ]) {
    const res = response();
    // A valid token, even an administrative one, is not this credential.
    await ctx.handle(request(method, path, { headers: bearer("viewer-token"), body }), res);
    assert.equal(res.statusCode, 401, `${method} ${path} must refuse a bearer token`);
  }

  // A signed-in admin is the other accepted form, with no password on the URL.
  const session = fakeV1({ admin: true });
  const listed = response();
  await session.handle(request("GET", "/api/v1/tokens"), listed);
  assert.equal(listed.statusCode, 200);

  // The configured console password still works.
  const open = fakeV1({ password: true });
  const allowedRes = response();
  await open.handle(request("GET", "/api/v1/tokens"), allowedRes);
  assert.equal(allowedRes.statusCode, 200);
});

test("the administrative credential is the only door to token writes", () => {
  // The check lives in admin-auth.js, where it can be read without a server.
  const header = `Basic ${Buffer.from("opencode:secret").toString("base64")}`;
  const validCredentials = (name, secret, user, password) =>
    name === user && secret === password;
  const base = { authorization: header, user: "opencode", validCredentials };
  assert.equal(adminAuthorized({ ...base, password: "secret" }), true);
  assert.equal(adminAuthorized({ ...base, password: "" }), false, "an unset password is not a match");
  assert.equal(adminAuthorized({ ...base, password: "other" }), false);
  assert.equal(
    adminAuthorized({ authorization: "", password: "", validCredentials }),
    false,
    "anonymous must never be administrative",
  );
  assert.equal(
    adminAuthorized({
      authorization: "",
      password: "",
      validCredentials,
      sessionActor: { kind: "user", name: "someone", role: "admin" },
    }),
    true,
    "a signed-in admin is the same authority by another route",
  );
  assert.equal(
    adminAuthorized({
      authorization: "",
      password: "secret",
      validCredentials,
      sessionActor: { kind: "user", name: "someone", role: "viewer" },
    }),
    false,
  );
});

// --- the route/method matrix, for the audit --------------------------------
//
// Set AUTHZ_MATRIX=1 to print it. The assertion above is the gate; this is
// evidence a reviewer can read.

test("the route/method authorization matrix is complete", () => {
  const rows = [];
  for (const [method, path] of consoleHandlers) {
    const cap = capabilityFor(ROUTE_CAPABILITIES, asCapabilityMethod(method), concrete(path));
    const gate = consoleGate(method, concrete(path), anon);
    rows.push({ surface: "console", method, path, cap, anonymous: gate.ok ? "pass" : gate.status });
  }
  for (const [method, path] of v1Handlers) {
    const cap = capabilityFor(V1_CAPABILITIES, asCapabilityMethod(method), concrete(path));
    const gate = v1Gate(method, concrete(path), anon);
    const publicRoute = V1_PUBLIC.has(`${method} ${path}`);
    rows.push({
      surface: "v1",
      method,
      path,
      cap,
      anonymous: publicRoute ? "public" : gate.ok ? "pass" : gate.status,
    });
  }
  if (process.env.AUTHZ_MATRIX === "1") {
    console.log("surface | method | path | capability | anonymous");
    for (const r of rows) {
      console.log(`${r.surface} | ${r.method} | ${r.path} | ${r.cap ?? "—"} | ${r.anonymous}`);
    }
  }
  // Nothing may both have no rule and pass anonymously, except the named
  // public routes.
  const holes = rows.filter(
    (r) => !r.cap && r.anonymous === "pass" && !V1_PUBLIC.has(`${r.method} ${r.path}`),
  );
  assert.deepEqual(holes, []);
});

// --- a small v1 harness ----------------------------------------------------

function response() {
  return {
    statusCode: 0,
    headers: {},
    payload: "",
    req: { method: "GET" },
    writeHead(status, headers = {}) {
      this.statusCode = status;
      this.headers = { ...headers };
    },
    end(chunk) {
      if (chunk !== undefined) this.payload += String(chunk);
    },
  };
}

function request(method, url, { body = {}, headers = {} } = {}) {
  return { method, url, headers, body };
}

function bearer(token) {
  return { authorization: `Bearer ${token}` };
}

function fakeV1({ password = false, admin = false } = {}) {
  const tokens = {
    viewer: { hash: hashToken("viewer-token"), role: "viewer" },
    agent: { hash: hashToken("agent-token"), role: "agent" },
    scoped: { hash: hashToken("scoped-token"), role: "operator", instances: ["demo"] },
  };
  const ctx = {
    send(res, status, body, headers = {}) {
      const payload = body === undefined ? "" : JSON.stringify(body);
      res.writeHead(status, { "content-type": "application/json", ...headers });
      if (res.req?.method === "HEAD" || status === 204 || status === 304) return res.end();
      res.end(payload);
    },
    readJson: async (req) => req.body || {},
    consoleAdmin: async () =>
      password || admin ? { kind: "user", name: "admin", role: "admin" } : null,
    readTokens: async () => tokens,
    writeTokens: async () => {},
    audit: () => {},
    auditLog: async () => [],
    auditRecords: async () => [],
    touchToken: () => {},
    cachedVersions: async () => ["1.0.0"],
    listInstances: async () => [],
    createInstance: async () => ({}),
    waitForInstance: async () => ({ instance: null, seconds: 0, timedOut: false }),
    destroyInstance: async () => ({ deleted: [] }),
    hibernateInstance: async () => ({}),
    wakeInstance: async () => ({}),
    upgradeInstance: async () => ({}),
    closeTerminalsFor: async () => {},
    ragRoutes: async () => false,
    historyRoutes: async () => false,
    syncBeforeDestroy: async () => {},
    instanceModel: async () => "",
    instanceProviders: async () => [],
    instanceExists: async () => false,
    latestSession: async () => "",
    setLastSession: async () => {},
    listProviders: async () => [],
    instanceLogs: async () => "",
    instanceRequest: async () => ({}),
    exposePort: async () => ({}),
    unexposePort: async () => ({}),
    instanceUsage: async () => ({}),
    usageSummary: async () => ({}),
    version: "test",
    baseUrl: "http://console.test",
  };
  const handle = createV1(ctx);
  return { handle };
}
