// GitHub Pages serves HTML with a ten-minute freshness lifetime. Ask for
// validation on the next visit. An open arena never reloads mid-round.
const game = new URL('./', self.registration.scope);

self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
    const request = event.request;
    if (request.method !== 'GET') return;
    const url = new URL(request.url);
    if (url.origin !== game.origin) return;
    const page = request.mode === 'navigate' &&
        (url.pathname === game.pathname || url.pathname === game.pathname + 'index.html');
    const menu = url.pathname === game.pathname + 'menu/home.js' ||
        url.pathname === game.pathname + 'menu/home.css';
    if (page || menu) {
        event.respondWith(fetch(request, {cache: 'no-cache'}).catch(() =>
            fetch(request, {cache: 'force-cache'})
        ));
    }
});
