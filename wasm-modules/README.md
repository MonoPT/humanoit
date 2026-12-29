# Rust WebAssembly modules

This Cargo workspace is for experimenting with Rust modules for Humanoit. The
`geometry` crate exports `squared_distance_3d` as a small example of passing
numbers between JavaScript and WebAssembly. The smoke test uses synthetic
coordinates and runs independently of the editor and its assets.

From this directory, use Rust 1.85 or newer and Node.js 22.12 or newer.

```sh
rustup target add wasm32-unknown-unknown
cargo build --locked --release --target wasm32-unknown-unknown
node --test smoke.test.mjs
```

Cargo writes the module to
`target/wasm32-unknown-unknown/release/humanoit_wasm_geometry.wasm`. The test
loads that binary with the standard JavaScript `WebAssembly` API.
