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

`npm run build` compiles the modules and ships them under `dist/wasm/`.
`npm run build:web` ships them under `output/web/wasm/`. Cargo writes its
intermediate artifacts to the Git-ignored `wasm-modules/target/` directory.
The build ships only the binaries registered in `build.mjs`.

To test the shipped binary after `npm run build`, run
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
The editor uses this path for muscle-definition previews starting at 30,000
vertices and falls back to JavaScript while the module loads or if it fails.
