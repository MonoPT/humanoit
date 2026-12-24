# Proposal: Incremental Adoption of Oxlint and Vitest

This proposal outlines a low-risk, incremental plan to introduce **Oxlint** for fast static analysis and **Vitest** alongside the existing `node:test` runner without forcing a repository-wide reformat or rewriting existing tests.

No runtime code, dependencies, build scripts, or CI workflows are changed by this proposal.

## Current snapshot (`dev`)

| Area | Files | Notes |
|---|---:|---|
| `src/` | 1,413 | Mix of `.js`/`.mjs`, 7 `.jsx`, 6 `.ts`, 2 `.tsx` |
| `services/` | 79 | Raw-copied/served `.mjs` modules and Vite plugins |
| `companion/` | 19 | Bundled entry points and helper `.mjs` modules |
| `mcp/` | 5 | MCP server `.mjs` modules |
| `scripts/` | 386 | Build, audit, QA, and local tooling |
| `deploy/` | 10 | Web preview and deployment helpers |
| `tests/` | 717 | 692 `*.test.mjs` files + 25 helpers/fixtures (66 files in `test:public`) |

Across `src/`, `services/`, `companion/`, `mcp/`, `scripts/`, `deploy/`, and `tests/`, there are **2,440 JS/MJS/JSX/TS/TSX files** (1,323 `.js`, 1,102 `.mjs`, 7 `.jsx`, 6 `.ts`, 2 `.tsx`).

- **Linting:** No linter or formatter is currently configured in `package.json` or `.github/workflows/ci.yml`.
- **Testing:** Tests run on Node 24 using `node --test` with `--test-concurrency=6` (`npm test`) and `--test-concurrency=4` (`npm run test:public`). Across `tests/`, 693 files import `node:test` and 695 import `node:assert`.
- **Bundler:** Vite `7.3.8` is already installed in `devDependencies`.
- **Licenses:** `scripts/licenses.mjs` excludes `devDependencies` (`pkg.dev`) from `public/licenses/Dependencies.txt`, so dev-only tooling does not expand shipped browser notices.

---

## 1. Oxlint

### Why Oxlint fits Humanoit

- **Fast across ~2,440 files:** Runs in a small fraction of the time ESLint takes on large mixed JS/TS repositories, making it practical both locally and in CI.
- **No forced style churn:** Focuses on correctness, suspicious patterns, and common bugs rather than reformatting Humanoit's compact, semicolon-free style.
- **Native JS/JSX/TS/TSX/MJS support:** Handles the existing mix of `.js`, `.mjs`, `.jsx`, `.ts`, and `.tsx` out of the box without extra parser plugins.
- **Minimal dependency footprint:** Single dev dependency, zero impact on browser bundles or Companion packaging.

### Proposed starter configuration

Add `.oxlintrc.json` scoped to correctness first, while ignoring build outputs and generated/vendored directories:

```json
{
  "$schema": "./node_modules/oxlint/configuration_schema.json",
  "env": {
    "browser": true,
    "es2022": true,
    "node": true
  },
  "ignorePatterns": [
    "dist/**",
    "output/**",
    "node_modules/**"
  ],
  "categories": {
    "correctness": "error"
  },
  "rules": {
    "no-unused-vars": "warn"
  }
}
```

### Rollout plan

1. **Dry-run audit:** Run `npx oxlint` locally against `dev` and group findings by rule and directory to identify real bugs vs noisy defaults.
2. **Add config and scripts:** Install `oxlint` as a `devDependency`, commit `.oxlintrc.json`, and add:
   - `"lint": "oxlint"`
   - (optional) `"lint:fix": "oxlint --fix"` for safe autofixes.
3. **Baseline cleanup:** Fix genuine correctness issues in focused follow-up PRs (or temporarily disable/warn on specific noisy rules so the gate starts green without disabling checks broadly).
4. **Enable in CI:** Add `npm run lint` to `.github/workflows/ci.yml` after `npm ci`. Consider scoping strict enforcement to changed files only if the initial full-repo baseline takes more than one PR to clean up.

