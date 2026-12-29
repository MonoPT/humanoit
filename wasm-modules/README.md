# Rust WebAssembly modules

This Cargo workspace is for experimenting with Rust modules for Humanoit. The
`geometry` crate exports `squared_distance_3d` as a small example of passing
numbers between JavaScript and WebAssembly. The smoke test uses synthetic
coordinates and runs independently of the editor and its assets.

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
