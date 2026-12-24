# Proposal & Implementation: Incremental Adoption of Oxlint and Vitest

This branch implements a low-risk, incremental setup for **Oxlint** (fast static analysis) and **Vitest** (alongside the existing `node:test` runner) without reformatting the repository or rewriting existing tests.

## Measured baseline (before)

Measured on Windows, Node `v26.13.1`, npm `11.20.0`, branch `upstream/dev` (`25bc126`):

| Check | Result | Runner duration | Wall clock (npm/shell) |
|---|---|---:|---:|
| `npm run test:public` (66 files, 346 tests, `--test-concurrency=4`) | 327 pass, 5 fail (Windows sandbox/symlink/path), 14 skipped | `9,536.66 ms` | `10,354 ms` |
| `node --test tests/app/licenses.test.mjs` (1 file, 5 tests) | 5 pass, 0 fail | `131.08 ms` | `183 ms` |
| Linter | Not configured | — | — |

The 5 `test:public` failures in the local Windows sandbox were environment-specific (`EPERM` on `symlink`, `Could not access the Humanoit Projects folder`, and `insideCheckout` Windows path check).

## Measured results (after)

| Check | Result | Tool duration | Wall clock (npm/shell) |
|---|---|---:|---:|
| `npm run lint` (`oxlint`, 96 rules, 12 threads) | 0 errors, 336 warnings across 2,447 files (exit 0) | `128 ms` | `1,011 ms` |
| `npm run test:vitest` (`vitest run`, `tests/vitest/pilot.spec.mjs`) | 1 file passed, 2 tests passed (6 ms tests) | `237 ms` | `1,540 ms` |
| `npm run licenses:check` | Passed (`devDependencies` excluded from `Dependencies.txt`) | — | — |
| `npm run packages:audit -- --source-only` | Passed (2,864 candidate files, no private assets) | — | — |

### Initial Oxlint baseline audit breakdown (`categories.correctness: "error"`)

Running `oxlint` across 2,445 files before downgrading pre-existing findings finished in **199 ms** (96 rules, 12 threads) with **336 diagnostics** (206 warnings, 130 errors):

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

To keep `npm run lint` green without touching unrelated `src/` files in this PR, the 10 pre-existing error rules above are temporarily set to `"warn"` in `.oxlintrc.json`. All other correctness rules remain `"error"` — for example, Oxlint immediately caught `eslint(no-constant-binary-expression)` in the new pilot test while it was being written (`12 ms` on 1 file).

## What changed

- **`package.json` / `package-lock.json`:** Added `oxlint` (`^1.99.0`) and `vitest` (`^5.1.2`) as `devDependencies` (21 packages added, 0 vulnerabilities) and added scripts:
  - `lint`: `oxlint`
  - `lint:fix`: `oxlint --fix`
  - `test:vitest`: `vitest run`
  - `test:watch`: `vitest`
- **`.oxlintrc.json`:** Configured browser/es2022/node env, ignores `dist/**`, `output/**`, `node_modules/**`, enables `categories.correctness: "error"`, and sets the 11 baseline rules with pre-existing hits to `"warn"`.
- **`vitest.config.js`:** Standalone config mirroring `@/editor`, `@/lib`, and `esbuild: { jsx: 'automatic' }` without executing `vite.config.js`'s async dev-server plugins, `--port` parsing, or `HUMANOIT_HOME` lookups. Scoped to `tests/vitest/**/*.spec.{js,mjs,ts,tsx}` so it does not collide with `node --test` (`tests/**/*.test.mjs`).
- **`tests/vitest/pilot.spec.mjs`:** Small pilot suite verifying `@/lib/utils` (`.ts` + Vite alias resolution) and `sameNotice` from `scripts/licenses.mjs`.
- **`.github/workflows/ci.yml`:** Added `npm run lint` and `npm run test:vitest` before `npm run test:public`.

## Tradeoffs: `node --test` vs Vitest

- **`node --test` stays the runner for all 692 existing `*.test.mjs` files.** It has zero dependencies, lower per-file wall-clock overhead (`183 ms` vs `1,540 ms` cold Vitest CLI on a single small file), and already runs `test:public` in ~`9.5 s` with `--test-concurrency=4`.
- **Vitest coexists for tests that benefit from Vite:** `@/editor` / `@/lib` alias resolution, `.ts`/`.tsx` JSX transforms without custom Node loaders, watch mode, mocking, and coverage.

## Follow-up steps

1. Fix the high-signal baseline warnings first (`getter-return` ×4, `oxc/const-comparisons` ×1, `no-sparse-arrays` ×5) and promote those rules back to `"error"`.
2. Decide whether to promote/remove the remaining style-adjacent rules (`unicorn/no-new-array`, `unicorn/no-useless-spread`, `no-unused-vars`).
3. Add Vitest tests only where Vite aliases, JSX, or mocking add clear value — avoid a big-bang rewrite of `tests/**/*.test.mjs`.