---

## 2. Vitest

### Tradeoffs vs `node --test`

Humanoit's current `node:test` setup already works well:

- Zero extra dependencies and fast cold startup.
- Parallel execution (`--test-concurrency=4` for `test:public`, `6` for `test`).
- Runs on Node 24 in CI, which supports native type-stripping for erasable TypeScript syntax.

Vitest would specifically help where `node --test` falls short:

- **Vite pipeline parity:** Reuses Vite `7.3.8` module resolution, including the `@/editor` and `@/lib` aliases and automatic JSX transform defined in `vite.config.js`.
- **Developer workflow:** Interactive watch mode, targeted re-runs on save, and built-in coverage reporting (`@vitest/coverage-v8`).
- **Component & browser-oriented tests:** Easier unit testing of React UI components (`.jsx`/`.tsx`) and module mocking (`vi.mock`) without custom Node loader hooks.

### `vite.config.js` constraint to handle up front

`vite.config.js` is an async factory that imports local service plugins (`./services/*.mjs`), reads `process.argv` for `--port`, and conditionally loads `./scripts/character-runtime/isolated.mjs` or `./scripts/character-runtime/profile.mjs` based on `mode` and `HUMANOIT_HOME`.

Because of that, Vitest should **not** blindly load the full dev server config. Instead, use a dedicated, lightweight `vitest.config.js` that shares only what tests need (aliases `@/editor` and `@/lib`, `esbuild: { jsx: 'automatic' }`, and explicit `include` globs).

### Recommended incremental strategy

**Coexist first — do not rewrite 692 `node:test` files in one PR.**

1. Keep `npm test` and `npm run test:public` on `node --test` unchanged.
2. Add `vitest` as a `devDependency` with a dedicated `vitest.config.js` matching an opt-in pattern (for example, `tests/**/*.spec.mjs` or `tests/vitest/**/*.test.{js,mjs,ts,tsx}`).
3. Add `"test:vitest": "vitest run"` and `"test:watch": "vitest"` scripts in `package.json`.
4. Prove value with a small pilot (1–3 focused tests that benefit from Vite aliases, JSX, or mocking).
5. Run `npm run test:vitest` alongside `npm run test:public` in CI once pilot tests exist.
6. Only consider migrating existing `node:test` suites if watch mode, coverage, or Vite-transformed testing delivers clear day-to-day gains.

---

## Suggested PR sequence

Each step is small, reversible, and independently reviewable against `dev`:

1. **This proposal** — Agree on scope, rule strictness, and whether to adopt both tools.
2. **Add Oxlint** — `oxlint` devDependency, `.oxlintrc.json`, `lint` script, and initial green baseline (plus CI step).
3. **Add Vitest pilot (optional)** — `vitest` devDependency, standalone `vitest.config.js`, `test:vitest` script, and a small pilot suite.
4. **CI alignment** — Wire new scripts into `.github/workflows/ci.yml` and update `CONTRIBUTING.md`.

For every implementation PR, run:

- `npm run licenses:check`
- `npm run packages:audit -- --source-only`
- `npm run test:public`
- `npm run lint` (once added)
- `npm run test:vitest` (once added)

## Non-goals

- Formatting/reformatting the existing codebase (keep style changes out of lint adoption PRs).
- Big-bang migration of all 692 `node:test` files to Vitest.
- Changes to runtime dependencies, browser bundles, `companion/build.mjs`, or private/local package tests.

## Open questions for maintainers

1. **Oxlint scope:** Start with `categories.correctness: "error"` across the whole repo, or run changed-files-only in CI until existing findings are cleaned up?
2. **Vitest adoption:** Is adding Vitest alongside `node:test` desirable for React/alias/mocked tests, or is staying solely on `node:test` preferred for minimal dependencies?
3. **CI triggers:** Should `.github/workflows/ci.yml` also run on `push` to `dev` (currently `pull_request` and `push` to `main`)?
