# Offline Bezel Grove

The Private server dialog runs a fresh Grove on the player's device. Small uses the server project's `arena.json` and a private spawn profile for bots. The web worker runs the simulation, server command queue, forager seats and packet encoder. It advances the original 7 ms ticks through the staggered initial bot admissions, then accepts one binary login. This is a new match. Other players and the live room's current state never cross over.

The host substitutes a single-threaded worker for the native socket and thread scheduler. Each transport leg targets 3.75 ms, with input processed on the next tick. The HUD measures actual ping and pong delivery, including browser scheduling delays. Background tabs pause the worker. The client consumes bare frames through its usual Grove parser, NTL input, movement, arena boundary, minimap and renderer. Infinite Food Gen uses its separate local food field and the NTL input gates.

| Map | Radius (rounded) | Bot slots | Ambient food | Prey |
|---|---:|---:|---:|---:|
| Small | 3,400 | 20 | 4,200 | 16 |
| Medium | 4,164 | 30 | 6,300 | 24 |
| Large | 4,808 | 40 | 8,400 | 32 |
| Battledome | 2,400 | 10 | 2,100 | 8 |

In Small, Medium and Large, the first two large groups get space early. The two smallest size ranges keep their original rolls. Larger bots aim for 800 more points on Small and 1,000 more on Medium and Large, rounded to whole segments. Initial coils leave 35 or 30 extra units between turns. Grove tests 48, 72 or 96 candidate locations per size respectively, up from 32. If none are safe, the original smaller-size fallback still applies. These are starting values, not minimum scores.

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

The comparison replays matched entropy, inputs and tick numbers against a Small-only build with the same private spawn profile and no other map overrides. Its packets can differ from the public server because the private bot sizes are intentional. The dome test exercises 100,000 score conversions and checks actual spawns. The browser test uses Playwright and Chrome to cache the game, close the first tab, disable network access, reopen, play and exit. Serve the game through HTTPS or localhost. The worker cannot launch from a file URL.

When changing the engine or worker, update the asset revision in `local.js`, `room.js`, `../index.html` and `../updates.js` together. Keep the service worker cache version in sync with the private dialog's readiness check. Only cache public game files.
