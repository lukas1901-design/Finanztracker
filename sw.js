// Service Worker: hält die App-Dateien und die Firebase-Bibliothek bereit,
// damit die App auch ohne Internet startet. Finanzdaten speichert Firebase selbst.
// Bei jeder Änderung an den App-Dateien die Versionsnummer erhöhen.
const CACHE = "finanztracker-v5";
const FB = "https://www.gstatic.com/firebasejs/13.4.0/";
const FILES = [
  "./", "./index.html", "./app.js", "./config.js", "./manifest.webmanifest",
  "./icon-180.png", "./icon-192.png", "./icon-512.png",
  FB + "firebase-app.js", FB + "firebase-auth.js", FB + "firebase-firestore.js",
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

self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  const url = new URL(e.request.url);

  // Firebase-Bibliothek (feste Version): erst Cache, sonst Netz
  if (url.href.startsWith(FB)) {
    e.respondWith(caches.match(e.request).then((r) => r || fetch(e.request).then((res) => {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copy));
      return res;
    })));
    return;
  }

  // Eigene Dateien: erst Netz (damit Updates sofort ankommen), sonst Cache.
  // Alles andere (Firebase-Server) geht direkt ans Netz.
  if (url.origin !== self.location.origin) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match("./index.html")))
  );
});
