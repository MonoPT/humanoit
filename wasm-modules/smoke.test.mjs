import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

test('Rust WebAssembly exports squared distance for 3D points', async () => {
  const wasmPath = process.env.HUMANOIT_WASM_FILE || new URL(
    './target/wasm32-unknown-unknown/release/humanoit_wasm_geometry.wasm',
    import.meta.url,
  )
  const { instance } = await WebAssembly.instantiate(await readFile(wasmPath))
  const { squared_distance_3d: squaredDistance } = instance.exports

  assert.equal(squaredDistance(1, -2, 0.5, 4, 2, -0.5), 26)
  assert.equal(squaredDistance(4, 2, -0.5, 1, -2, 0.5), 26)
  assert.equal(squaredDistance(1, -2, 0.5, 1, -2, 0.5), 0)
})
