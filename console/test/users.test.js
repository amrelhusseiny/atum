// The user model: hashes, roles, and the guard that stops you locking yourself
// out. Pure, so none of this needs a cluster or a request.
import test from "node:test";
import assert from "node:assert/strict";
import {
  CAPABILITIES,
  ROLES,
  ROLE_NAMES,
  capabilitiesOf,
  hashPassword,
  isRole,
  lastAdminProblem,
  newUser,
  publicUser,
  roleCan,
  userCan,
  validUserName,
  verifyPassword,
} from "../lib/users.js";

test("a password verifies against its own hash and nothing else", () => {
  const stored = hashPassword("correct horse battery staple");
  assert.equal(verifyPassword("correct horse battery staple", stored), true);
  assert.equal(verifyPassword("Correct horse battery staple", stored), false);
  assert.equal(verifyPassword("", stored), false);
  assert.equal(verifyPassword("correct horse battery stapl", stored), false);
  // A different salt means a different hash for the same password.
  assert.notEqual(hashPassword("same"), hashPassword("same"));
});

test("a stored hash is scrypt with its parameters, not a bare digest", () => {
  const stored = hashPassword("x");
  const parts = stored.split("$");
  assert.equal(parts[0], "scrypt");
  assert.ok(Number(parts[1]) >= 16384, "the work factor is recorded");
  assert.equal(parts.length, 6, "algorithm$N$r$p$salt$key");
  // The hash must not contain the password.
  assert.equal(stored.includes("x$"), false);
});

test("a broken or hostile hash never verifies, and never throws", () => {
  for (const bad of ["", "plaintext", "scrypt$only", "scrypt$0$8$1$aa$bb", "scrypt$999999999$8$1$aa$bb", null, undefined]) {
    assert.equal(verifyPassword("anything", bad), false, String(bad));
  }
  // A plausible-looking record with a garbage key is refused, not crashed on.
  assert.equal(verifyPassword("x", "scrypt$16384$8$1$notbase64$$$"), false);
});

test("every role grants what it says, and admin grants everything", () => {
  // The list is asserted as a set of properties, not as a literal: a new role
  // is a decision, and the test should ask what it may do rather than fail on
  // a count.
  assert.ok(ROLE_NAMES.includes("admin"));
  assert.deepEqual(capabilitiesOf("admin").sort(), [...CAPABILITIES].sort());
  // An agent may prompt and read, and must not be able to destroy or shell.
  assert.equal(roleCan("agent", "instances:prompt"), true);
  assert.equal(roleCan("agent", "instances:read"), true);
  assert.equal(roleCan("agent", "instances:write"), false);
  assert.equal(roleCan("agent", "instances:shell"), false);
  assert.equal(roleCan("agent", "secrets:write"), false);
  // A viewer changes nothing.
  assert.equal(roleCan("viewer", "instances:read"), true);
  assert.equal(roleCan("viewer", "instances:write"), false);
  // An operator runs instances but never touches keys or people.
  assert.equal(roleCan("operator", "instances:write"), true);
  assert.equal(roleCan("operator", "secrets:write"), false);
  assert.equal(roleCan("operator", "users:manage"), false);
  // The sandbox's own token: the memory store, and nothing that reaches an
  // instance or another sandbox's history. This is the isolation boundary, so
  // it is pinned in both directions.
  assert.equal(roleCan("sandbox", "rag:read"), true);
  assert.equal(roleCan("sandbox", "rag:write"), true);
  for (const forbidden of [
    "rag:delete",
    "instances:read",
    "instances:write",
    "instances:prompt",
    "instances:shell",
    "instances:files",
    "history:read",
    "history:write",
    "secrets:read",
    "tokens:manage",
    "users:manage",
  ]) {
    assert.equal(roleCan("sandbox", forbidden), false, `a sandbox must not hold ${forbidden}`);
  }
  // An unknown role grants nothing - fail closed.
  assert.deepEqual(capabilitiesOf("root"), []);
  assert.equal(isRole("admin"), true);
  assert.equal(isRole("constructor"), false, "inherited keys are not roles");
});

test("a username is a dns label, and a record is checked before it is written", () => {
  assert.equal(validUserName("alex"), true);
  assert.equal(validUserName("agent-1"), true);
  assert.equal(validUserName("ab"), true, "two characters is the minimum");
  // One is too short; the regex is the contract, so the test follows it.
  for (const bad of ["A", "a", "with space", "-lead", "UPPER", "a".repeat(40), "", null]) {
    assert.equal(validUserName(bad), false, String(bad));
  }
  const u = newUser({ name: "alex", password: "pw", role: "admin" });
  assert.equal(u.role, "admin");
  assert.equal(u.disabled, false);
  assert.ok(u.hash.startsWith("scrypt$"));
  // Refusals are 400s with a readable reason.
  assert.throws(() => newUser({ name: "A", password: "x" }), (e) => e.status === 400);
  assert.throws(() => newUser({ name: "alex", password: "x", role: "root" }), (e) => e.status === 400);
  assert.throws(() => newUser({ name: "alex", password: "" }), (e) => e.status === 400);
});

test("what the page sees never includes the hash", () => {
  const u = newUser({ name: "alex", password: "pw", role: "operator" });
  const shown = publicUser(u);
  assert.equal("hash" in shown, false);
  assert.deepEqual(Object.keys(shown).sort(), ["capabilities", "created", "disabled", "name", "role"]);
  assert.equal(shown.capabilities.includes("instances:write"), true);
  assert.equal(publicUser(null), null);
});

test("a disabled user can do nothing, whatever the role", () => {
  const u = { ...newUser({ name: "alex", password: "pw", role: "admin" }), disabled: true };
  assert.equal(userCan(u, "instances:read"), false);
  assert.equal(userCan(null, "instances:read"), false);
  assert.equal(userCan({ role: "admin" }, "instances:read"), true);
});

test("the last admin cannot be removed, demoted or disabled", () => {
  const users = {
    alex: { name: "alex", role: "admin", disabled: false },
    sam: { name: "sam", role: "operator", disabled: false },
  };
  // Removing the only admin would leave nobody able to add one again.
  assert.match(lastAdminProblem(users, { removing: "alex" }), /last admin/);
  assert.match(lastAdminProblem(users, { demoting: "alex" }), /last admin/);
  assert.match(lastAdminProblem(users, { disabling: "alex" }), /last admin/);
  // Removing a non-admin is fine.
  assert.equal(lastAdminProblem(users, { removing: "sam" }), null);
  // With two admins, one may go.
  const two = { ...users, kim: { name: "kim", role: "admin", disabled: false } };
  assert.equal(lastAdminProblem(two, { removing: "alex" }), null);
  // A disabled admin does not count as cover.
  const ghost = { ...two, kim: { name: "kim", role: "admin", disabled: true } };
  assert.match(lastAdminProblem(ghost, { removing: "alex" }), /last admin/);
});

test("every role grants only capabilities that exist", () => {
  // A typo in a role's list would silently grant nothing, which looks like a
  // permission bug from the other side.
  for (const [name, role] of Object.entries(ROLES)) {
    for (const cap of role.capabilities) {
      assert.ok(CAPABILITIES.includes(cap), `${name} grants unknown capability '${cap}'`);
    }
  }
  // And every capability is granted by admin, or nothing could ever use it.
  for (const cap of CAPABILITIES) {
    assert.equal(roleCan("admin", cap), true, `admin cannot '${cap}'`);
  }
});
