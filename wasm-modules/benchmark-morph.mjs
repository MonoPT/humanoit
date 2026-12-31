import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { wasmArtifacts } from './build.mjs'

const origin = 'http://localhost:38183'
const wasmUrl = '/wasm/humanoit_wasm_geometry.wasm'
const { outputFiles: [previewBundle] } = await build({
  stdin: {
    contents: `
      export { definitionPreview } from './src/epic/definition.js'
      export { surfacePreview } from './src/epic/surface-preview.js'
      export { preloadSurfaceWasm } from './src/epic/surface-wasm.js'
    `,
    resolveDir: fileURLToPath(new URL('../', import.meta.url)),
  },
  bundle: true,
  format: 'esm',
  write: false,
  define: { 'import.meta.env': JSON.stringify({ BASE_URL: '/', DEV: false, HUMANOIT_WASM: true }) },
})
const routes = new Map([
  ['/', { body: '<!doctype html><title>Humanoit morph benchmark</title>', contentType: 'text/html' }],
  [wasmUrl, { path: fileURLToPath(wasmArtifacts.get(wasmUrl.slice(1))), contentType: 'application/wasm' }],
  ['/definition-preview.js', { body: previewBundle.text, contentType: 'text/javascript' }],
  ...['src/epic/surface-preview.js', 'src/epic/surface-wasm.js', 'src/math/mesh.js', 'wasm-modules/morph.mjs'].map(file => [
    `/${file}`,
    { path: fileURLToPath(new URL(`../${file}`, import.meta.url)), contentType: 'text/javascript' },
  ]),
])
const browser = await chromium.launch(process.env.CHROME_PATH
  ? { executablePath: process.env.CHROME_PATH }
  : { channel: 'chrome' })

async function openPage(serveWasm) {
  const page = await browser.newPage()
  await page.route('**/*', route => {
    const url = new URL(route.request().url()), resource = routes.get(url.pathname)
    if (url.origin !== origin || !resource) return route.abort()
    if (!serveWasm && url.pathname === wasmUrl) return route.fulfill({ status: 404 })
    return route.fulfill(resource)
  })
  await page.goto(origin)
  return page
}

