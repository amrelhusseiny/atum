// The login route's decision half: throttle, cookie, audit and logout.
import test from "node:test";
import assert from "node:assert/strict";
import { createLoginThrottle, verifySession } from "../lib/auth.js";
import { loginAttempt, logoutAttempt } from "../lib/login.js";

const USER = "opencode";
const PASSWORD = "correct horse";

function attempt(overrides = {}) {
  const audit = [];
  const result = loginAttempt({
    user: USER,
    password: PASSWORD,
    throttle: createLoginThrottle({ max: 2, windowMs: 1000 }),
    audit: (line) => audit.push(line),
    ...overrides,
  });
  return { result, audit };
}

test("a correct login sets a signed session cookie and audits", () => {
  const { result, audit } = attempt({ body: { username: USER, password: PASSWORD } });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { ok: true });
  assert.match(result.cookie, /atum_session=/);
  assert.match(result.cookie, /HttpOnly/);
  assert.deepEqual(audit, ["auth.login"]);
  const value = decodeURIComponent(result.cookie.split(";")[0].split("=")[1]);
  assert.equal(verifySession(value, USER, PASSWORD), true);
});

test("the cookie is Secure only when the console is on https", () => {
  const body = { username: USER, password: PASSWORD };
  assert.doesNotMatch(attempt({ body }).result.cookie, /; Secure/);
  assert.match(attempt({ body, secure: true }).result.cookie, /; Secure/);
});

test("a wrong login is a 401 and is audited", () => {
  const { result, audit } = attempt({ body: { username: USER, password: "nope" } });
  assert.equal(result.status, 401);
  assert.equal(result.cookie, undefined);
  assert.match(audit[0], /auth\.login\.failed/);
});

test("the throttle answers 429 after the configured failures", () => {
  const throttle = createLoginThrottle({ max: 2, windowMs: 1000 });
  const wrong = () =>
    loginAttempt({
      body: { username: USER, password: "nope" },
      client: "10.0.0.1",
      user: USER,
      password: PASSWORD,
      throttle,
    });
  assert.equal(wrong().status, 401);
  assert.equal(wrong().status, 401);
  assert.equal(wrong().status, 429);
});

test("a successful login before the cap clears the failure count", () => {
  const throttle = createLoginThrottle({ max: 3, windowMs: 1000 });
  const call = (password) =>
    loginAttempt({
      body: { username: USER, password },
      client: "10.0.0.1",
      user: USER,
      password: PASSWORD,
      throttle,
    });
  call("nope");
  assert.equal(call(PASSWORD).status, 200);
  assert.equal(call("nope").status, 401);
  assert.equal(call("nope").status, 401);
  assert.equal(call("nope").status, 401);
  assert.equal(call("nope").status, 429);
});

test("no configured password means an open console", () => {
  const { result } = attempt({ password: "", body: {} });
  assert.equal(result.status, 200);
  assert.equal(result.cookie, undefined);
});

test("logout clears the cookie and is audited", () => {
  const audit = [];
  const result = logoutAttempt({ secure: true, audit: (line) => audit.push(line) });
  assert.equal(result.status, 200);
  assert.match(result.cookie, /Max-Age=0/);
  assert.match(result.cookie, /; Secure/);
  assert.deepEqual(audit, ["auth.logout"]);
});
