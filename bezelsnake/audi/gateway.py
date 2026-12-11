"""WebSocket bridge for Audi's arena. Run on its host or a Radmin network member."""
import argparse
import asyncio
from functools import partial
from http import HTTPStatus
from ipaddress import IPv4Address
import json
import re
import ssl

from websockets.asyncio.client import connect
from websockets.asyncio.server import serve
from websockets.exceptions import ConnectionClosed, InvalidHandshake, InvalidStatus


ARENA = "26.223.173.248:8080"
PATH = "/bezel-audi"
ORIGINS = ["https://bezelsnake.io", "https://www.bezelsnake.io"]


class FixedArenaConnection(connect):
    def process_redirect(self, exc):
        return exc  # The one configured game endpoint is the entire forwarding scope.


def check_path(connection, request):
    if request.path != PATH:
        return connection.respond(HTTPStatus.NOT_FOUND, "Unknown game route\n")


async def notice(browser, event, **details):
    await browser.send(json.dumps({"type": "wyrm-relay", "event": event, **details}))


async def copy_frames(source, destination):
    async for frame in source:
        if isinstance(frame, bytes):
            await destination.send(frame)
        else:
            await source.close(1003, "Expected a binary game packet")
            break


async def bridge(browser, routes, timestamped):
    await notice(browser, "hello", version=2, packetFormat="timestamped" if timestamped else "auto")
    await notice(browser, "preparing", route=routes[0][0])
    # Show the join card before opening a game slot. Cancelling during the
    # five-second introduction never creates an upstream connection.
    try:
        await asyncio.wait_for(browser.wait_closed(), timeout=5)
        return
    except asyncio.TimeoutError:
        pass
    for name, url, bind_ip in routes:
        await notice(browser, "trying", route=name)
        try:
            arena = await FixedArenaConnection(
                url, local_addr=(bind_ip, 0) if bind_ip else None,
                proxy=None, compression=None, open_timeout=5, close_timeout=2,
                max_size=131072,
            )
        except InvalidStatus as exc:
            if exc.response.status_code not in (502, 503, 504):
                await notice(browser, "error", message=f"Audi’s game server declined the WebSocket handshake (HTTP {exc.response.status_code}). Ask the host to check the game path and admission settings.")
                return
        except ssl.SSLCertVerificationError:
            await notice(browser, "error", message="The game server’s TLS certificate could not be verified. The host can check its certificate and the game transport.")
            return
        except (OSError, asyncio.TimeoutError, InvalidHandshake):
            pass
        else:
            async with arena:
                await notice(browser, "ready", route=name, url=url)
                tasks = [asyncio.create_task(copy_frames(browser, arena)),
                         asyncio.create_task(copy_frames(arena, browser))]
                try:
                    await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
                    if arena.close_code not in (None, 1000, 1001) and browser.close_code is None:
                        message = ("Audi’s game server declined this session." if arena.close_code == 1008
                                   else f"The gateway lost its game connection (WebSocket {arena.close_code}). Check whether Audi’s server or its network went offline.")
                        await notice(browser, "error", message=message)
                finally:
                    for task in tasks:
                        task.cancel()
                    await asyncio.gather(*tasks, return_exceptions=True)
            return
    await notice(browser, "error", message="The gateway answered, but Audi’s arena did not. Check the game listener on port 8080, its WS or WSS setting and its game path. For the Radmin route, check membership in slither0000.")


async def handle(browser, routes, timestamped=False):
    try:
        await bridge(browser, routes, timestamped)
    except ConnectionClosed:
        pass


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--radmin-ip", type=IPv4Address, help="This gateway's own active 26.x Radmin adapter address")
    parser.add_argument("--on-game-host", action="store_true", help="Enable the local game route on Audi's server PC")
    parser.add_argument("--game-path", choices=["/slither", "/"], default="/slither")
    parser.add_argument("--game-tls", action="store_true", help="Use verified TLS for an arena which itself serves WSS")
    parser.add_argument("--timestamped-frames", action="store_true", help="Every game packet starts with a two-byte timestamp, including the initial challenge")
    parser.add_argument("--port", type=int, default=8788, help="Loopback port behind the HTTPS reverse proxy")
    parser.add_argument("--preview-origin", help="Allow one local BezelSnake preview, e.g. http://127.0.0.1:9000")
    args = parser.parse_args()
    origins = list(ORIGINS)
    if args.preview_origin:
        match = re.fullmatch(r"http://(?:localhost|127\.0\.0\.1):([1-9][0-9]{0,4})", args.preview_origin)
        if not match or int(match[1]) > 65535:
            parser.error("--preview-origin requires a loopback HTTP origin with an explicit port")
        origins.append(args.preview_origin)
    routes = []
    scheme = "wss" if args.game_tls else "ws"
    if args.radmin_ip:
        if args.radmin_ip.packed[0] != 26:
            parser.error("--radmin-ip must be the address of this gateway's Radmin adapter")
        routes.append(("radmin", f"{scheme}://{ARENA}{args.game_path}", str(args.radmin_ip)))
    if args.on_game_host:
        routes.append(("host", f"{scheme}://127.0.0.1:8080{args.game_path}", None))
    if not routes:
        parser.error("Choose --radmin-ip, --on-game-host or both")

    async def run():
        async with serve(partial(handle, routes=routes, timestamped=args.timestamped_frames), "127.0.0.1", args.port,
                         origins=origins, process_request=check_path,
                         compression=None, max_size=131072, max_queue=16):
            print(f"Audi game gateway listening on 127.0.0.1:{args.port}{PATH}", flush=True)
            await asyncio.Future()

    try:
        asyncio.run(run())
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
