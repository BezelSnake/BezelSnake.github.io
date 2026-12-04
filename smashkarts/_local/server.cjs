'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const host = '127.0.0.1';
const port = 8784;
const mime = {
  '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8',
  '.js':'text/javascript; charset=utf-8', '.jpg':'image/jpeg',
  '.png':'image/png', '.woff2':'font/woff2', '.txt':'text/plain; charset=utf-8'
};
const files = new Set([
  'index.html', 'garage.css', 'garage.js', 'assets/arena.jpg', 'assets/poster.jpg',
  'assets/icon.png', 'assets/display.woff2', 'assets/ui.woff2',
  'assets/display-OFL.txt', 'assets/ui-OFL.txt'
]);

const server = http.createServer((req,res) => {
  if (req.headers.host !== host+':'+port && req.headers.host !== 'localhost:'+port) {
    res.writeHead(403).end(); return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, {Allow:'GET, HEAD'}).end(); return;
  }
  const route = req.url.split('?',1)[0];
  if (route === '/health') {
    res.writeHead(200, {'Content-Type':mime['.txt'],'Cache-Control':'no-store'}).end('kart-garage/v1'); return;
  }
  const file = route === '/' ? 'index.html' : route.slice(1);
  if (!files.has(file)) { res.writeHead(404).end(); return; }
  const absolute = path.join(__dirname,'..',file);
  fs.stat(absolute,(error,stat) => {
    if (error || !stat.isFile()) { res.writeHead(404).end(); return; }
    res.writeHead(200, {
      'Content-Type': mime[path.extname(file)], 'Content-Length':stat.size,
      'Cache-Control':'no-cache', 'X-Content-Type-Options':'nosniff',
      'Referrer-Policy':'strict-origin-when-cross-origin',
      'Content-Security-Policy':"default-src 'self'; frame-src https://smashkarts.io https://www.smashkarts.io; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
    });
    if (req.method === 'HEAD') { res.end(); return; }
    const stream = fs.createReadStream(absolute);
    stream.on('error', () => res.destroy());
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  });
});
server.on('error', error => { console.error('Kart Garage:', error.message); process.exitCode = 1; });
server.listen(port,host, () => console.log('Kart Garage is running at http://'+host+':'+port+'/'));
