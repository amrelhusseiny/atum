// The security headers every response carries, and the stricter policy the
// file proxy uses. These are the defaults a control plane should ship with, so
// they are pinned rather than left to a reviewer to notice.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CSP_VALUE, FILE_POLICY, SECURITY_HEADERS } from "../lib/headers.js";

test("every response is framed and sniffed the same way", () => {
  assert.equal(SECURITY_HEADERS["x-content-type-options"], "nosniff");
  assert.equal(SECURITY_HEADERS["x-frame-options"], "DENY");
  assert.equal(SECURITY_HEADERS["referrer-policy"], "no-referrer");
  assert.match(SECURITY_HEADERS["permissions-policy"], /camera=\(\)/);
  assert.match(SECURITY_HEADERS["cross-origin-opener-policy"], /same-origin/);
});

test("the page policy has no hole that a file route could use", () => {
  // A page an agent wrote lives on its own host; this one may not be framed,
  // may not load third-party code, and may not post a form anywhere else.
  assert.match(CSP_VALUE, /frame-ancestors 'none'/);
  assert.match(CSP_VALUE, /object-src 'none'/);
  assert.match(CSP_VALUE, /base-uri 'none'/);
  assert.match(CSP_VALUE, /form-action 'self'/);
  assert.match(CSP_VALUE, /default-src 'self'/);
  // Nothing is allowed from a CDN or a third party.
  assert.doesNotMatch(CSP_VALUE, /https?:\/\//);
  assert.doesNotMatch(CSP_VALUE, /\*/);
});

test("the file policy cannot run anything, even if the type says html", () => {
  // The console runs the code in the instance it proxies files from, so the
  // instance's own Content-Type is not trusted. This is the belt to that
  // braces: the browser is told to run nothing on this origin.
  assert.match(FILE_POLICY, /default-src 'none'/);
  assert.match(FILE_POLICY, /sandbox/);
  assert.doesNotMatch(FILE_POLICY, /script-src/);
  // Nothing is allowed at all: no 'self' images, no inline styles.
  assert.doesNotMatch(FILE_POLICY, /'self'/);
  assert.doesNotMatch(FILE_POLICY, /unsafe-inline/);
});

test("the server sets the headers before it routes, and the proxy overrides the policy", () => {
  const source = readFileSync(new URL("../server.js", import.meta.url), "utf8");
  // Set on the response itself so the raw writeHead sites get them too.
  assert.match(source, /for \(const \[key, value\] of Object\.entries\(SECURITY_HEADERS\)\) res\.setHeader/);
  // The raw sites that would otherwise miss them.
  for (const site of ["serveUi", "streamFromInstance"]) {
    assert.ok(source.includes(site), `${site} exists`);
  }
  // The proxy must set the policy itself rather than inherit the instance's.
  assert.match(source, /"content-security-policy": FILE_POLICY/);
});

test("the inline boot script is the only script the policy has to allow", () => {
  // 'unsafe-inline' for scripts is a real concession. It is acceptable only
  // because there is exactly one inline block, and it is ours: it applies the
  // stored theme before first paint. If a second one appears, this fails and
  // the policy should be tightened with a hash instead.
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)];
  assert.equal(inline.length, 1, "only the theme bootstrap may be inline");
  assert.match(inline[0][1], /oc-sandbox-theme/);
});

test("a crash is logged, not fatal", () => {
  const source = readFileSync(new URL("../server.js", import.meta.url), "utf8");
  // Without these a stray rejection exits the process and takes the control
  // plane with it.
  assert.match(source, /process\.on\("unhandledRejection"/);
  assert.match(source, /process\.on\("uncaughtException"/);
  assert.ok(
    source.indexOf('process.on("unhandledRejection"') < source.indexOf("server.listen"),
    "the guards are installed before the server starts listening",
  );
});

test("requests are logged only when asked, and once per response", () => {
  const source = readFileSync(new URL("../server.js", import.meta.url), "utf8");
  assert.match(source, /res\.on\("finish"/);
  assert.match(source, /if \(!ACCESS_LOG\) return;/);
  const core = readFileSync(new URL("../lib/core.js", import.meta.url), "utf8");
  // Off by default: the audit trail is for what changed, this is for traffic.
  assert.match(core, /ACCESS_LOG = process\.env\.ACCESS_LOG === "1"/);
});

test("the proxy lets the console's own headers win over the instance's", () => {
  // The instance's Content-Type is useful (a png is a png); its security
  // policy is not, because the console runs that instance's code. A proxied
  // file must serve FILE_POLICY whatever the instance said.
  const source = readFileSync(new URL("../lib/instances.js", import.meta.url), "utf8");
  assert.match(source, /export const CONSOLE_OWNED_HEADERS = new Set\(/);
  for (const header of [
    "content-security-policy",
    "x-content-type-options",
    "x-frame-options",
    "strict-transport-security",
    "set-cookie",
  ]) {
    assert.ok(
      source.includes(`"${header}"`),
      `the instance must not set ${header} on a proxied response`,
    );
  }
  // The caller's headers are applied last, so they win.
  assert.match(source, /for \(const \[key, value\] of Object\.entries\(headers \|\| \{\}\)\) out\[key\] = value;/);
});

test("shutdown closes the shells, so a rollout does not hang on a stream", () => {
  // A terminal is an SSE stream that never idles. server.close() waits for
  // connections to finish, so without closing the shells first a rollout would
  // always hit the timeout and kill an open terminal abruptly.
  const source = readFileSync(new URL("../server.js", import.meta.url), "utf8");
  const handler = source.slice(source.indexOf("async function shutdown("));
  assert.match(handler, /terminalStop\(id\)/, "shutdown must close terminals");
  assert.match(handler, /server\.close\(/, "and then stop accepting");
  // Guarded against a double SIGTERM, which would otherwise double-close.
  assert.match(handler, /if \(shuttingDown\) return;/);
  // A stream that will not close must still not hold the pod past the grace.
  assert.match(handler, /setTimeout\(\(\) => process\.exit\(0\), \d+\)\.unref\(\)/);
});
