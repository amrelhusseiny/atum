// The service worker for the OpenCode console.
//
// The shell is cache-first so a repeat launch paints immediately. A browser
// only loads a new shell when a NEW service worker takes over, and a new
// worker only exists when this file's bytes change: so build-console.sh stamps
// the cache name below with the UI hash at publish time, and every shell
// change ships a new worker. A controllerchange event then tells the page to
// offer a reload. API calls never touch this cache.
//
// The value here is a placeholder for local development; what ships is
// `opencode-console-<ui hash>`.
const CACHE = "opencode-console-dev";
const SHELL = [
  "/",
  "/app.js",
  "/style.css",
  "/manifest.webmanifest",
  "/icon.svg",
  "/icon-192.png",
  "/icon-512.png",
  "/icon-maskable-512.png",
  "/apple-touch-icon.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

function update(request) {
  return fetch(request)
    .then((response) => {
      if (response && response.status === 200) {
        const copy = response.clone();
        caches.open(CACHE).then((cache) => cache.put(request, copy));
      }
      return response;
    })
    .catch(() => null);
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // A control plane must never show cached data. Health and MCP are live
  // endpoints, not part of the shell.
  if (
    url.pathname === "/healthz" ||
    url.pathname === "/mcp" ||
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/i/")
  ) {
    return;
  }

  const network = update(request);
  event.waitUntil(network);
  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return network.then(
        (response) =>
          response ||
          new Response("offline", {
            status: 503,
            headers: { "content-type": "text/plain; charset=utf-8" },
          }),
      );
    }),
  );
});
