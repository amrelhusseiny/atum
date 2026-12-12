// The capability table is the whole authorization model, so it is tested as a
// table: every route the console serves must map to a capability, and every
// role must get the answer a person would expect.
import test from "node:test";
import assert from "node:assert/strict";
import {
  ROUTE_CAPABILITIES,
  V1_CAPABILITIES,
  allowed,
  capabilityFor,
  instanceOf,
  invalidInstanceName,
} from "../lib/access.js";
import { capabilitiesOf } from "../lib/users.js";

// Routes that must be reachable without a capability: they are the login path,
// or they answer "who am I" for a caller who is already authenticated.
const OPEN = new Set(["/api/login", "/api/logout", "/api/me", "/api/version"]);

const person = (role) => ({ kind: "user", name: "u", role });
const token = (role, instances = []) => ({ kind: "token", name: "t", role, instances });

test("every browser route has a capability, and none is open by accident", () => {
  const routes = [
    ["GET", "/api/state"],
    ["GET", "/api/system"],
    ["GET", "/api/usage"],
    ["GET", "/api/audit"],
    ["GET", "/api/versions"],
    ["GET", "/api/models"],
    ["POST", "/api/instances"],
    ["DELETE", "/api/instances/demo"],
    ["POST", "/api/instances/demo/restart"],
    ["POST", "/api/instances/demo/hibernate"],
    ["POST", "/api/instances/demo/wake"],
    ["POST", "/api/instances/demo/upgrade"],
    ["POST", "/api/instances/demo/duplicate"],
    ["POST", "/api/instances/demo/pair"],
    ["DELETE", "/api/instances/demo/pair"],
    ["GET", "/api/instances/demo/logs"],
    ["GET", "/api/instances/demo/ports"],
    ["POST", "/api/instances/demo/ports"],
    ["DELETE", "/api/instances/demo/ports/8080"],
    ["GET", "/api/instances/demo/workspace"],
    ["POST", "/api/instances/demo/terminal"],
    ["GET", "/api/instances/demo/terminal"],
    ["POST", "/api/instances/demo/terminal/input"],
    ["POST", "/api/instances/demo/terminal/resize"],
    ["POST", "/api/instances/demo/ssh-cert"],
    ["GET", "/api/instances/demo/ssh-key"],
    ["GET", "/api/instances/demo/connect"],
    ["GET", "/i/demo/workspace/a"],
    ["GET", "/api/secrets"],
    ["PUT", "/api/secrets/KEY"],
    ["DELETE", "/api/secrets/KEY"],
    ["GET", "/api/providers"],
    ["PUT", "/api/providers/x"],
    ["DELETE", "/api/providers/x"],
    ["POST", "/api/providers/test"],
    ["POST", "/api/providers/refresh"],
    ["POST", "/api/providers/x/refresh"],
    ["GET", "/api/rag/export"],
    ["POST", "/api/rag/import"],
    ["GET", "/api/history/export"],
    ["POST", "/api/history/import"],
    ["GET", "/api/tokens"],
    ["POST", "/api/tokens"],
    ["DELETE", "/api/tokens/x"],
    ["GET", "/api/users"],
    ["POST", "/api/users"],
    ["PUT", "/api/users/x"],
    ["DELETE", "/api/users/x"],
  ];
  for (const [method, path] of routes) {
    assert.ok(
      capabilityFor(ROUTE_CAPABILITIES, method, path),
      `${method} ${path} has no capability - it would be a 500, or worse a hole`,
    );
  }
  // And the open ones are open on purpose, not by a missing rule.
  for (const path of OPEN) {
    assert.equal(capabilityFor(ROUTE_CAPABILITIES, "POST", path), null);
  }
});

test("the v1 surface has its own table, and the passthrough needs write", () => {
  const routes = [
    ["GET", "/api/v1/instances"],
    ["POST", "/api/v1/instances"],
    ["DELETE", "/api/v1/instances/x"],
    ["POST", "/api/v1/instances/x/prompt"],
    ["POST", "/api/v1/instances/x/hibernate"],
    ["POST", "/api/v1/instances/x/upgrade"],
    ["GET", "/api/v1/instances/x/messages"],
    ["GET", "/api/v1/instances/x/files"],
    ["GET", "/api/v1/usage"],
    ["GET", "/api/v1/audit"],
    ["GET", "/api/v1/rag/export"],
    ["POST", "/api/v1/rag/import"],
    ["GET", "/api/v1/history/export"],
    ["POST", "/api/v1/history/import"],
    ["ALL", "/api/v1/tokens"],
  ];
  for (const [method, path] of routes) {
    assert.ok(capabilityFor(V1_CAPABILITIES, method, path), `${method} ${path} has no rule`);
  }
  // The passthrough reaches an instance's own API and can write files, so it is
  // write - not read, which is what an "agent" role would otherwise get.
  assert.equal(
    capabilityFor(V1_CAPABILITIES, "POST", "/api/v1/instances/x/opencode/file/write"),
    "instances:write",
  );
});

