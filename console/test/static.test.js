// The static-file rules: what the browser may fetch before logging in, and
// what must never be answered with the SPA shell.
import test from "node:test";
import assert from "node:assert/strict";
import { isPublicPath } from "../lib/auth.js";

const PUBLIC = [
  "/",
  "/app.js",
  "/style.css",
  "/TerminalPanel.js",
  "/shell/demo",
  "/shell/demo/",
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
];

test("every shell asset is public", () => {
  for (const path of PUBLIC) assert.equal(isPublicPath(path), true, path);
});

test("api, file proxy and unknown asset paths stay protected", () => {
  const protectedPaths = [
    "/api/state",
    "/api/login",
    "/i/demo/workspace/AGENTS.md",
    "/i/demo/workspace/bundle.js",
    "/i/demo/open",
    "/nonexistent-route",
    "/shell/",
    "/shell/a/b",
    "/shell/Bad_Name",
    "/shell/demo/extra",
    "/icon-404.png",
    "/script.js.map",
    "/style.cssx",
  ];
  for (const path of protectedPaths) assert.equal(isPublicPath(path), false, path);
});

test("the asset pattern is a flat same-origin name only", () => {
  // A directory or a traversal must not be treated as a public asset.
  assert.equal(isPublicPath("/assets/app.js"), false);
  assert.equal(isPublicPath("/../app.js"), false);
  assert.equal(isPublicPath("/app.js/"), false);
});
