const CACHE_NAME = "rehoboth-business-control-v20";
const APP_SHELL = [
  "./",
  "./index.html",
  "./style.css?v=20261224-20",
  "./db.js?v=20261224-20",
  "./App.js?v=20261224-20",
  "./daily-motivations.js",
  "./manifest.json?v=20261224-20",
  "./rehoboth-app-icon.svg?v=20261224-20",
  "./rehoboth-logo.svg",
  "./rehoboth-logo.svg?v=20261224-20"
];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys
          .filter(key =>
            key.startsWith("rehoboth-business-control-") &&
            key !== CACHE_NAME
          )
          .map(key => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // HTML, JavaScript, CSS et manifeste : réseau prioritaire pour éviter
  // qu'une ancienne version de l'application reste affichée.
  const isAppResource =
    request.mode === "navigate" ||
    /\.(?:html|js|css|json)$/.test(url.pathname);

  if (isAppResource) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      try {
        const response = await fetch(request, { cache: "no-store" });
        if (response && response.ok) {
          await cache.put(request, response.clone());
          if (request.mode === "navigate") {
            await cache.put("./index.html", response.clone());
          }
        }
        return response;
      } catch (error) {
        return (await cache.match(request)) ||
          (request.mode === "navigate" ? await cache.match("./index.html") : null) ||
          Response.error();
      }
    })());
    return;
  }

  // Autres ressources : cache d'abord, puis réseau.
  event.respondWith((async () => {
    const cached = await caches.match(request);
    if (cached) return cached;
    const response = await fetch(request);
    if (response && response.ok) {
      const cache = await caches.open(CACHE_NAME);
      await cache.put(request, response.clone());
    }
    return response;
  })());
});