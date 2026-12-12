# Audi’s arena web gateway

Players enter `26.223.173.248:8080` in BezelSnake’s Arena box. Their browser connects to a secure WebSocket gateway. Each player gets a separate connection to Audi’s multiplayer game. Only the gateway needs a route to the arena.

On the official BezelSnake menu, type Audi’s IP and press **Play**. This works on a first visit, including on a phone. The share link ending in `#audi` preselects the arena, and older invite links still select it. The hosted gateway starts automatically on the Linux VM and can serve players whenever Audi’s game is online.

The VM runs `hosted_gateway.py` as `/opt/bezelsnake-audi/serve.py`, alongside `gateway.py`. The public game socket forwards to Audi’s arena. Older cached menus can still check the session endpoint before joining.

## First test on Audi’s game PC

1. Start the game server. In the folder containing this guide, use Python 3.10 or later to run the gateway.

   ```powershell
   py -m pip install -r requirements.txt
   py gateway.py --on-game-host
   ```

2. The default game endpoint is `ws://127.0.0.1:8080/slither`. If the game host uses the root path, add `--game-path /`. If the game serves TLS with a trusted certificate valid for the game address, add `--game-tls`. For servers that prefix every packet with a two-byte timestamp, including the opening challenge, add `--timestamped-frames`. Confirm the port and path against the running server. The gateway listens on `127.0.0.1:8788`.

3. To test from a browser outside the host PC, publish the gateway through the host’s HTTPS reverse proxy. For a temporary test, an operator with Cloudflare’s `cloudflared` installed can run the following command in a second terminal. Keep both terminals open. [Cloudflare Quick Tunnels](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)

   ```powershell
   cloudflared tunnel --url http://127.0.0.1:8788
   ```

4. Use the assigned hostname to form `wss://ASSIGNED-HOSTNAME/bezel-audi`. In a build of BezelSnake with Audi support, open Settings, press **Developer mode** five times, open **Radmin VPN settings**, paste the gateway URL and select **Save gateway**. Return home, enter the arena address and press Play. The gateway accepts the BezelSnake site origins listed in `gateway.py`. To test from a local BezelSnake preview before release, add `--preview-origin http://127.0.0.1:PORT` to the gateway command, using the preview’s actual port.

5. For all visitors, use a stable public hostname and set the `bezel-audi-gateway` meta tag in the game page before publication. Players can then enter the arena address and play with the default settings. Temporary tunnel addresses expire.

## Running on a Radmin network member

The gateway operator joins `slither0000` through the official Radmin app using the network password supplied by Audi. Start the gateway with **its own adapter address**. For example, if Radmin assigned the gateway machine `26.1.2.3`, run the following command. [Radmin VPN connection guide](https://www.radmin-vpn.com/help/index.html)

```powershell
py gateway.py --radmin-ip 26.1.2.3
```

This binds the game connection to that adapter and dials only `26.223.173.248:8080`. On Audi’s game PC, both flags may be combined. The gateway tries Radmin first and can fall back to the local game when the first route cannot connect. An explicit game admission refusal ends the attempt. A running round stays on its selected route.

## Connection messages and daily usage

The developer panel shows the attempted route, last connection status and daily count. The gateway starts connecting as soon as a player presses Play. Each upstream handshake has five seconds to answer. A browser connection failure points to the public gateway or its certificate. A reachable gateway with an unavailable game points to the game listener or Radmin connection. The existing game client supports world protocols 11–19.

The web edition counts up to 100 confirmed local-player deaths per browser per UTC day on Audi’s arena. Leaving, failed joins and other players’ deaths are free. Clearing site data resets the browser count. Browsers that block database storage use a session count. This is a BezelSnake usage reminder. Wyrm’s own support for this arena is separate.
