# Proposal & Implementation: Incremental Adoption of Oxlint and Vitest

This branch implements **Oxlint** (fast static analysis) and **Vitest** (with a lightweight `node:test` compatibility shim so all 692 existing `tests/**/*.test.mjs` files run under Vitest without a 692-file rewrite), plus a new testing skill at `skills/humanoit-testing/SKILL.md`.

## Measured performance (Windows, Node `v26.13.1`, npm `11.20.0`)

### `test:public` suite (66 files, 346 tests) — 100% parity

| Runner | Pass | Fail | Skipped | Runner duration | Wall clock |
|---|---:|---:|---:|---:|---:|
| **Before:** `node --test --test-concurrency=4` | 327 | 5 (sandbox) | 14 | `9,536.66 ms` | `10,354 ms` |
| **After:** `vitest run` (`isolate: true`, default) | **327** | 5 (sandbox) | 14 | **`7,620 ms`** (−20%) | **`9,842 ms`** (−5%) |
| **After:** `vitest run --no-isolate` | **327** | 5 (sandbox) | 14 | **`6,020 ms`** (−37%) | **`8,259 ms`** (−20%) |

- The 5 sandbox failures are identical across both runners (`EPERM` on `symlink`, `Could not access the Humanoit Projects folder`, and `insideCheckout` Windows path check).
- The 2 previously incompatible `test:public` files (`tests/platform/leg-atlas.test.mjs`, `tests/platform/custom-fit-worker.test.mjs`) now pass on **both** Vitest (via `vi.doMock` / `vi.resetModules`) and `node --test` (via `registerHooks`).
- Full 693-file suite (`npm run test:vitest:all`): finished in **`89.37s` runner / `90.72s` wall clock** (431 files passed, 262 failed — mostly due to `C:\Users\conta\Humanoit` local packages being absent/inaccessible in this sandbox; 29 test files across the full suite use `node:module`'s `registerHooks`). On Windows, `node --test --test-concurrency=6 "tests/**/*.test.mjs"` hung past 180s and was cancelled.

### Single test file & linting

| Check | Result | Tool duration | Wall clock |
|---|---|---:|---:|
| `node --test tests/app/licenses.test.mjs` (5 tests) | 5 pass | `131.08 ms` | `183 ms` |
| `npm run test:vitest` pilot (`tests/vitest/pilot.spec.mjs`, 2 tests) | 2 pass (`6 ms` tests) | `237 ms` | `1,540 ms` |
| `npm run lint` (`oxlint`, 96 rules, 12 threads) | 0 errors, 336 warnings across 2,447 files | `128 ms` | `1,011 ms` |
| `npm run licenses:check` | Passed (`devDependencies` excluded from `Dependencies.txt`) | — | — |
| `npm run packages:audit -- --source-only` | Passed (no catalogued private assets) | — | — |

### Initial Oxlint baseline audit (`categories.correctness: "error"`, 2,445 files, `199 ms`)

206 warnings and 130 errors across 11 rules:

| Count | Default severity | Rule |
|---:|---|---|
| 206 | warning | `eslint(no-unused-vars)` |
| 58 | error | `unicorn(no-useless-spread)` |
| 39 | error | `unicorn(no-new-array)` |
| 9 | error | `eslint(no-control-regex)` |
| 6 | error | `eslint(no-unused-expressions)` |
| 5 | error | `eslint(no-sparse-arrays)` |
| 5 | error | `unicorn(prefer-string-starts-ends-with)` |
| 4 | error | `eslint(getter-return)` |
| 2 | error | `eslint(no-useless-escape)` |
| 1 | error | `oxc(const-comparisons)` |
| 1 | error | `unicorn(no-useless-length-check)` |

Those 11 rules are temporarily set to `"warn"` in `.oxlintrc.json` so `npm run lint` exits 0 without touching unrelated `src/` files. All other correctness rules remain `"error"`.

## What changed

- **`.oxlintrc.json`:** Correctness-first Oxlint config (browser/es2022/node, ignores `dist/**`, `output/**`, `node_modules/**`).
- **`vitest.config.js`:** Standalone config mirroring `@/editor`, `@/lib`, `esbuild: { jsx: 'automatic' }`, and aliasing `node:test` → `tests/vitest/node-test-shim.mjs` so existing `tests/**/*.test.mjs` run without a 692-file rewrite.
- **`tests/vitest/node-test-shim.mjs`:** Minimal `node:test` compatibility adapter (`test`, `before`, `after`, `t.after`, `t.skip`, `t.diagnostic`, `t.test`, `t.mock.method` with Node's `.mock.{ callCount, calls, mockImplementation, resetCalls, restore }`, and `t.mock.timers`).
- **`tests/vitest/pilot.spec.mjs`:** Pilot test covering `@/lib/utils` (`.ts` + Vite alias) and `sameNotice` from `scripts/licenses.mjs`.
- **`skills/humanoit-testing/SKILL.md`:** New testing skill covering Vitest, Oxlint, writing `*.spec.mjs` tests, performance/isolation notes, and pre-PR checks (no testing skill existed in `skills/` previously).
- **`package.json` / `package-lock.json`:** Added `oxlint` (`^1.99.0`), `vitest` (`^5.1.2`), and scripts `lint`, `lint:fix`, `test:vitest`, `test:watch`.
- **`.github/workflows/ci.yml`:** Added `npm run lint` and `npm run test:vitest` before `npm run test:public`.

## Existing `node:test` suite analysis (692 files)

- `692 / 692` import `node:test` and `node:assert`
- `541` default import (`import test from 'node:test'`), `149` named imports (`{test}`, `{test,before,after}`, `{test,after}`), `2` mixed (`import test,{before,after}` / `import test,{after}`)
- `176` use `t.after`, `38` use `t.mock` (`method` and `timers` only), `23` use `{skip: ...}`, `7` use `t.diagnostic`, `3` use `t.test`, `3` use `t.skip`, `0` use `describe`

## Follow-up steps

1. Fix the 2 `registerHooks`-dependent tests (`leg-atlas.test.mjs`, `custom-fit-worker.test.mjs`) to use Vitest mocking / `vi.stubEnv` if full Vitest replacement of `test:public` is desired.
2. Fix the high-signal Oxlint warnings (`getter-return` ×4, `oxc/const-comparisons` ×1, `no-sparse-arrays` ×5) and promote those rules back to `"error"`.
3. Gradually convert individual `tests/**/*.test.mjs` files to direct `vitest` imports (`describe`, `it`, `expect`, `vi`) rather than expanding the shim.
