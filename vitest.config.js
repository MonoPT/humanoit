import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'

// Standalone config so unit tests do not execute vite.config.js's async
// dev-server plugin imports, port parsing, or HUMANOIT_HOME lookups.
export default defineConfig({
  resolve: {
    alias: {
      '@/editor': fileURLToPath(new URL('./src/app/nixie/vfx-editor/editor', import.meta.url)),
      '@/lib': fileURLToPath(new URL('./src/app/nixie/vfx-editor/lib', import.meta.url)),
      'node:test': fileURLToPath(new URL('./tests/vitest/node-test-shim.mjs', import.meta.url))
    }
  },
  esbuild: {
    jsx: 'automatic'
  },
  test: {
    include: [
      'tests/vitest/**/*.spec.{js,mjs,ts,tsx}',
      'tests/**/*.test.mjs'
    ]
  }
})
