# Offline Bezel Grove

Small reads the server project's `arena.json` directly. It uses the same 20 forager seats, size tiers, admission order, coil spacing, placement checks and fallbacks as the server. No Small-specific roster patch is applied. The local worker runs the simulation, server command queue, forager seats and packet encoder. Other players and the live room's current state never cross over.

Opening Private server starts a local match. The worker advances the original 7 ms ticks, with no player, so the snakes forage, grow, collide and respawn. Small targets 210 seconds of world time, Medium 120 and Large 90. Battledome waits for its special roster only. After admission the player can choose **Join early**. The worker stops the extra simulation after 15 seconds of waiting after Play even on a slower device. Active play always runs at normal speed.

Leaving or dying disconnects just the human seat. The worker parks without a ticking timer and resumes the same world on the next login in the same tab at that size. It catches up at most five seconds of world time with a 300 ms budget. Launching a different Grove size or leaving the page drops that world. Closing the dialog without playing discards a new preview.

The host substitutes a single-threaded worker for the native socket and thread scheduler. Each transport leg targets 3.75 ms, with input processed on the next tick. The HUD measures actual ping and pong delivery, including browser scheduling delays. Background tabs pause the worker. The client consumes bare frames through its usual Grove parser, NTL input, movement, arena boundary, minimap and renderer. Infinite Food Gen uses its separate local food field and the NTL input gates.

| Map | Radius (rounded) | Bot slots | Ambient food | Prey |
|---|---:|---:|---:|---:|
| Small | 3,400 | 20 | 4,200 | 16 |
| Medium | 4,164 | 30 | 6,300 | 24 |
| Large | 4,808 | 40 | 8,400 | 32 |
| Battledome | 2,400 | 10 | 2,100 | 8 |

Battledome reserves slot 0 for a 6,200-point spawn. Other slots roll 1,000 through 4,000 in integer thousands with weights 1, 3, 3, 1. Placement retries keep the same starting mass. Boost and food can change the score immediately.

## Rebuild and validate

Run in the Grove server workspace, beside `grove-sim`, `bezel-grove` and `bezel`, from a scratch directory named `grove-web`. The build reads the same patched SlitherSim checkout as the server. It checks the pinned revision and exact source diff against `../bezel-grove/grove-bots.patch`. Keep that checkout and `../bezel-grove/arena.json` from the server project. Rust 1.99.0 with the wasm32-wasip1 target, Python 3 and Node 22 were used.

```powershell
$source = "../bezel/bezelsnake/grove"
$env:RUSTFLAGS = "-Awarnings -C link-arg=-zstack-size=2097152"
$env:CARGO_TARGET_DIR = "$PWD/build"
foreach ($variant in @("--reference","--validate-dome","")) {
    python "$source/prepare.py" $variant
    if ($LASTEXITCODE) { throw "Grove source mismatch" }
    cargo build --release --target wasm32-wasip1 --manifest-path engine/Cargo.toml
    if ($LASTEXITCODE) { throw "Build failed" }
    $output = switch ($variant) {
        "--reference" { "reference.wasm" }
        "--validate-dome" { "dome-test.wasm" }
        default { "$source/grove.wasm" }
    }
    Copy-Item build/wasm32-wasip1/release/slither_sim.wasm $output
}
node "$source/compare.cjs"
python -B "$source/check_offline.py"
```

The comparison replays matched entropy, inputs and tick numbers against a Small-only build without map overrides. It covers the opening roster, an established room at tick 30,000, disconnect and rejoin. The dome test exercises 100,000 score conversions and checks actual spawns. The browser test uses Playwright and Chrome to cache the game, close the first tab, disable network access, reopen, play and exit. Serve the game through HTTPS or localhost. The worker cannot launch from a file URL.

When changing the engine or worker, update the asset revision in `local.js`, `room.js`, `../index.html` and `../updates.js` together. Use that same revision for the service worker registration URL, its cache name and the private dialog's readiness check. Wait for the new HTML to propagate before requesting the new script URLs so a CDN cannot cache stale code under a new revision. Only cache public game files.
