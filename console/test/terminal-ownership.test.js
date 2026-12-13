// A terminal id is not a credential.
//
// The console keeps a session in memory keyed by an id that the browser holds.
// Before the fix every handler looked the session up by id alone, so anyone who
// learned the id could stream, type into, resize or close a shell - including a
// caller allowed on a different instance. These tests state the ownership rule
// and the gate the handlers sit behind, without needing a cluster or a server:
// `sessionOwnedBy` is the decision `terminalFor` makes, and `authorize` is the
// gate both surfaces call.
import test from "node:test";
import assert from "node:assert/strict";
import { authorize, ROUTE_CAPABILITIES } from "../lib/access.js";
import { actorKey, sessionOwnedBy } from "../lib/terminal-owner.js";
import { read } from "./routes.js";

const DEMO = "/api/instances/demo/terminal";
const alice = { kind: "user", name: "alice", role: "operator" };
const bob = { kind: "user", name: "bob", role: "operator" };
const viewer = { kind: "user", name: "viewer", role: "viewer" };
const agent = { kind: "token", name: "agent", role: "agent", instances: [] };
const scoped = { kind: "token", name: "scoped", role: "operator", instances: ["other"] };

const opened = (name, actor) => ({ id: "t_123", name, openedBy: actorKey(actor) });

test("a session belongs to the instance named in the path", () => {
  const session = opened("demo", alice);
  assert.equal(sessionOwnedBy(session, { name: "demo", actor: alice }), true);
  // A token allowed on another instance cannot reach this shell through a URL
  // that names a different instance.
  assert.equal(sessionOwnedBy(session, { name: "other", actor: alice }), false);
});

test("a session belongs to the caller that opened it", () => {
  const session = opened("demo", alice);
  assert.equal(sessionOwnedBy(session, { name: "demo", actor: bob }), false);
  assert.equal(sessionOwnedBy(session, { name: "demo", actor: agent }), false);
  // The same name on a different kind of principal is a different caller.
  assert.equal(sessionOwnedBy(session, { name: "demo", actor: { kind: "token", name: "alice" } }), false);
});

test("a guard with no actor is refused, not treated as a system lookup", () => {
  const session = opened("demo", alice);
  assert.equal(sessionOwnedBy(session, { name: "demo" }), false);
  assert.equal(sessionOwnedBy(session, { name: "demo", actor: null }), false);
});

test("the internal lifecycle can still find a session without a request", () => {
  // The idle reaper, instance destruction and shutdown run after the instance
  // is gone; they are the server, not a caller. No guard is that path.
  const session = opened("demo", alice);
  assert.equal(sessionOwnedBy(session, undefined), true);
  assert.equal(sessionOwnedBy(session, null), true);
  assert.equal(sessionOwnedBy(null, undefined), false);
});

test("a revoked or absent caller cannot reach any terminal operation", () => {
  // Revocation means the request no longer resolves an actor. The gate refuses
  // it before a session id is read, for every operation on the terminal.
  const operations = [
    ["GET", DEMO],
    ["DELETE", DEMO],
    ["POST", `${DEMO}/input`],
    ["POST", `${DEMO}/resize`],
  ];
  for (const [method, path] of operations) {
    const before = authorize(ROUTE_CAPABILITIES, method, path, scoped);
    assert.equal(before.status, 403, `${method} ${path} should be denied to another instance's token`);
    const after = authorize(ROUTE_CAPABILITIES, method, path, null);
    assert.equal(after.status, 401, `${method} ${path} must not reach a handler without an actor`);
  }
});

test("stream, input, resize and close all need instances:shell", () => {
  const operations = [
    ["GET", DEMO],
    ["DELETE", DEMO],
    ["POST", `${DEMO}/input`],
    ["POST", `${DEMO}/resize`],
  ];
  for (const [method, path] of operations) {
    assert.equal(authorize(ROUTE_CAPABILITIES, method, path, viewer).status, 403, `${method} ${path}`);
    assert.equal(authorize(ROUTE_CAPABILITIES, method, path, agent).status, 403, `${method} ${path}`);
    assert.equal(authorize(ROUTE_CAPABILITIES, method, path, alice).ok, true, `${method} ${path}`);
  }
});

test("every terminal handler passes the path name and the actor to the guard", () => {
  // The rule above is only real if the handlers use it. `terminalFor` is the
  // sole lookup; each request-level operation must hand it `{ name, actor }`.
  const source = read("server.js");
  const start = source.indexOf("const terminalStartMatch");
  const end = source.indexOf("const certMatch", start);
  assert.ok(start >= 0 && end > start, "the terminal dispatch block moved; update this test");
  const block = source.slice(start, end);
  assert.doesNotMatch(block, /terminals\.get\(/, "a handler still looks a terminal up by id alone");
  const guarded = [...block.matchAll(/terminal(?:For|Stop|Write)\(([^\n]*?)\)/g)].map((m) => m[1]);
  assert.ok(guarded.length >= 4, "expected a guarded lookup for stream, input, resize and close");
  for (const args of guarded) {
    assert.match(args, /\bname\b/, `a terminal call does not pass the path name: ${args}`);
    assert.match(args, /\bactor\b/, `a terminal call does not pass the actor: ${args}`);
  }
  // The opener is recorded when the session is created, or the guard has
  // nothing to compare against.
  assert.match(source, /openedBy,/, "the session does not record who opened it");
});
