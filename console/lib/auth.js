// auth.js - the browser session that sits beside HTTP Basic.
//
// The console used to put the whole UI behind a Basic-auth challenge. That is
// hostile to a PWA: Chrome fetches the manifest and start URL without the
// browser's credentials. The shell is public now; the API still needs a
// credential. The browser logs in once and gets an HttpOnly session cookie.
// Basic stays available for curl, scripts and an operator in a hurry.
import { createHmac, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE = "atum_session";
export const SESSION_MAX_AGE = 30 * 24 * 60 * 60;

export function parseCookies(header) {
  const cookies = {};
  for (const part of String(header || "").split(";")) {
    const at = part.indexOf("=");
    if (at < 0) continue;
    const name = part.slice(0, at).trim();
    if (!name) continue;
    let value = part.slice(at + 1).trim();
    try {
      value = decodeURIComponent(value);
    } catch {
      // A malformed cookie is simply not a session.
    }
    cookies[name] = value;
  }
  return cookies;
}

function signature(user, password, expires) {
  return createHmac("sha256", `${user}:${password}`)
    .update(`atum_session:${expires}`)
    .digest("hex");
}

export function sessionValue(user, password, now = Date.now()) {
  const expires = Math.floor(now / 1000) + SESSION_MAX_AGE;
  return `${expires}.${signature(user, password, expires)}`;
}

export function verifySession(value, user, password, now = Date.now()) {
  if (!value) return false;
  const [rawExpires, rawSignature] = String(value).split(".");
  const expires = Number(rawExpires);
  if (!rawExpires || !rawSignature || !Number.isFinite(expires)) return false;
  if (expires < Math.floor(now / 1000)) return false;
  const expected = `${expires}.${signature(user, password, expires)}`;
  const actual = Buffer.from(String(value));
  const wanted = Buffer.from(expected);
  return actual.length === wanted.length && timingSafeEqual(actual, wanted);
}

export function sessionCookie(value, { secure = false } = {}) {
  return `${SESSION_COOKIE}=${encodeURIComponent(value)}; Path=/; Max-Age=${SESSION_MAX_AGE}; HttpOnly; SameSite=Strict${secure ? "; Secure" : ""}`;
}

export function clearSessionCookie({ secure = false } = {}) {
  return `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict${secure ? "; Secure" : ""}`;
}

// The shell is public because both Chrome and iOS need it before a session
// exists. Nothing in it contains cluster data or credentials.
export function isPublicPath(pathname) {
  if (pathname === "/" || pathname === "/manifest.webmanifest" || pathname === "/sw.js") {
    return true;
  }
  if (pathname === "/favicon.ico") return true;
  // The pop-out shell is the same public app shell at a route of its own. It
  // holds no cluster data; every api call it makes still needs the session.
  // Only a real DNS label is public, so this cannot become a general fallback.
  if (/^\/shell\/[a-z0-9]([-a-z0-9]*[a-z0-9])?\/?$/.test(pathname)) return true;
  // Vite emits flat, same-origin JS/CSS assets beside index.html. They are
  // public shell files, never the file proxy under /i/.
  if (/^\/[A-Za-z0-9_-]+\.(?:js|css)$/.test(pathname)) return true;
  return /^\/(?:mark-(?:light|dark)|favicon-(?:16|32)(?:-dark)?|icon-(?:192|512)|icon-maskable-512|apple-touch-icon)\.png$/.test(pathname);
}

// A small in-memory guard. Basic auth had no login endpoint to hammer; this
// one does, so five bad attempts per minute per client is enough to make a
// brute-force attempt pointless without locking a person out for long.
export function createLoginThrottle({ max = 5, windowMs = 60_000 } = {}) {
  const attempts = new Map();
  const recent = (key, now) => {
    const list = (attempts.get(key) || []).filter((at) => now - at < windowMs);
    if (list.length) attempts.set(key, list);
    else attempts.delete(key);
    return list;
  };
  return {
    allowed(key, now = Date.now()) {
      return recent(key, now).length < max;
    },
    fail(key, now = Date.now()) {
      attempts.set(key, [...recent(key, now), now]);
    },
    clear(key) {
      attempts.delete(key);
    },
  };
}

export function validCredentials(username, password, expectedUser, expectedPassword) {
  const a = Buffer.from(String(username || ""));
  const b = Buffer.from(String(password || ""));
  const user = Buffer.from(String(expectedUser || ""));
  const pass = Buffer.from(String(expectedPassword || ""));
  const userOk = a.length === user.length && timingSafeEqual(a, user);
  const passOk = b.length === pass.length && timingSafeEqual(b, pass);
  return userOk && passOk;
}

// --- sessions for more than one person ---------------------------------------
// A session used to be an HMAC of the one global password, so the only identity
// it could carry was "the operator". These carry a username instead, signed with
// a key derived from that user's stored hash - so changing one password ends
// that user's sessions and nobody else's.
//
// The old value format still verifies (see verifySession above), which is what
// keeps an existing browser signed in across the upgrade, and keeps the
// break-glass account working if the user store is ever unreadable.

function userSignature(name, secret, expires) {
  return createHmac("sha256", secret).update(`atum_user:${name}:${expires}`).digest("hex");
}

/**
 * A session value bound to one user. `secret` is the user's stored hash: it
 * never leaves the server, and it changes when the password does, which is what
 * makes a password change log the user out.
 */
export function userSessionValue(name, secret, now = Date.now()) {
  const expires = Math.floor(now / 1000) + SESSION_MAX_AGE;
  return `${expires}.${userSignature(name, secret, expires)}.${encodeURIComponent(name)}`;
}

/**
 * Which user this session belongs to, or null.
 *
 * `lookup(name)` returns the user record (with its `hash`) or null, so this
 * stays pure and the caller owns the store. A session for a disabled user or an
 * unknown one is not valid.
 */
export function sessionUser(value, lookup, now = Date.now()) {
  const parts = String(value || "").split(".");
  if (parts.length !== 3) return null;
  const [rawExpires, rawSignature, rawName] = parts;
  const expires = Number(rawExpires);
  if (!Number.isFinite(expires) || expires < Math.floor(now / 1000)) return null;
  let name;
  try {
    name = decodeURIComponent(rawName);
  } catch {
    return null;
  }
  const user = lookup(name);
  if (!user || !user.hash || user.disabled) return null;
  const expected = `${expires}.${userSignature(name, user.hash, expires)}.${rawName}`;
  const actual = Buffer.from(String(value));
  const wanted = Buffer.from(expected);
  if (actual.length !== wanted.length || !timingSafeEqual(actual, wanted)) return null;
  return user;
}

/**
 * The username a session value names, without verifying it. Used only to choose
 * which record to check the signature against - the caller must still verify.
 */
export function sessionName(value) {
  const parts = String(value || "").split(".");
  if (parts.length !== 3) return "";
  try {
    return decodeURIComponent(parts[2]);
  } catch {
    return "";
  }
}
