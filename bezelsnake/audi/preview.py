"""Local two-tab demonstration of the Audi gateway using a small test arena."""
import argparse
import asyncio
from collections import deque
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
STEP = SETUP[26]
CENTER = int.from_bytes(SETUP[3:6], "big")
KNOTS = 25


def angle_word(angle, bits):
    return round(angle * (1 << bits) / math.tau) % (1 << bits)


class PreviewSnake:
    def __init__(self, number, name):
        self.id = number.to_bytes(2, "big")
        self.name = name
        self.x, self.y = CENTER, CENTER + 90 * (number % 3)
        self.angle = self.target = 0.
        self.speed = 4.5
        self.trail = deque(((self.x - i * STEP, self.y) for i in reversed(range(KNOTS))), maxlen=KNOTS)

    def turn(self):
        delta = math.remainder(self.target - self.angle, math.tau)
        return (b"3" if delta < 0 else b"5"), bytes([angle_word(self.angle, 8), angle_word(self.target, 8)])

    def advance(self, dt):
        scale = 1 + (KNOTS - 2) / 106
        scale_turn = .13 + .87 * ((7 - scale) / 6) ** 2
        limit = .033 * scale_turn * min(1, self.speed / 4.8) * dt / .008
        old = self.angle
        delta = math.remainder(self.target - old, math.tau)
        change = max(-limit, min(limit, delta))
        self.angle = (old + change) % math.tau
        distance = self.speed * dt / .032
        dx, dy = distance * math.cos(old + change / 2), distance * math.sin(old + change / 2)
        last_x, last_y = self.trail[-1]
        ox, oy = self.x - last_x, self.y - last_y
        self.x += dx
        self.y += dy
        if math.hypot(self.x - last_x, self.y - last_y) < STEP:
            return None
        # Each normal body update adds exactly one knot. Place it where the
        # head crossed the segment length, independent of the simulation tick.
        dot = ox * dx + oy * dy
        fraction = (math.sqrt(max(0., dot*dot + distance**2 * (STEP**2 - ox*ox - oy*oy))) - dot) / distance**2
        x, y = self.x - dx + fraction*dx, self.y - dy + fraction*dy
        self.trail.append((x,y))
        direction = math.atan2(y - last_y, x - last_x)
        return angle_word(direction,16).to_bytes(2,"big") + round(x).to_bytes(2,"big") + round(y).to_bytes(2,"big")

    def spawn(self):
        packet = bytearray(SPAWN[:24])
        packet[3:5] = self.id
        for offset, angle in [(5,self.angle),(9,self.target)]:
            packet[offset:offset+3] = round((angle % math.tau) / math.tau * 0xffffff).to_bytes(3,"big")
        packet[12:14] = round(self.speed * 1000).to_bytes(2,"big")
        packet[17] = self.id[1] % 9
        packet[18:21] = round(5*self.x).to_bytes(3,"big")
        packet[21:24] = round(5*self.y).to_bytes(3,"big")
        packet.extend(bytes([len(self.name)]) + self.name + bytes([0,255]))
        x, y = self.trail[0]
        for coord in (x,y):
            packet.extend(round(5*coord).to_bytes(3,"big"))
        x, y = round(5*x)/5, round(5*y)/5
        for px, py in list(self.trail)[1:-1]:
            qx, qy = round((px-x)*2), round((py-y)*2)
            packet.extend((127+qx,127+qy))
            x, y = x+qx/2, y+qy/2
        hx, hy = self.trail[-1]
        packet.extend(angle_word(math.atan2(hy-y,hx-x),16).to_bytes(2,"big"))
        return bytes(packet[2:])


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

    async def broadcast(owner, code, payload):
        # Modern arena frames omit the ID in the local player's own updates.
        await asyncio.gather(*(ws.send(code + (b"" if ws is owner else peers[owner].id) + payload)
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
            me = PreviewSnake(next(ids), join[26:26+join[25]])
            await ws.send(bytes(SETUP[2:]))
            await ws.send(me.spawn())
            others = list(peers.items())
            peers[ws] = me
            for other, peer in others:
                await ws.send(peer.spawn())
                code, angles = peer.turn()
                await ws.send(code + peer.id + angles)
                await asyncio.gather(other.send(me.spawn()), return_exceptions=True)
            async for packet in ws:
                if packet == bytes([251]):
                    await ws.send(b"p")
                elif isinstance(packet, bytes) and len(packet) == 1 and packet[0] < 251:
                    me.target = packet[0]*math.tau/251
                    await broadcast(ws, *me.turn())
                elif packet in (bytes([253]), bytes([254])):
                    me.speed = 9. if packet[0] == 253 else 4.5
                    await broadcast(ws, b"3", bytes([round(me.speed*18)]))
        except ConnectionClosed:
            pass
        finally:
            old = peers.pop(ws, None)
            if old:
                await asyncio.gather(*(other.send(b"s"+old.id) for other in peers), return_exceptions=True)

    async def move():
        clock = asyncio.get_running_loop().time
        previous = clock()
        while True:
            await asyncio.sleep(1/60)
            now = clock()
            dt, previous = min(now-previous, .05), now
            for ws, peer in list(peers.items()):
                if ws not in peers:
                    continue
                if math.hypot(peer.x-CENTER, peer.y-CENTER) > CENTER-STEP:
                    try:
                        await ws.send(b"v\0")
                        await ws.close()
                    except ConnectionClosed:
                        pass
                    continue
                knot = peer.advance(dt)
                if knot and ws in peers:
                    await broadcast(ws, b"=", knot)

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
