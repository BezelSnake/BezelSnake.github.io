"""Serve Audi's fixed public game route and previously issued browser invites."""
import asyncio
import hmac
import mimetypes
import os
from functools import partial
from http import HTTPStatus
from http.cookies import SimpleCookie, CookieError
from pathlib import Path

from websockets.asyncio.server import unix_serve
from websockets.datastructures import Headers
from websockets.http11 import Response
from gateway import handle, ARENA

site = Path(__file__).resolve().parent / 'site'
prefix = '/audi/'
menu_origins = ['https://bezelsnake.io', 'https://www.bezelsnake.io']
origins = [*menu_origins, 'https://api.bezelsnake.io']
key = (Path(os.environ['CREDENTIALS_DIRECTORY']) / 'invite').read_bytes().strip()
session = hmac.digest(key, b'BezelSnake private arena cookie version 1', 'sha256').hex()
files = {prefix + f.relative_to(site).as_posix(): f for f in site.rglob('*') if f.is_file()}
landing = b"""<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Audi's arena</title><body style="background:#212121;color:white;font:18px system-ui;margin:10%"><h1>Audi's private arena</h1><p id="status">Open your private invite to play.</p><script>
(async()=>{const key=location.hash.slice(1);if(!/^[A-Za-z0-9_-]{43}$/.test(key))return;
const status=document.getElementById('status');status.textContent='Opening the arena...';
try{const r=await fetch('admission',{headers:{Authorization:'Bearer '+key},cache:'no-store'});
if(r.ok){const check=await fetch('session',{cache:'no-store'});if(check.status===204){location.reload();return}
status.textContent='Allow site cookies for this private arena, then reopen your invite.';return}
status.textContent='This invitation was declined. Open the full private invite again.'}catch{status.textContent='The gateway could not be reached. Try again in a moment.'}})()
</script>"""

def reply(code, body=b'', content='text/plain; charset=utf-8', extra=()):
    headers = Headers([('Content-Type', content), ('Content-Length', str(len(body))),
                       ('Cache-Control','private, no-store'), ('Referrer-Policy','no-referrer'),
                       ('X-Content-Type-Options','nosniff'), ('X-Frame-Options','DENY'), *extra])
    return Response(code, HTTPStatus(code).phrase, headers, body)

def has_cookie(req):
    cookies = SimpleCookie()
    try:
        cookies.load('; '.join(req.headers.get_all('Cookie')))
    except CookieError:
        return False
    value = cookies.get('__Secure-BezelAudi')
    return bool(value and hmac.compare_digest(value.value.encode(),session.encode()))

def request(conn, req):
    path = req.path.partition('?')[0]
    origins_sent = req.headers.get_all('Origin')
    origin = origins_sent[0] if len(origins_sent) == 1 else None
    if req.path == prefix + 'bezel-audi':
        if origin not in origins:
            return reply(403)
        return None if req.headers.get('Upgrade','').lower() == 'websocket' else reply(400)
    # Menus cached before IP-only joins check this before opening the socket.
    if req.path == prefix + 'session' and origin in menu_origins:
        return reply(204)
    if path == prefix + 'admission':
        auth = req.headers.get_all('Authorization')
        if len(auth)!=1 or not hmac.compare_digest(auth[0].encode(),b'Bearer '+key):
            return reply(403)
        return reply(204,extra=[('Set-Cookie','__Secure-BezelAudi='+session+'; Secure; HttpOnly; SameSite=Lax; Path=/audi/; Max-Age=2592000')])
    if not has_cookie(req):
        return reply(200,landing,'text/html; charset=utf-8') if path == prefix else reply(404)
    if path == prefix + 'session':
        return reply(204)
    file = files.get(prefix+'index.html' if path == prefix else path)
    if file is None:
        return reply(404)
    return reply(200,file.read_bytes(),mimetypes.guess_type(str(file))[0] or 'application/octet-stream')

async def main():
    # Kernel routing in this namespace permits only the game IP and port on arena0.
    routes=[('radmin','ws://'+ARENA+'/slither',None)]
    async with unix_serve(partial(handle,routes=routes),'/run/bezel-audi-web/game.sock',
                          origins=origins,process_request=request,compression=None,max_size=131072,max_queue=16):
        await asyncio.Future()

if __name__=='__main__':
    asyncio.run(main())
