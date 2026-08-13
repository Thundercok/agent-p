/* agent-p offline support: the app opens without a network once it has loaded here before.
   PDFs, highlights and notes already live in IndexedDB; this keeps the app's own files. */
const CACHE = "agentp-app-v1";

/** "page": the app page (network first). "asset": a file that never changes (cache first). */
function strategyFor(pathname, scopePath, isNavigate) {
  if (!pathname.startsWith(scopePath)) return "none";
  if (isNavigate) return "page";
  const rest = pathname.slice(scopePath.length);
  if (/^(assets|fonts|pdfjs|models)\//.test(rest)) return "asset";
  if (rest === "favicon.svg") return "asset";
  return "none";
}

if (typeof self !== "undefined" && self.addEventListener) {
  const scopePath = () => new URL(self.registration.scope).pathname;

  self.addEventListener("install", (event) => {
    event.waitUntil(
      caches
        .open(CACHE)
        .then((cache) => cache.add(self.registration.scope))
        .catch(() => undefined)
        .then(() => self.skipWaiting())
    );
  });

  self.addEventListener("activate", (event) => {
    event.waitUntil(
      caches
        .keys()
        .then((keys) => Promise.all(keys.filter((k) => k.startsWith("agentp-app-") && k !== CACHE).map((k) => caches.delete(k))))
        .then(() => self.clients.claim())
    );
  });

  self.addEventListener("fetch", (event) => {
    const req = event.request;
    if (req.method !== "GET" || req.headers.has("range")) return;
    const url = new URL(req.url);
    if (url.origin !== self.location.origin) return;
    const kind = strategyFor(url.pathname, scopePath(), req.mode === "navigate");
    if (kind === "page") {
      event.respondWith(
        fetch(req)
          .then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(CACHE).then((c) => c.put(self.registration.scope, copy)).catch(() => undefined);
            }
            return res;
          })
          .catch(() => caches.match(self.registration.scope).then((hit) => hit || Response.error()))
      );
    } else if (kind === "asset") {
      event.respondWith(
        caches.match(req).then(
          (hit) =>
            hit ||
            fetch(req).then((res) => {
              if (res.ok && res.type === "basic") {
                const copy = res.clone();
                caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => undefined);
              }
              return res;
            })
        )
      );
    }
  });
}
