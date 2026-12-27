/* agent-p offline support: the app opens without a network once it has loaded here before.
   PDFs, highlights and notes already live in IndexedDB; this keeps the app's own files. */
/* The build replaces these two lines (vite.config.ts): the cache name carries the build's hash, so
   each deploy starts a fresh cache and the old one, with its old hashed files, is deleted. */
const CACHE = "agentp-app-dev";
const PRECACHE = [];

/** Old caches of this app: everything but the current build's. */
function staleCaches(keys, current) {
  return keys.filter((k) => k.startsWith("agentp-app-") && k !== current);
}

/** "page": the app page (network first). "asset": a file that never changes (cache first). */
function strategyFor(pathname, scopePath, isNavigate) {
  // GitHub Pages subpath URLs may be visited without a trailing slash (e.g. /agent-p).
  if (isNavigate && scopePath.length > 1 && pathname === scopePath.slice(0, -1)) return "page";
  if (!pathname.startsWith(scopePath)) return "none";
  const rest = pathname.slice(scopePath.length);
  // Only the app page itself: opening a sample PDF in its own tab must not replace it.
  if (isNavigate) return rest === "" || rest === "index.html" ? "page" : "none";
  if (/^(assets|fonts|pdfjs|models)\//.test(rest)) return "asset";
  if (rest === "favicon.svg") return "asset";
  return "none";
}

/**
 * The app's own files that the page loads (script, styles, icon). On the first visit they are
 * fetched before this worker runs, so it must fetch them itself, or offline opens a blank page.
 */
function assetUrlsIn(html, scopeHref) {
  const scope = new URL(scopeHref);
  const found = new Set();
  const re = /\b(?:src|href)\s*=\s*["']([^"'#?]+)["']/gi;
  let m;
  while ((m = re.exec(html))) {
    let url;
    try {
      url = new URL(m[1], scope);
    } catch {
      continue;
    }
    if (url.origin !== scope.origin) continue;
    if (strategyFor(url.pathname, scope.pathname, false) === "asset") found.add(url.href);
  }
  return [...found];
}

function isHtml(res) {
  return res.ok && (res.headers.get("content-type") || "").includes("text/html");
}

if (typeof self !== "undefined" && self.addEventListener) {
  const scopePath = () => new URL(self.registration.scope).pathname;

  self.addEventListener("install", (event) => {
    event.waitUntil(
      caches
        .open(CACHE)
        .then((cache) =>
          fetch(self.registration.scope, { cache: "no-cache" }).then((res) => {
            if (!isHtml(res)) return undefined;
            return res
              .clone()
              .text()
              .then((html) =>
                cache.put(self.registration.scope, res).then(() => {
                  // The files index.html names, plus what opening a saved PDF needs (pdf.js and its
                  // worker), which the page only loads later. Each on its own: one failure drops nothing else.
                  const urls = new Set(assetUrlsIn(html, self.registration.scope));
                  for (const rel of PRECACHE) urls.add(new URL(rel, self.registration.scope).href);
                  return Promise.all([...urls].map((u) => cache.add(u).catch(() => undefined)));
                })
              );
          })
        )
        .catch(() => undefined)
        .then(() => self.skipWaiting())
    );
  });

  self.addEventListener("activate", (event) => {
    event.waitUntil(
      caches
        .keys()
        .then((keys) => Promise.all(staleCaches(keys, CACHE).map((k) => caches.delete(k))))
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
            if (isHtml(res)) {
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