test("an agent can prompt but cannot destroy, shell or read a key", () => {
  const agent = token("agent");
  assert.equal(allowed(agent, "instances:read").ok, true);
  assert.equal(allowed(agent, "instances:prompt").ok, true);
  for (const cap of ["instances:write", "instances:shell", "instances:files", "secrets:read"]) {
    const v = allowed(agent, cap);
    assert.equal(v.ok, false, `agent must not have ${cap}`);
    assert.equal(v.status, 403);
  }
});

test("a viewer reads and changes nothing", () => {
  const viewer = person("viewer");
  assert.equal(allowed(viewer, "instances:read").ok, true);
  assert.equal(allowed(viewer, "usage:read").ok, true);
  assert.equal(allowed(viewer, "instances:write").ok, false);
  assert.equal(allowed(viewer, "secrets:write").ok, false);
});

test("an operator runs instances but never touches keys, people or tokens", () => {
  const op = person("operator");
  assert.equal(allowed(op, "instances:write").ok, true);
  assert.equal(allowed(op, "instances:shell").ok, true);
  for (const cap of ["secrets:write", "users:manage", "tokens:manage", "providers:write"]) {
    assert.equal(allowed(op, cap).ok, false, `operator must not have ${cap}`);
  }
});

test("admin is the only role that can manage people and tokens", () => {
  const admin = person("admin");
  for (const cap of ["users:manage", "tokens:manage", "secrets:write", "providers:write"]) {
    assert.equal(allowed(admin, cap).ok, true, `admin must have ${cap}`);
  }
});

test("a whole-store backup is admin's alone", () => {
  const admin = person("admin");
  for (const cap of ["backup:read", "backup:write"]) {
    assert.equal(allowed(admin, cap).ok, true, `admin must have ${cap}`);
  }
  for (const role of ["operator", "viewer", "agent"]) {
    for (const cap of ["backup:read", "backup:write"]) {
      assert.equal(allowed(person(role), cap).ok, false, `${role} must not have ${cap}`);
    }
  }
  assert.equal(capabilityFor(ROUTE_CAPABILITIES, "GET", "/api/rag/export"), "backup:read");
  assert.equal(capabilityFor(ROUTE_CAPABILITIES, "POST", "/api/rag/import"), "backup:write");
  assert.equal(capabilityFor(V1_CAPABILITIES, "GET", "/api/v1/history/export"), "backup:read");
  assert.equal(capabilityFor(V1_CAPABILITIES, "POST", "/api/v1/history/import"), "backup:write");
});

test("who-am-i needs a sign-in but no permission", () => {
  // It is how a caller learns what they may do, so requiring a specific
  // capability would make it unreachable for every role that lacks that one.
  assert.equal(capabilityFor(ROUTE_CAPABILITIES, "GET", "/api/me"), "authenticated");
  assert.equal(allowed(token("viewer"), "authenticated").ok, true);
  assert.equal(allowed(token("agent"), "authenticated").ok, true);
  assert.equal(allowed(person("viewer"), "authenticated").ok, true);
  // Still needs someone to be signed in.
  assert.equal(allowed(null, "authenticated").status, 401);
});

test("a missing capability is a 500, not an open door", () => {
  // This is the failure mode that matters: a new route with no entry must fail
  // closed and loudly.
  const v = allowed(token("admin"), null);
  assert.equal(v.ok, false);
  assert.equal(v.status, 500);
  assert.match(v.reason, /console bug/);
});

test("no actor at all is a 401, and says so", () => {
  const v = allowed(null, "instances:read");
  assert.equal(v.ok, false);
  assert.equal(v.status, 401);
});

test("a token's instance allowlist contains it", () => {
  const scoped = token("agent", ["daily-digest"]);
  assert.equal(allowed(scoped, "instances:read", { instance: "daily-digest" }).ok, true);
  const denied = allowed(scoped, "instances:read", { instance: "factory" });
  assert.equal(denied.ok, false);
  assert.equal(denied.status, 403);
  assert.match(denied.reason, /may not touch 'factory'/);
  // An empty allowlist means every instance, which is the old behaviour.
  assert.equal(allowed(token("agent"), "instances:read", { instance: "anything" }).ok, true);
});

