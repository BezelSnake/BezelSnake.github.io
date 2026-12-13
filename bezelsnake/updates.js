// One complete version at a time. Versioned script URLs make a new release
// safe to open even if an older service worker controls the first navigation.
const game=new URL('./',self.registration.scope);
const prefix='bezelsnake-private-';
const version=prefix+'1213b';
const files=[
    './','manifest.webmanifest',
    'menu/home.css?v=4bdee3719789','menu/wardrobe.css?v=80ac5d858616',
    'menu/appearance-data.js?v=23b234c2dc9b','menu/wardrobe.js?v=e52d7f02cdde',
    'menu/home.js?v=75462e9077d8','menu/audi.js?v=7ace7d653cf9',
    'menu/wordmark.png','menu/time.png','menu/length.png','menu/arenas.json',
    'menu/cosmetics.png?v=8658198b09be','menu/snake-atlas.d69cabbcb033.js',
    ...['heads','bodies','coil','spill'].map(part=>'menu/loading/'+part+'.webp'),
    'grove/local.js?v=1213b','grove/room.js?v=1213b','grove/grove.wasm?v=1213b'
].map(file=>new URL(file,game).href);
const assets=new Set(files.slice(1));

self.addEventListener('install',event=>event.waitUntil((async()=>{
    const cache=await caches.open(version);
    // addAll commits only when every response succeeds.
    await cache.addAll(files.map(url=>new Request(url,{cache:'reload'})));
    await self.skipWaiting();
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
    for(const key of await caches.keys()){
        if(key.startsWith(prefix)&&key!==version)await caches.delete(key);
    }
    await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
    const request=event.request;
    if(request.method!=='GET')return;
    const url=new URL(request.url);
    if(url.origin!==game.origin)return;
    const page=request.mode==='navigate' && [game.pathname,game.pathname+'index.html',game.pathname.slice(0,-1)].includes(url.pathname);
    const menu=url.pathname===game.pathname+'menu/home.js'||url.pathname===game.pathname+'menu/home.css';
    if(page||menu){
        // Check for updates on visits only. Never cache query strings, private
        // invites, player information, game responses or remote services.
        event.respondWith((async()=>{
            let response;
            try{
                response=await fetch(request,{cache:'no-cache'});
                if(response.status<500)return response;
            }catch{}
            return await caches.match(page?game.href:url.href,{cacheName:version}) || response || Response.error();
        })());
    }else if(assets.has(url.href)){
        event.respondWith(caches.match(url.href,{cacheName:version}).then(hit=>hit||fetch(request)));
    }
});
