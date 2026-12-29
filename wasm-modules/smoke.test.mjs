import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { applySurfaceDelta } from '../src/epic/surface-preview.js'
import { createMorphBlend } from './morph.mjs'

const wasmPath = process.env.HUMANOIT_WASM_FILE || new URL(
  './target/wasm32-unknown-unknown/release/humanoit_wasm_geometry.wasm',
  import.meta.url,
)

test('Rust WebAssembly exports squared distance for 3D points', async () => {
  const { instance } = await WebAssembly.instantiate(await readFile(wasmPath))
  const { squared_distance_3d: squaredDistance } = instance.exports

  assert.equal(squaredDistance(1, -2, 0.5, 4, 2, -0.5), 26)
  assert.equal(squaredDistance(4, 2, -0.5, 1, -2, 0.5), 26)
  assert.equal(squaredDistance(1, -2, 0.5, 1, -2, 0.5), 0)
})

test('the WASM morph matches the JavaScript surface blend across a drag', async () => {
  const { instance } = await WebAssembly.instantiate(await readFile(wasmPath))
  const base = new Float32Array([0.25, -0.5, 1, -0.125, 0, 0.01, 0.375, 0.25, -0.25])
  const delta = new Float32Array([0.005, -0.003, 0, 0.01, 0, -0.044, 0.0001, -0.2, 0])
  const expected = new Float32Array(base.length), actual = new Float32Array(base.length)
  const blend = createMorphBlend(instance, base.length)
  blend.setInputs(base, delta)
  for (const scale of [0, 1, -16.075, 80.125, 0]) {
    applySurfaceDelta(base, delta, expected, scale)
    blend.apply(actual, scale)
    assert.deepEqual(actual, expected)
  }
  delta[0] = 0.25
  blend.setInputs(base, delta)
  applySurfaceDelta(base, delta, expected, 0.75)
  blend.apply(actual, 0.75)
  assert.deepEqual(actual, expected)
})
