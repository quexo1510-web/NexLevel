// NexLevel service worker: network-first (so updates reach users immediately), cache only as offline fallback.
const CACHE='nexlevel-v55';
const CORE=['./','./index.html','./styles.css','./app.js','./online.js','./games.js','./manifest.webmanifest','./icon.svg','./nexlevel-logo.png'];
self.addEventListener('install',e=>e.waitUntil((async()=>{const c=await caches.open(CACHE);await Promise.all(CORE.map(p=>c.add(p).catch(()=>{})));await self.skipWaiting()})()));
self.addEventListener('activate',e=>e.waitUntil((async()=>{for(const k of await caches.keys())if(k!==CACHE)await caches.delete(k);await self.clients.claim()})()));
self.addEventListener('fetch',e=>{
  const r=e.request,u=new URL(r.url);
  if(r.method!=='GET'||u.origin!==location.origin||u.pathname.startsWith('/api/')||u.pathname==='/healthz')return; // never touch API / live data
  e.respondWith((async()=>{
    try{const res=await fetch(r);if(res.ok&&!u.pathname.startsWith('/media/')){const copy=res.clone();caches.open(CACHE).then(c=>c.put(r,copy)).catch(()=>{})}return res}
    catch{return (await caches.match(r))||(r.mode==='navigate'?await caches.match('./index.html'):null)||Response.error()}
  })());
});
