"""Local two-tab demonstration of the Audi gateway using a small test arena."""
import argparse
import asyncio
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import itertools
import math
from pathlib import Path
import runpy
from threading import Thread

from websockets.asyncio.server import serve
from websockets.exceptions import ConnectionClosed

from gateway import ARENA, PATH, check_path, handle

GAME = Path(__file__).resolve().parents[1]
SETUP, SPAWN = runpy.run_path(str(GAME / "movement/replay.py"))["fixture"]()


class PreviewPage(SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path.split("?")[0] not in ("/", "/index.html"):
            return super().do_GET()
        html = (GAME / "index.html").read_text(encoding="utf-8").replace(
            'name="bezel-audi-gateway" content=""',
            f'name="bezel-audi-gateway" content="{self.server.gateway}"').replace(
            'id="input-server" type="text"', f'id="input-server" value="{ARENA}" type="text"').replace(
            '<h2 id="quick-access-title" class="home-section-heading">Join a server</h2>',
            '<p>Local gateway preview · open a second tab to see another player.</p>')
        body = html.encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


async def preview(port):
    peers = {}
    ids = itertools.cycle(range(1, 65536))

    def spawn(peer):
        packet = bytearray(SPAWN)
        packet[3:5] = peer["id"]
        packet[17] = peer["id"][1] % 9
        x, y = peer["x"], peer["y"]
        for index, value in [(18, x), (21, y), (27, x - 42*24), (30, y)]:
            packet[index:index+3] = round(5*value).to_bytes(3, "big")
        packet[24:25] = bytes([len(peer["name"])]) + peer["name"]
        return bytes(packet[2:])

    async def broadcast(owner, code, payload):
        # Modern arena frames omit the ID in the local player's own updates.
        await asyncio.gather(*(ws.send(code + (b"" if ws is owner else peers[owner]["id"]) + payload)
                               for ws in peers), return_exceptions=True)

    async def game(ws):
        try:
            if await ws.recv() != b"\1" or await ws.recv() != b"c\0":
                return
            await ws.send(b"6" + b"a"*183)
            await ws.recv()
            join = await ws.recv()
            if len(join) < 26 or join[0] != 115:
                return
            n = next(ids)
            me = {"id": n.to_bytes(2, "big"), "name": join[26:26+join[25]],
                  "x": 1200., "y": 1000.+90*(n%3), "heading": 0}
            await ws.send(bytes(SETUP[2:]))
            await ws.send(spawn(me))
            others = list(peers.items())
            peers[ws] = me
            for other, peer in others:
                await ws.send(spawn(peer))
                await asyncio.gather(other.send(spawn(me)), return_exceptions=True)
            async for packet in ws:
                if packet == bytes([251]):
                    await ws.send(b"p")
                elif isinstance(packet, bytes) and len(packet) == 1 and packet[0] < 251:
                    heading = round(packet[0]*256/251) % 256
                    code = b"4" if (heading-me["heading"]) % 256 < 128 else b"E"
                    me["heading"] = heading
                    await broadcast(ws, code, bytes([heading]))
        except ConnectionClosed:
            pass
        finally:
            old = peers.pop(ws, None)
            if old:
                await asyncio.gather(*(other.send(b"s"+old["id"]) for other in peers), return_exceptions=True)

    async def move():
        while True:
            await asyncio.sleep(.30)
            for ws, peer in list(peers.items()):
                if ws not in peers:
                    continue
                angle = peer["heading"]*math.tau/256
                peer["x"] = min(40000,max(1100,peer["x"]+42*math.cos(angle)))
                peer["y"] = min(40000,max(100,peer["y"]+42*math.sin(angle)))
                values = [peer["heading"]*256,round(peer["x"]),round(peer["y"])]
                await broadcast(ws, b"=", b"".join(v.to_bytes(2,"big") for v in values))

    with ThreadingHTTPServer(("127.0.0.1", port), partial(PreviewPage, directory=str(GAME))) as http:
        home = f"http://127.0.0.1:{http.server_port}"
        async with serve(game,"127.0.0.1",0) as arena:
            routes = [("host", f"ws://127.0.0.1:{arena.sockets[0].getsockname()[1]}/slither", None)]
            async with serve(partial(handle,routes=routes),"127.0.0.1",0,
                             origins=[home],process_request=check_path) as bridge:
                http.gateway = f"ws://127.0.0.1:{bridge.sockets[0].getsockname()[1]}{PATH}"
                Thread(target=http.serve_forever,daemon=True).start()
                print(home, flush=True)
                try:
                    await move()
                finally:
                    http.shutdown()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=0)
    try:
        asyncio.run(preview(parser.parse_args().port))
    except KeyboardInterrupt:
        pass