test("the instance a path names is found, or null when there is none", () => {
  assert.equal(instanceOf("/api/instances/demo/logs"), "demo");
  assert.equal(instanceOf("/i/demo/workspace/a"), "demo");
  assert.equal(instanceOf("/api/v1/instances/x/prompt"), "x");
  assert.equal(instanceOf("/api/state"), null);
  // Only a path that names an instance addresses one. The old second branch
  // treated any first segment as a name, so /api/v1/rag/status resolved to an
  // instance called "rag" - and a token carrying an instance allowlist was
  // refused for touching it, on every memory and history route, and on the
  // instance list itself ("v1").
  for (const path of [
    "/api/v1/rag/status",
    "/api/v1/rag/documents",
    "/api/v1/rag/search",
    "/api/v1/history/status",
    "/api/v1/history/instances/demo/sessions",
    "/api/v1/instances",
    "/api/instances",
    "/api/users",
    "/api/secrets/x",
    "/api/v1/models",
  ]) {
    assert.equal(instanceOf(path), null, `${path} does not address an instance`);
  }
  // ...while every door that does name one still resolves it.
  assert.equal(instanceOf("/api/v1/instances/demo/opencode/api/session"), "demo");
  assert.equal(instanceOf("/i/demo/open"), "demo");
  assert.equal(instanceOf("/api/v1/instances/demo/prompt"), "demo");
  // A percent-encoded name is decoded, so it matches the store.
  assert.equal(instanceOf("/api/instances/a%2Db/logs"), "a-b");
});

test("a path's instance name must be a DNS label before it reaches a URL", () => {
  assert.equal(invalidInstanceName("/api/instances/demo/logs"), null);
  assert.equal(invalidInstanceName("/api/v1/instances/demo-1/opencode/api"), null);
  assert.equal(invalidInstanceName("/api/state"), null);
  // An encoded slash, `@` or `#` would change the Kubernetes path or the
  // cluster host that the name is interpolated into.
  for (const path of [
    "/api/instances/a%2Fb/logs",
    "/i/x%40169.254.169.254%23/workspace",
    "/api/v1/instances/..%2Fsecrets/opencode",
    "/api/instances/Demo/logs",
    "/api/instances/demo_1/logs",
    "/api/instances/%zz/logs",
  ]) {
    assert.notEqual(invalidInstanceName(path), null, `${path} should be refused`);
  }
});

test("every role can do at least one thing, or it is a trap", () => {
  for (const role of ["admin", "operator", "viewer", "agent"]) {
    assert.ok(capabilitiesOf(role).length > 0, `${role} grants nothing`);
  }
});

test("a path a URL has normalised still has a capability", () => {
  // `new URL()` collapses `%2e%2e` and `..` before the router sees the path, so
  // /i/x/workspace/%2e%2e/y arrives as /i/x/y. The table must still recognise
  // it, or the guard reports "no capability" (a 500) instead of the route's own
  // refusal - which is what happened.
  for (const raw of [
    "/i/demo/workspace/%2e%2e/%2e%2e/etc/passwd",
    "/i/demo/workspace/../../etc/passwd",
  ]) {
    const normalised = new URL(`http://x${raw}`).pathname;
    assert.ok(
      capabilityFor(ROUTE_CAPABILITIES, "GET", normalised),
      `no capability for ${normalised}`,
    );
    // The instance name is whatever is left after the URL collapsed the climb -
    // `/i/demo/workspace/../../etc/passwd` becomes `/i/etc/passwd`, so the name
    // reads "etc". That is fine: it names an instance that does not exist, the
    // route refuses the path, and the answer is a 404. What must NOT happen is
    // the path escaping to the real filesystem, which `workspacePath` prevents.
    assert.ok(instanceOf(normalised), "a name is still produced");
  }
});

test("every method a route serves has a rule, so none of them is a 500", () => {
  // A GET added to a write-only path was reported as "no capability". The
  // methods below are the ones the router actually serves.
  for (const [method, path] of [
    ["GET", "/api/instances/demo/pair"],
    ["POST", "/api/instances/demo/pair"],
    ["DELETE", "/api/instances/demo/pair"],
    ["GET", "/api/instances/demo/ports"],
    ["POST", "/api/instances/demo/ports"],
    ["GET", "/api/tokens"],
    ["POST", "/api/tokens"],
    ["DELETE", "/api/tokens/x"],
    ["GET", "/api/users"],
    ["POST", "/api/users"],
    ["PUT", "/api/users/x"],
    ["DELETE", "/api/users/x"],
  ]) {
    assert.ok(capabilityFor(ROUTE_CAPABILITIES, method, path), `${method} ${path}`);
  }
});
