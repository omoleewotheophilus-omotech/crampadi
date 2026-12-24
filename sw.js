/* CramPadi service worker — offline-first.
   Bump CACHE_VERSION whenever app files or questions change. */
const CACHE_VERSION = "crampadi-v11";
const CORE_ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./manifest.webmanifest",
  "./data/questions-1.json",
  "./data/questions-2.json",
  "./data/questions-3.json",
  "./data/questions-4.json",
  "./data/questions-5.json",
  "./data/questions-6.json",
  "./data/questions-7.json",
  "./data/questions-8.json",
  "./data/questions-9.json",
  "./data/questions-10.json",
  "./data/novel-story.json",
  "./data/novel-questions.json",
  "./data/repeated-1.json",
  "./data/repeated-2.json",
  "./data/extra-1.json",
  "./data/extra-2.json",
  "./data/extra-3.json",
  "./data/extra-4.json",
  "./data/extra-5.json",
  "./data/extra-6.json",
  "./data/extra-7.json",
  "./data/extra-8.json",
  "./data/extra-9.json",
  "./data/extra-10.json",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION)
      .then((cache) => cache.addAll(CORE_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // App shell / navigations: cache first, fall back to index for SPA routes.
  if (req.mode === "navigate") {
    event.respondWith(
      caches.match("./index.html").then((cached) =>
        cached || fetch(req).catch(() => caches.match("./index.html"))
      )
    );
    return;
  }

  // Everything else (JS/CSS/JSON/icons): cache first, then network,
  // and refresh the cache in the background when online.
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((cached) => {
      const network = fetch(req).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_VERSION).then((cache) => cache.put(req, copy));
        }
        return res;
      }).catch(() => cached);
      return cached || network;
    })
  );
});
