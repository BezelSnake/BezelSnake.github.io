# BezelSnake mass protector

The VM runs the player decision loop from Wyrm's `app/src/game/sbot.c` at `a37c6e64ebe6aab78ddc04eb1ee0252af6f56e4f`. Each socket gets a separate WebAssembly instance. The service accepts bounded snapshots of the player's arena and returns a heading, boost flag and phase. The browser continues to own its game connection. Ending the round or taking over closes the bot session.

Wyrm's player defaults include a danger radius multiplier of 12 and a circle threshold of 2,000. BezelSnake uses 1,000 for the threshold. The service receives at most 32 snakes, 2,048 body knots and 512 food items per snapshot. Large scenes are sampled. An 80 ms timer and a single outstanding request bound traffic per client. The service drops idle connections after ten seconds.

Build from this directory with Node 22 and Zig 0.13.0.

```sh
zig cc -target wasm32-wasi -mexec-model=reactor -O3 -ffp-contract=off -Wl,--strip-all -o guard.wasm guard.c
npm ci --omit=dev --ignore-scripts
node server.cjs
```

The systemd unit expects the runtime in `/opt/bezelsnake-guard`. The Nginx location belongs in the existing `api.bezelsnake.io` HTTPS server. Health is available on loopback at `http://127.0.0.1:4178/healthz`. With this directory built, run `python ../movement/arena_replay.py` for the browser-to-VM replay using a local service and synthetic game state.

License and attribution are in the parent directory's Wyrm license and copyright files.
