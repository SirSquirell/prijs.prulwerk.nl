// Service worker: de app laadt ook bij slecht bereik, en meldingen komen hier binnen.
// Alleen eigen bestanden; de API (andere site) gaat altijd rechtstreeks.
const CACHE = "prijswacht-v5";
const SHELL = [
  "/", "/styles.css", "/app.js", "/api.js", "/dom.js", "/format.js", "/chart.js", "/meldingen.js",
  "/vendor/simplewebauthn-browser-14.0.0.js", "/fonts/plus-jakarta-sans.woff2", "/grogg.webp", "/favicon.svg", "/icon-192.png", "/manifest.webmanifest",
];

self.addEventListener("install", (e) => {
  // cache: "reload" gaat langs de browsercache; Pages laat die 10 minuten oude bestanden houden.
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: "reload" })))).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Netwerk eerst, cache als terugval. no-cache vraagt altijd na of het bestand nog klopt: zonder dat kan een nieuwe
// app.js naast een oude dom.js komen te staan.
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  const page = e.request.mode === "navigate";
  // Een gedeelde link komt binnen als /?text=...; die hoort niet in de cache.
  const key = page ? "/" : e.request;
  e.respondWith(
    (page ? fetch(e.request) : fetch(e.request, { cache: "no-cache" }))
      .then((res) => {
        if (res.ok && (!page || url.pathname === "/")) {
          const copy = res.clone();
          e.waitUntil(caches.open(CACHE).then((c) => c.put(key, copy)));
        }
        return res;
      })
      .catch(async () => (await caches.match(key)) ?? Response.error()),
  );
});

self.addEventListener("push", (e) => {
  let m = {};
  try {
    m = e.data.json();
  } catch {
    /* lege melding: dan de standaardtekst */
  }
  e.waitUntil(
    self.registration.showNotification(m.title ?? "Prijswacht", { body: m.body ?? "Er is iets veranderd in je lijst.", tag: m.tag, renotify: !!m.tag, icon: "/icon-192.png", lang: "nl", data: { url: m.url ?? "/" } }),
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url ?? "/", location.origin);
  if (url.origin !== location.origin) return;
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (open) => {
      const w = open[0];
      if (!w) return self.clients.openWindow(url.href);
      await w.focus();
      w.postMessage({ open: url.hash || "#/" });
    }),
  );
});
