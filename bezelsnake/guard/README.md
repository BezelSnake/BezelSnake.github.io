# BezelSnake mass protector

The VM steers one player's snake per connection. Wyrm mode extends the player decision loop from `disis-om/wyrm-android` at `a37c6e64ebe6aab78ddc04eb1ee0252af6f56e4f` with a tighter coil and short-horizon portal defense. NTL mode runs the decision object from NTL MOD 9.79 with its default Smart Bot settings. The build reads a pinned local extension file and extracts its bot and required math functions. Each socket has independent state. The browser owns its game connection and closes the guard when the player takes over or the round ends.

Both bots default to a kiosk length of 2,000. Wyrm accepts a per-session threshold from 1,000 to 10,000. The service receives at most 32 snakes, 2,048 body knots and 512 food items per snapshot. Large scenes are sampled. An 80 ms timer and a single outstanding request bound traffic per client. NTL's timers advance on receipt of a snapshot, so decision timing depends on transport latency. The service drops idle connections after ten seconds.

Build from this directory with Node 22 and Zig 0.13.0.

```sh
zig cc -target wasm32-wasi -mexec-model=reactor -O3 -ffp-contract=off -Wl,--strip-all -o guard.wasm guard.c
python build_ntl.py /path/to/9.79/main-mt.js
npm ci --omit=dev --ignore-scripts
node replay.cjs
node server.cjs
```

The systemd unit expects the runtime in `/opt/bezelsnake-guard`. The Nginx location belongs in the existing `api.bezelsnake.io` HTTPS server. Health is available on loopback at `http://127.0.0.1:4178/healthz`. With this directory built, run `python ../movement/arena_replay.py` for the browser-to-VM replay using a local service and synthetic game state.

The parent directory contains Wyrm’s license and copyright files. The private build input for the NTL engine is NTL MOD by [NTL] Nothing To Lose.
