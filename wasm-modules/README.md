# Rust WebAssembly modules

This Cargo workspace is for experimenting with Rust modules for Humanoit. The
`geometry` crate exports `squared_distance_3d` and a scaled vertex-delta blend.
The smoke tests use synthetic coordinates and run independently of the editor
and its assets.

From the repository root, use Rust 1.85 or newer and Node.js 22.12 or newer.

```sh
rustup target add wasm32-unknown-unknown
npm run build:wasm
node --test wasm-modules/smoke.test.mjs
```

Ordinary startup and builds use JavaScript and require no Rust toolchain.
`HUMANOIT_WASM=1 npm run build` compiles the modules and ships them under `dist/wasm/`.
`HUMANOIT_WASM=1 npm run build:web` ships them under `output/web/wasm/`. Cargo writes its
intermediate artifacts to the Git-ignored `wasm-modules/target/` directory.
The build ships only the binaries registered in `build.mjs`.

To test the shipped binary after the opt-in dist build, run
`HUMANOIT_WASM_FILE=dist/wasm/humanoit_wasm_geometry.wasm node --test wasm-modules/smoke.test.mjs`.

## Browser morph benchmark

```sh
npm run build:wasm
node wasm-modules/benchmark-morph.mjs
```

The benchmark runs in headless Chrome. Set `CHROME_PATH` to use a specific
Chrome executable. It uses synthetic meshes at 13,575, 30,000, and 75,666
vertices and checks the compiled blend against the JavaScript surface preview.
It times the position blend on its own and with the editor's normal
recomputation. Both WASM cases copy the resulting vertices back to JavaScript.
The fixed-input case creates an instance from a precompiled module and copies
the inputs once per simulated drag. Browser startup and module download are
outside the measurements.

In three Chrome 159 runs, the full preview with fixed WASM inputs was 2–21%
faster at 30,000 vertices. At 75,666 vertices it ranged from 3% slower to 12%
faster. The two paths produced identical positions across the tested meshes.
The opt-in editor uses this path for muscle-definition previews starting at 30,000
vertices and falls back to JavaScript while the module loads or if it fails.

## Full editor benchmark

Use the [local setup](../docs/local-setup.md) to prepare a private preview
directory. Run both builds with the same character files and browser. Set
`CHROME_PATH` if Chrome is outside its usual location.

```sh
npm run build:web
node wasm-modules/benchmark-editor.mjs
HUMANOIT_WASM=1 npm run build:web
node wasm-modules/benchmark-editor.mjs
```

Each run opens a fresh browser context with the same Asian preset,
motion off and a 1440 × 900 viewport at 0.5 device scale. Times are milliseconds. `ready` measures
navigation to the editor ready flag with an empty browser cache. It excludes
compilation and browser launch. `first` and `repeats` measure the Muscle
definition slider from pointer down through six moves, release and two
animation frames. The first drag can include module loading. These wall times
include browser automation and rendering, so they are not frame times.
`modules` reports geometry download statuses and `instances` counts geometry
instances. Zero instances means the session did not exercise the WASM blend.

### Local comparison

Headless Chromium 156.0.8078.79 on Linux, two CPU cores, SwiftShader.
One cold session per build, WASM first. Each row uses the same preset and
slider path. All times below are seconds.

| Build | Cold ready | First drag | Reverse drag | Forward again |
| --- | ---: | ---: | ---: | ---: |
| JavaScript | 33.39 | 53.51 | 49.18 | 39.34 |
| Opt-in WASM | 35.84 | 56.42 | 61.91 | 52.92 |

The default build made no geometry request. The opt-in build fetched it
once (HTTP 200) and created three geometry instances. Median drag time was
49.18 s for JavaScript and 56.42 s for WASM. This run showed no editor
speedup. Software rendering, run order and the small sample limit the
comparison. The module loads on demand after startup, so the difference
in ready times cannot be attributed to module loading.

For context, the synthetic blend plus normals benchmark in the same Chromium
version measured 2.52 vs 2.26 ms per frame at 30,000 vertices and 13.90 vs
11.96 ms at 75,666 (JavaScript vs fixed-input WASM). These kernel measurements
ran alongside other build work and exclude the editor and rendering.
