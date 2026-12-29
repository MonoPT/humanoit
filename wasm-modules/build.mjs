import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

const workspace = new URL('./', import.meta.url)
const target = 'wasm32-unknown-unknown'
const release = new URL(`target/${target}/release/`, workspace)

export const wasmArtifacts = new Map([
  ['wasm/humanoit_wasm_geometry.wasm', new URL('humanoit_wasm_geometry.wasm', release)],
])

export function compileWasm() {
  try {
    execFileSync('cargo', [
      'build', '--locked', '--workspace', '--release', '--target', target, '--target-dir', 'target',
    ], { cwd: workspace, stdio: 'inherit' })
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new Error('Cargo is required to build the Rust WebAssembly modules. See wasm-modules/README.md.', { cause: error })
    }
    throw error
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) compileWasm()
