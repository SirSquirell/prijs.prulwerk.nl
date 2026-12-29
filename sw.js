// Minimale service worker: de app werkt als app op je beginscherm en laadt ook bij slecht bereik.
// Alleen eigen bestanden; de API (andere site) gaat altijd rechtstreeks.
const CACHE = "prijswacht-v5";
const SHELL = ["/", "/index.html", "/styles.css", "/app.js", "/api.js", "/dom.js", "/format.js", "/chart.js", "/vendor/simplewebauthn-browser-14.0.0.js", "/favicon.svg", "/manifest.webmanifest", "/fonts/plus-jakarta-sans.woff2", "/grogg.webp"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Netwerk eerst, cache als terugval: zo zie je altijd de nieuwste versie als je online bent.
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request).then((r) => r ?? caches.match("/"))),
  );
});
