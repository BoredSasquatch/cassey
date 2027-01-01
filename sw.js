/* Caches the app shell only. Cassey works online only: data and sign-in always go to the network.
   Bump VERSION at every checkpoint so browsers pick up the new files. */
const VERSION="cassey-v16";
const SHELL=["./","index.html","config.js","css/app.css","js/store.js","js/logic.js","js/demo.js","js/importer.js","js/backup.js","js/app.js","js/casting.js","js/board.js","js/messages.js","js/todo.js","js/sheet.js","manifest.webmanifest","img/icon.png","img/logo-colour.png",
  "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/dist/umd/supabase.js"];
self.addEventListener("install",e=>{e.waitUntil(caches.open(VERSION).then(c=>Promise.all(SHELL.map(u=>c.add(new Request(u,{cache:"reload"})).catch(()=>{})))).then(()=>self.skipWaiting()));});
self.addEventListener("activate",e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k.startsWith("cassey-")&&k!==VERSION).map(k=>caches.delete(k)))).then(()=>self.clients.claim()));});
self.addEventListener("fetch",e=>{
  const u=new URL(e.request.url);
  if(e.request.method!=="GET")return;
  if(u.hostname.endsWith("supabase.co")||u.pathname.includes("/auth/"))return;   // never cache live data or sign-in
  const own=u.origin===location.origin, cdn=u.hostname.includes("jsdelivr");
  if(!own&&!cdn)return;
  // network first so updates arrive; the cached shell is only a fallback for the page itself
  e.respondWith(fetch(e.request).then(r=>{if(r.ok){const c=r.clone();caches.open(VERSION).then(x=>x.put(e.request,c));}return r;})
    .catch(()=>caches.match(e.request,{ignoreSearch:true}).then(r=>r||caches.match("index.html"))));
});
