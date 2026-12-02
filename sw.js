// Service Worker: hält die App-Dateien bereit, damit sie sich wie eine
// installierte App startet. Finanzdaten werden NICHT zwischengespeichert.
// Bei jeder Änderung an den App-Dateien die Versionsnummer erhöhen.
const CACHE = "finanztracker-v1";
const FILES = [
  "./", "./index.html", "./app.js", "./config.js", "./manifest.webmanifest",
  "./icon-180.png", "./icon-192.png", "./icon-512.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Eigene Dateien: erst Netz (damit Updates sofort ankommen), sonst Cache.
// Alles andere (z. B. Supabase) geht direkt ans Netz.
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request).then((r) => r || caches.match("./index.html")))
  );
});
