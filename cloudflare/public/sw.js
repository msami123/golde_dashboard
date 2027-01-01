// Only the public app shell, never API responses, sessions or the release marker.
const version = "gold-app-__RELEASE__";
const files = [
  "/", "/app.js", "/updates.js", "/session.js", "/app.css", "/portfolio.js", "/chart.js",
  "/fixtures.js", "/export.js", "/fflate.js", "/fonts/manrope.woff2", "/fonts/readex-pro.woff2",
  "/icons.js", "/manifest.webmanifest", "/app-32.png", "/app-180.png", "/app-192.png",
  "/app-512.png", "/app-maskable-512.png",
];

async function install() {
  const cache = await caches.open(version);
  await cache.addAll(files.map(path => new Request(path, { cache: "no-store" })));
  await self.skipWaiting();
}

async function activate() {
  const keys = await caches.keys();
  const old = keys.filter(key => key !== version &&
    (key.startsWith("gold-preview-") || key.startsWith("gold-app-")));
  await Promise.all(old.map(key => caches.delete(key)));
  await self.clients.claim();
}

self.addEventListener("install", event => event.waitUntil(install()));
self.addEventListener("activate", event => event.waitUntil(activate()));
self.addEventListener("fetch", event => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);
  if (request.method !== "GET" || origin !== self.location.origin || !files.includes(pathname)) return;
  // An update check must reach the network, never the offline fallback.
  if (request.cache === "no-store" && request.mode !== "navigate") return;
  event.respondWith(fetch(request).catch(async () =>
    (await (await caches.open(version)).match(pathname)) || Response.error()));
});
