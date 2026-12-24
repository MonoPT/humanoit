---
name: humanoit-testing
description: Write, run, debug, and benchmark tests and lint checks in Humanoit using Vitest and Oxlint. Use when adding unit or component tests, migrating existing `node:test` suites, or checking CI parity locally.
---

# Testing and linting in Humanoit

Humanoit runs tests with **Vitest** (`vitest.config.js`) and static checks with **Oxlint** (`.oxlintrc.json`). Existing `tests/**/*.test.mjs` files remain compatible via the lightweight `node:test` shim at `tests/vitest/node-test-shim.mjs` so suites do not need to be rewritten in bulk.

## Commands

| Purpose | Command |
|---|---|
| Run all Vitest + shimmed tests | `npm run test:vitest` |
| Run public suite via Vitest | `npx vitest run tests/platform tests/companion/package.test.mjs tests/app/licenses.test.mjs tests/hair-studio/lock-game.test.mjs tests/hair-studio/portrait-player.test.mjs tests/hair-studio/alembic-export.test.mjs tests/rig/optimize.test.mjs tests/rig/game.test.mjs` |
| Run a single file | `npx vitest run tests/vitest/pilot.spec.mjs` |
| Watch mode | `npm run test:watch` |
| Run public suite via `node --test` | `npm run test:public` |
| Lint check | `npm run lint` (or `npm run lint -- --quiet` for errors only) |
| Lint autofix | `npm run lint:fix` |
| License & asset checks | `npm run licenses:check` and `npm run packages:audit -- --source-only` |

## Writing new tests

Put new Vitest tests under `tests/vitest/` using the `*.spec.{js,mjs,ts,tsx}` suffix so they do not collide with `node --test`'s `tests/**/*.test.mjs` glob:

```js
import { describe, expect, it, vi } from 'vitest'
import { cn } from '@/lib/utils'

describe('example', () => {
  it('resolves Vite aliases and TypeScript modules', () => {
    const showHidden = false
    expect(cn('px-2 py-1', 'px-4', showHidden && 'hidden')).toBe('py-1 px-4')
  })
})
```

### Guidelines

- **Keep `vitest.config.js` standalone.** Do not import `vite.config.js` directly — it runs async dev-server plugin imports, `--port` parsing, and `HUMANOIT_HOME` lookups. Add only needed aliases (`@/editor`, `@/lib`) and transforms (`esbuild: { jsx: 'automatic' }`).
- **Use synthetic fixtures.** Never commit restricted models, private projects, or personal paths (see `AGENTS.md`).
- **Keep `node:test` shim minimal.** When migrating an existing file that uses `node:test`, prefer direct `vitest` imports (`describe`, `it`, `expect`, `vi`, `afterEach`) over expanding `tests/vitest/node-test-shim.mjs`.
- **Check Windows/sandbox quirks.** Tests that create symlinks, write to the user's Projects folder, or assume POSIX paths may fail inside restricted Windows sandboxes even when passing in Linux CI.

## Performance & isolation

- **Fast local iteration:** Use `npx vitest run <path>` or `npm run test:watch` while developing.
- **Worker isolation:** Default `isolate: true` prevents module state leaks across files. Test `npx vitest run --no-isolate` only when profiling — measure carefully before changing the default.
- **Benchmarking:** Record both the runner-reported duration and wall-clock time, along with Node version, OS, and test count when comparing `node --test` vs `vitest run`.

## Before opening a PR

1. Run `npm run lint -- --quiet` (must exit 0).
2. Run `npm run test:vitest` and the relevant `tests/` file(s).
3. Run `npm run licenses:check` if `package.json` or `package-lock.json` changed.
4. Run `npm run packages:audit -- --source-only`.
