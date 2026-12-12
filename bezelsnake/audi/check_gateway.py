"""Run the actual join form through the game bridge to a local Slither fixture."""
import asyncio
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import math
from pathlib import Path
import runpy
from threading import Thread

from playwright.async_api import async_playwright
from websockets.asyncio.client import connect
from websockets.asyncio.server import serve
from websockets.exceptions import InvalidStatus

from gateway import ARENA, PATH, check_path, handle
from preview import PreviewSnake, STEP

GAME = Path(__file__).resolve().parents[1]
SETUP, SPAWN = runpy.run_path(str(GAME / "movement/replay.py"))["fixture"]()


class QuietHTTP(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def endpoint(server, path):
    return f"ws://127.0.0.1:{server.sockets[0].getsockname()[1]}{path}"


def check_turning_trail():
    snake = PreviewSnake(8, b"Turning")
    snake.target = math.pi
    last = snake.angle
    for _ in range(100):
        snake.advance(.016)
        assert abs(math.remainder(snake.angle-last, math.tau)) < .07
        last = snake.angle
    assert snake.angle == math.pi
    # Decode the snapshot a late joiner receives and check every curved body knot.
    packet = b"\0\0" + snake.spawn()
    start = 27 + len(snake.name)
    x, y = (int.from_bytes(packet[i:i+3],"big") / 5 for i in (start,start+3))
    decoded = [(x,y)]
    for i in range(start+6,len(packet)-2,2):
        x += (packet[i]-127)/2
        y += (packet[i+1]-127)/2
        decoded.append((x,y))
    angle = int.from_bytes(packet[-2:],"big") * math.tau / 65536
    decoded.append((x+STEP*math.cos(angle), y+STEP*math.sin(angle)))
    assert len(decoded) == len(snake.trail)
    assert all(math.dist(a,b)<.5 for a,b in zip(decoded,snake.trail))


async def check(home):
    games = asyncio.Queue()
    failures = []

    async def arena(ws):
        try:
            assert ws.request.path == "/slither"
            assert await ws.recv() == bytes([1])
            assert await ws.recv() == b"c\0"
            await ws.send(b"\0\x0c6" + b"a" * 183)
            assert len(await ws.recv()) == 27
            assert (await ws.recv())[0] == ord("s")
            await ws.send(bytes(SETUP))
            await ws.send(bytes(SPAWN))
            games.put_nowait(ws)
            async for packet in ws:
                if packet == bytes([251]):
                    await ws.send(b"\0\x0cp")
        except Exception as error:
            failures.append(str(error))
            raise

    async with serve(arena, "127.0.0.1", 0) as game, serve(
        arena, "127.0.0.1", 0, process_request=lambda c, r: c.respond(503, "Offline")
    ) as offline:
        routes = [("radmin", endpoint(offline, "/slither"), None),
                  ("host", endpoint(game, "/slither"), None)]
        async with serve(partial(handle, routes=routes, timestamped=True), "127.0.0.1", 0,
                         origins=[home], process_request=check_path) as gateway:
            url = endpoint(gateway, PATH)
            for test_url, origin, code in [(url + "?target=elsewhere", home, 404),
                                           (url, "https://example.org", 403)]:
                try:
                    async with connect(test_url, origin=origin, proxy=None):
                        raise AssertionError("Unexpected gateway access")
                except InvalidStatus as error:
                    assert error.response.status_code == code

            async with async_playwright() as pw:
                browser = await pw.chromium.launch(channel="chrome")
                ctx = await browser.new_context()
                # External services are independent of this test arena.
                await ctx.route("https://**", lambda route: route.abort())
                page = await ctx.new_page()
                page.on("pageerror", lambda err: failures.append(str(err)))
                await page.goto(home)
                # Also cover private deployments that haven't set their host URL yet.
                await page.locator('#bezel-audi-gateway').evaluate("(meta) => {meta.content=''}")
                await page.locator("#input-server").fill(ARENA)
                await page.locator("#btn-play").click()
                await page.wait_for_function("document.querySelector('#status-text').textContent.includes('awaiting a public gateway address')")
                assert await page.locator("#audi-setup-link").is_visible()
                assert await page.evaluate("!network.ws && !network.audiSession")
                await page.locator("#btn-settings").click()
                for _ in range(4):
                    await page.locator("#developer-unlock").click()
                assert await page.locator("#audi-options").is_hidden()
                await page.locator("#developer-unlock").click()
                await page.locator("#audi-options summary").click()
                async def no_reply(ws):
                    await ws.wait_closed()
                async with serve(no_reply,"127.0.0.1",0) as silent:
                    await page.locator("#audi-gateway-url").fill(endpoint(silent,PATH))
                    await page.locator("#audi-save").click()
                    await page.locator("#btn-home").click()
                    await page.locator("#btn-play").click()
                    await page.wait_for_function("network.ws?.readyState===WebSocket.OPEN")
                    await page.locator("#btn-cancel-join").click()
                    assert not game.connections and await page.evaluate("!network.ws && !network.audiSession")
                await page.locator("#btn-settings").click()
                await page.locator("#audi-gateway-url").fill(url)
                await page.locator("#audi-save").click()
                await page.locator("#btn-home").click()

                async def join(tab):
                    await tab.locator("#input-server").fill(ARENA)
                    await tab.locator("#input-server").press("Escape")
                    await tab.locator("#btn-play").click()
                    await tab.wait_for_function("GameState.player && !GameState.player.dead")
                    assert await tab.evaluate("network.spawnRequests===1 && network.challengeReplies===1")
                    assert "host bridge" in await tab.locator("#audi-route").text_content()
                    return await asyncio.wait_for(games.get(), 3)

                await join(page)
                second = await ctx.new_page()
                second.on("pageerror", lambda err: failures.append(str(err)))
                await second.goto(home)
                other = await join(second)
                assert len(game.connections) == 2
                await page.evaluate("network.leave('Left game')")
                assert await page.evaluate("AudiArena.usage()") == 0
                await other.send(b"\0\x0cs\0\1\1")
                await other.send(b"\0\x0cv\0")
                await other.close()
                await second.wait_for_function("!network.ws")
                assert await second.evaluate("AudiArena.usage()") == 1
                # Concurrent writes from two tabs share the UTC-day counter.
                await asyncio.gather(
                    page.evaluate("Promise.all(Array.from({length:49},()=>AudiArena.usage(true)))"),
                    second.evaluate("Promise.all(Array.from({length:49},()=>AudiArena.usage(true)))"))
                assert await second.evaluate("AudiArena.usage()") == 99
                last = await join(page)
                await last.send(b"\0\x0cv\0")
                await page.locator("#audi-limit-link").wait_for(state="visible")
                await page.reload()
                await page.locator("#input-server").fill(ARENA)
                await page.locator("#btn-play").click()
                await page.locator("#audi-limit-link").wait_for(state="visible")
                assert await page.evaluate("!network.ws && !network.audiSession")
                assert await page.evaluate("AudiArena.usage()") == 100
                await page.evaluate("""async()=>{
                    const db=await new Promise(resolve=>{const r=indexedDB.open('bezel-audi-rounds',1);r.onsuccess=()=>resolve(r.result)});
                    await new Promise(resolve=>{const tx=db.transaction('usage','readwrite');tx.objectStore('usage').put({day:'2000-01-01',total:100},'daily');tx.oncomplete=resolve});db.close();
                }""")
                assert await page.evaluate("AudiArena.usage()") == 0
                await ctx.close()
                await browser.close()
        # The gateway also works when the first route is reachable. Refused
        # admission must be final even if another route is available.
        async def echo(ws):
            async for data in ws:
                await ws.send(data)

        async with serve(echo, "127.0.0.1", 0) as ok, serve(
            echo, "127.0.0.1", 0, process_request=lambda c,r:c.respond(403,"Declined")
        ) as denied:
            async def route_case(first, expected):
                entries = [("radmin", endpoint(first, "/slither"), None)]
                if first is denied:
                    entries.append(("host", endpoint(ok, "/slither"), None))
                async with serve(partial(handle, routes=entries), "127.0.0.1", 0) as bridge:
                    async with connect(endpoint(bridge,PATH), proxy=None) as client:
                        for event in ["hello","trying",expected]:
                            notice=json.loads(await client.recv())
                            assert notice["event"] == event, notice
                        if expected == "ready":
                            assert notice["route"] == "radmin"
                            await client.send(b"game packet")
                            assert await client.recv() == b"game packet"
                        elif first is denied:
                            assert "403" in notice["message"]
                        else:
                            assert "did not" in notice["message"]
            await asyncio.gather(route_case(ok,"ready"), route_case(denied,"error"), route_case(offline,"error"))
    assert not failures, failures
    print("Passed browser join, cancellation, primary route, fallback, offline and refusal messages, two players, death accounting, daily rollover and origin/path restrictions.")


if __name__ == "__main__":
    check_turning_trail()
    with ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietHTTP, directory=str(GAME))) as http:
        Thread(target=http.serve_forever, daemon=True).start()
        try:
            asyncio.run(check(f"http://127.0.0.1:{http.server_port}"))
        finally:
            http.shutdown()