try {
  const page = await openPage(true)
  const results = await page.evaluate(async wasmUrl => {
    const { applySurfaceDelta } = await import('/src/epic/surface-preview.js')
    const { normals } = await import('/src/math/mesh.js')
    const { createMorphBlend } = await import('/wasm-modules/morph.mjs')
    const module = await WebAssembly.compileStreaming(fetch(wasmUrl))
    const median = samples => [...samples].sort((a, b) => a - b)[samples.length >> 1]

    function fixture(vertices) {
      const base = new Float32Array(3 * vertices), delta = new Float32Array(base.length)
      const faces = [], columns = 128
      for (let i = 0; i < vertices; i++) {
        const x = (i % columns) / columns, y = Math.floor(i / columns) / Math.ceil(vertices / columns)
        base.set([x, y, 0.12 * Math.sin(x * 8 + y * 3)], i * 3)
        delta.set([0.001 * Math.cos(y * 10), 0.002 * x, 0.003 * Math.sin(i * 0.03)], i * 3)
        if (i % columns && i >= columns) faces.push(i - columns - 1, i - columns, i, i - columns - 1, i, i - 1)
      }
      return { base, delta, triangles: Uint32Array.from(faces) }
    }

    const results = []
    for (const vertices of [13_575, 30_000, 75_666]) {
      const { base, delta, triangles } = fixture(vertices)
      const expected = new Float32Array(base.length), positions = new Float32Array(base.length)
      const normalBuffer = new Float32Array(base.length)
      const blend = createMorphBlend(await WebAssembly.instantiate(module), base.length)
      blend.setInputs(base, delta)
      let maxError = 0
      for (const scale of [0, 0.13, -2.35, 40.1, -75, 0]) {
        applySurfaceDelta(base, delta, expected, scale)
        blend.apply(positions, scale)
        for (let i = 0; i < positions.length; i++) {
          maxError = Math.max(maxError, Math.abs(positions[i] - expected[i]))
        }
      }
      if (!(maxError <= 1e-7)) throw new Error(`Morph mismatch at ${vertices} vertices: ${maxError}`)

      const paths = ['JavaScript', 'WASM, both inputs copied each frame', 'WASM, fixed inputs copied once']
      for (const withNormals of [false, true]) {
        const frames = withNormals ? 40 : 120
        function measure(path) {
          const start = performance.now()
          const currentBlend = path === 2 ? createMorphBlend(new WebAssembly.Instance(module), base.length) : blend
          if (path === 2) currentBlend.setInputs(base, delta)
          for (let frame = 0; frame < frames; frame++) {
            const scale = 0.13 * (frame - 20)
            if (path === 0) applySurfaceDelta(base, delta, positions, scale)
            else {
              if (path === 1) currentBlend.setInputs(base, delta)
              currentBlend.apply(positions, scale)
            }
            if (withNormals) normals(positions, triangles, normalBuffer)
          }
          return (performance.now() - start) / frames
        }

        for (let warmup = 0; warmup < 3; warmup++) {
          for (let path = 0; path < paths.length; path++) measure(path)
        }
        const samples = paths.map(() => [])
        for (let round = 0; round < 9; round++) {
          for (let i = 0; i < paths.length; i++) {
            const path = (i + round) % paths.length
            samples[path].push(measure(path))
          }
        }
        results.push({
          vertices,
          work: withNormals ? 'blend + normals' : 'blend',
          maxError,
          ...Object.fromEntries(paths.map((path, i) => [path, +median(samples[i]).toFixed(4)])),
        })
      }
    }
    return results
  }, wasmUrl)
  console.log(`Chrome ${browser.version()} · median milliseconds per frame over 9 samples`)
  console.table(results)

  for (const serveWasm of [true, false]) {
    const previewPage = await openPage(serveWasm)
    await previewPage.evaluate(async expectWasm => {
      const { definitionPreview, surfacePreview, preloadSurfaceWasm } = await import('/definition-preview.js')
      const vertices = 30_000, start = 25
      const body = { triangles: new Uint32Array([0, 1, 2]), definitionField: new Float32Array(vertices) }
      const displayed = new Float32Array(vertices * 3), restNormals = new Float32Array(displayed.length)
      displayed.set([0, 0, 0, 1, 0, 0, 0, 1, 0])
      restNormals[2] = 1
      body.definitionField[0] = 0.125
      const delta = new Float32Array(displayed.length)
      delta[2] = body.definitionField[0] * 0.01
      const expected = surfacePreview(body, displayed, delta)
      let wasmFrames = 0
      const Instance = WebAssembly.Instance
      WebAssembly.Instance = function (module) {
        const { exports } = new Instance(module)
        return { exports: { ...exports, morph_apply(scale) { wasmFrames++; exports.morph_apply(scale) } } }
      }

      const originalFetch = window.fetch
      let requests = 0
      window.fetch = (...args) => { requests++; return originalFetch(...args) }
      const fixed = { fixedDelta: true }
      surfacePreview(body, displayed.subarray(3), delta.subarray(3), fixed)
      surfacePreview(body, displayed, delta.subarray(3), fixed)
      surfacePreview(body, displayed, new Float64Array(delta.length), fixed)
      if (requests) throw new Error('Ineligible preview requested WASM')
      surfacePreview(body, displayed, delta, fixed)
      if (requests !== 1) throw new Error('Expected one request at 30,000 vertices')
      window.fetch = originalFetch
      await preloadSurfaceWasm()
      const preview = definitionPreview(body, { rest: { normals: restNormals } }, displayed, start)
      for (const amount of [25, 25.13, 22.65, 65.1, 25]) {
        const js = expected(amount - start), actual = preview(amount)
        for (const field of ['positions', 'normals']) {
          if (actual[field].some((value, i) => value !== js[field][i])) throw new Error(`Preview mismatch in ${field}`)
        }
      }
      if (wasmFrames !== (expectWasm ? 5 : 0)) throw new Error(`Unexpected number of WASM frames: ${wasmFrames}`)
      delta[2] = 0.25
      if (expected(2).positions[2] !== 0.5) throw new Error('The preview ignored a mutable delta')
    }, serveWasm)
    await previewPage.close()
  }
  console.log('Muscle-definition preview matched JavaScript with WASM enabled and with the WASM file missing.')
} finally {
  await browser.close()
}
