// Only the public app shell, never API responses, sessions, or user data.
const version = "gold-app-v8";
const files = ["/","/app.js","/session.js","/app.css","/portfolio.js","/chart.js","/fixtures.js","/export.js","/fflate.js","/fonts/manrope.woff2","/fonts/readex-pro.woff2","/icons.js",
  "/manifest.webmanifest","/app-180.png","/app-192.png","/app-512.png","/logo.svg"];
self.addEventListener("install",event=>{
  event.waitUntil(caches.open(version).then(cache=>cache.addAll(files)));
});
self.addEventListener("activate",event=>{
  event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>(k.startsWith("gold-preview-")||k.startsWith("gold-app-"))&&k!==version).map(k=>caches.delete(k)))));
});
self.addEventListener("fetch",event=>{
  const {origin,pathname} = new URL(event.request.url);
  if(event.request.method!=="GET" || origin!==self.location.origin || !files.includes(pathname)) return;
  event.respondWith(fetch(event.request).catch(()=>caches.open(version).then(cache=>cache.match(pathname))));
});
