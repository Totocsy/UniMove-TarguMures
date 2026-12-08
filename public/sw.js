// UniMove service worker: installable app + offline use.
// - app shell & data: network-first (always fresh after a deploy), cached copy when offline
// - map tiles / fonts / maplibre: stale-while-revalidate, capped cache (recently seen areas work offline)
// - routing / weather / AI APIs: network only (the app has its own fallbacks)
const VERSION = "um-v10";
const SHELL = `${VERSION}-shell`;
const RUNTIME = `${VERSION}-runtime`;
const SHELL_FILES = [
  "./", "index.html", "css/styles.css", "js/app.js", "js/engine.js", "js/i18n.js", "js/icons.js", "js/live.js", "js/guide.js", "js/cityhall.js", "js/goingout.js",
  "data/places.json", "data/transit.json", "data/poi.json", "data/campus_rides.json", "data/campus_guide.json", "data/going_out.json",
  "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png",
];
const RUNTIME_HOSTS = ["tiles.openfreemap.org", "unpkg.com", "fonts.googleapis.com", "fonts.gstatic.com"];
const MAX_RUNTIME = 600;

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(SHELL_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

async function networkFirst(req) {
  const cache = await caches.open(SHELL);
  try {
    const res = await fetch(req);
    if (res.ok) cache.put(stripQuery(req), res.clone());
    return res;
  } catch {
    return (await cache.match(stripQuery(req))) || (req.mode === "navigate" ? cache.match("index.html") : Response.error());
  }
}
// "app.js?v=7" and "app.js" are the same file for the offline copy
function stripQuery(req) { const u = new URL(req.url); u.search = ""; return u.href; }

async function staleWhileRevalidate(req) {
  const cache = await caches.open(RUNTIME);
  const hit = await cache.match(req);
  const net = fetch(req).then((res) => {
    if (res.ok || res.type === "opaque") { cache.put(req, res.clone()); trim(cache); }
    return res;
  }).catch(() => hit);
  return hit || net;
}
let trimming = false;
async function trim(cache) {
  if (trimming) return; trimming = true;
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - MAX_RUNTIME; i++) await cache.delete(keys[i]);
  trimming = false;
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin === location.origin) {
    if (url.pathname.includes("/api/")) return; // live server data: never cached
    e.respondWith(networkFirst(req));
  } else if (RUNTIME_HOSTS.includes(url.hostname)) {
    e.respondWith(staleWhileRevalidate(req));
  }
});
