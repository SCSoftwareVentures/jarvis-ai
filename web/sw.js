const cacheName = "jarvis-offline-v2";
const offlinePaths = ["/offline.html", "/style.css"];
self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    for (const path of offlinePaths) {
      const response = await fetch(path,{redirect:"error",cache:"no-store"});
      if (!response.ok || new URL(response.url).origin!==self.location.origin
        || !response.headers.get("content-type")?.startsWith(path.endsWith(".css")?"text/css":"text/html")) {
        throw new Error("Offline asset unavailable");
      }
      await cache.put(path,response);
    }
  })());
});
self.addEventListener("activate",event=>{
  event.waitUntil((async()=>{
    for (const key of await caches.keys()) if (key.startsWith("jarvis-offline-")&&key!==cacheName) await caches.delete(key);
    await self.clients.claim();
  })());
});
self.addEventListener("fetch",event=>{
  const {request} = event;
  const url = new URL(request.url);
  if (request.method!=="GET" || url.origin!==self.location.origin) return;
  if (offlinePaths.includes(url.pathname)) {
    event.respondWith(fetch(request).catch(async()=> (await caches.match(url.pathname)) ?? Response.error()));
    return;
  }
  if (request.mode==="navigate" && ["/","/business","/autopilot"].includes(url.pathname)) {
    event.respondWith(fetch(request).catch(async()=> (await caches.match("/offline.html")) ?? Response.error()));
  }
});
