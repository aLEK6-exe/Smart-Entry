/* Smart Entry scanner service worker (Spike B1).
 * Served from the site root so it can be registered with scope "/scan"
 * (a worker at /scan/sw.js would only get "/scan/", which misses "/scan").
 * It never touches the public site: only /scan and the files the scanner loads.
 *
 * Strategy
 *  - /scan (the page): cache first, refreshed in the background.
 *  - /_next/static/* (hashed, immutable) and the icons/manifest: cache first.
 *  - Everything else: untouched (goes to the network as normal).
 * The page itself also fills this cache ("Prepare for offline"). Keep CACHE_NAME in
 * sync with scanner-shell.tsx.
 */
const CACHE_NAME = "scan-shell-v1";
const PRECACHE = [
  "/scan",
  "/scan.webmanifest",
  "/icons/scan-180.png",
  "/icons/scan-192.png",
  "/icons/scan-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names
            .filter((name) => name.startsWith("scan-shell-") && name !== CACHE_NAME)
            .map((name) => caches.delete(name)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(serveShell(event));
    return;
  }
  if (url.pathname.startsWith("/_next/static/") || PRECACHE.includes(url.pathname)) {
    event.respondWith(cacheFirst(request));
  }
});

async function serveShell(event) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match("/scan", { ignoreSearch: true });

  const refresh = fetch(event.request).then((response) => {
    // A redirected response cannot be used to answer a navigation, so never store one.
    if (response.ok && !response.redirected) {
      cache.put("/scan", response.clone());
    }
    return response;
  });

  if (cached) {
    event.waitUntil(refresh.catch(() => undefined));
    return cached;
  }
  return refresh.catch(
    () =>
      new Response("Offline, and the scanner has not been prepared yet.", {
        status: 503,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      }),
  );
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok) {
    cache.put(request, response.clone());
  }
  return response;
}
