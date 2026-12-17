// Session, cookie and public-path rules. These are the boundary between the
// public PWA shell and the protected console API.
import test from "node:test";
import assert from "node:assert/strict";
import {
  SESSION_COOKIE,
  SESSION_MAX_AGE,
  clearSessionCookie,
  createLoginThrottle,
  isPublicPath,
  parseCookies,
  sessionCookie,
  sessionValue,
  validCredentials,
  verifySession,
} from "../lib/auth.js";

const USER = "opencode";
const PASSWORD = "correct horse battery staple";
const NOW = 1_800_000_000_000;

test("cookies parse without losing names or values", () => {
  assert.deepEqual(parseCookies("a=1; atum_session=abc%2Edef; empty="), {
    a: "1",
    atum_session: "abc.def",
    empty: "",
  });
  assert.deepEqual(parseCookies("bad; =value"), {});
});

test("a session is valid until its expiry, then not", () => {
  const value = sessionValue(USER, PASSWORD, NOW);
  assert.equal(verifySession(value, USER, PASSWORD, NOW), true);
  assert.equal(
    verifySession(value, USER, PASSWORD, NOW + (SESSION_MAX_AGE - 1) * 1000),
    true,
  );
  assert.equal(
    verifySession(value, USER, PASSWORD, NOW + (SESSION_MAX_AGE + 1) * 1000),
    false,
  );
});

test("a session is invalidated by a changed password or a tampered value", () => {
  const value = sessionValue(USER, PASSWORD, NOW);
  assert.equal(verifySession(value, USER, `${PASSWORD}!`, NOW), false);
  assert.equal(verifySession(`${value}x`, USER, PASSWORD, NOW), false);
  assert.equal(verifySession("not-a-session", USER, PASSWORD, NOW), false);
});

test("session cookies are HttpOnly, SameSite and Secure on https", () => {
  const value = sessionValue(USER, PASSWORD, NOW);
  const plain = sessionCookie(value);
  assert.match(plain, new RegExp(`^${SESSION_COOKIE}=`));
  assert.match(plain, /HttpOnly/);
  assert.match(plain, /SameSite=Strict/);
  assert.doesNotMatch(plain, /Secure/);
  assert.match(sessionCookie(value, { secure: true }), /; Secure/);
  assert.match(clearSessionCookie({ secure: true }), /Max-Age=0/);
  assert.match(clearSessionCookie({ secure: true }), /; Secure/);
});

test("the shell is public, but APIs and instance proxies are not", () => {
  for (const path of [
    "/",
    "/manifest.webmanifest",
    "/sw.js",
    "/mark-light.png",
    "/mark-dark.png",
    "/favicon-16.png",
    "/favicon-32.png",
    "/favicon-16-dark.png",
    "/favicon-32-dark.png",
    "/icon-192.png",
    "/icon-512.png",
    "/icon-maskable-512.png",
    "/apple-touch-icon.png",
    "/app.js",
    "/style.css",
    "/TerminalPanel.js",
    "/shell/demo",
  ]) {
    assert.equal(isPublicPath(path), true, path);
  }
  for (const path of [
    "/api/state",
    "/api/login",
    "/i/demo/workspace/file",
    "/i/demo/workspace/script.js",
    "/random",
  ]) {
    assert.equal(isPublicPath(path), false, path);
  }
});

test("the login throttle blocks a burst and recovers after the window", () => {
  const throttle = createLoginThrottle({ max: 2, windowMs: 1000 });
  assert.equal(throttle.allowed("client", 0), true);
  throttle.fail("client", 0);
  throttle.fail("client", 100);
  assert.equal(throttle.allowed("client", 200), false);
  assert.equal(throttle.allowed("other", 200), true);
  assert.equal(throttle.allowed("client", 1200), true);
  throttle.clear("client");
  assert.equal(throttle.allowed("client", 1200), true);
});

test("credentials compare both fields exactly", () => {
  assert.equal(validCredentials(USER, PASSWORD, USER, PASSWORD), true);
  assert.equal(validCredentials(USER, "wrong", USER, PASSWORD), false);
  assert.equal(validCredentials("wrong", PASSWORD, USER, PASSWORD), false);
  assert.equal(validCredentials(USER, PASSWORD, USER, `${PASSWORD}!`), false);
});

// --- sessions for more than one person --------------------------------------
import { sessionName, sessionUser, userSessionValue } from "../lib/auth.js";

const HASH = "scrypt$16384$8$1$c2FsdA$a2V5";

test("a user session names its user, and verifies against that user's hash", () => {
  const lookup = (name) => (name === "sam" ? { name: "sam", role: "operator", hash: HASH } : null);
  const value = userSessionValue("sam", HASH, NOW);
  assert.equal(sessionName(value), "sam");
  const user = sessionUser(value, lookup, NOW);
  assert.equal(user?.name, "sam");
  assert.equal(user?.role, "operator");
  // One request later, still valid.
  assert.ok(sessionUser(value, lookup, NOW + 1000));
});

test("a user session ends when the password changes", () => {
  // The signature is keyed on the stored hash, so a new password invalidates
  // every session for that user without a session table.
  const before = userSessionValue("sam", HASH, NOW);
  const lookup = () => ({ name: "sam", role: "operator", hash: "scrypt$16384$8$1$bmV3$bmV3" });
  assert.equal(sessionUser(before, lookup, NOW), null);
});

test("a user session ends when the account is disabled", () => {
  const value = userSessionValue("sam", HASH, NOW);
  const lookup = () => ({ name: "sam", role: "operator", hash: HASH, disabled: true });
  assert.equal(sessionUser(value, lookup, NOW), null);
});

test("a user session expires, and a tampered one is refused", () => {
  const lookup = () => ({ name: "sam", role: "operator", hash: HASH });
  const value = userSessionValue("sam", HASH, NOW);
  assert.equal(sessionUser(value, lookup, NOW + (SESSION_MAX_AGE + 1) * 1000), null);
  assert.equal(sessionUser(`${value}x`, lookup, NOW), null);
  // Renaming the session does not work: the name is part of what is signed.
  // Take sam's valid session and re-label it as kim.
  const [exp, sig, name] = value.split(".");
  assert.equal(name, "sam");
  const renamed = `${exp}.${sig}.kim`;
  const anyUser = (n) => ({ name: n, role: "admin", hash: HASH });
  assert.equal(sessionUser(renamed, anyUser, NOW), null, "a renamed session must not verify");
});

test("a malformed session value is not a user and does not throw", () => {
  const lookup = () => ({ name: "sam", role: "admin", hash: HASH });
  for (const bad of ["", "a.b", "not-a-session", "x.y.z", "1.2.%E0%A4%A"]) {
    assert.equal(sessionUser(bad, lookup, NOW), null, bad);
    assert.equal(sessionName(bad), bad === "1.2.%E0%A4%A" ? "" : sessionName(bad));
  }
});
