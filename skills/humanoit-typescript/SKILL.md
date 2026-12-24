---
name: humanoit-typescript
description: Convert existing JavaScript or Node modules to TypeScript incrementally and write new TypeScript in Humanoit. Use when opting a module into tsconfig.json, choosing between .ts and // @ts-check JSDoc, updating callers, or writing erasable TypeScript compatible with Node 24+ and Vite.
---

# Incremental TypeScript in Humanoit

Humanoit keeps existing `.js`/`.mjs` files working without a transpile step. New or converted modules opt into strict checking through [tsconfig.json](../../tsconfig.json) and must use **erasable TypeScript syntax only** so Node 24+ (CI runs Node 24) can execute them directly alongside Vite.

## Choose `.ts` vs `// @ts-check` JSDoc

| Module profile | Preferred approach | Example |
| --- | --- | --- |
| Small/medium module with few callers (~15 or fewer) | Rename to `.ts`, update all import sites, add to `tsconfig.json` `include` | `src/platform/project-file.ts`, `services/package-download.ts` |
| High-fan-in core module (dozens or 100+ callers) | Keep `.js`/`.mjs`, add `// @ts-check` + JSDoc types, add to `tsconfig.json` `include` | `src/math/mesh.js` (179 callers), `services/package-catalog.mjs` (37 callers) |
| New pure helper, protocol, or service module | Write as `.ts` from the start and add to `tsconfig.json` `include` | `src/automation/files-protocol.ts` |

Do not convert unrelated files in the same pull request. Prefer modules where types catch real nullability, union, or contract mistakes. When you are already modifying an existing `.js`/`.mjs` module and it is small to medium with few callers, adapt it to `.ts` as part of the change instead of leaving new logic untyped.

## Write clean, human-auditable code

Optimize for the human reviewing the diff, not for minimum byte count:

- Use clear, descriptive names (`minValue`, `maxValue`, `positions`, `index`) instead of cryptic abbreviations (`lo`, `hi`, `pos`, `q`).
- Put one statement per line—avoid comma-separated declarations (`let a = 1, b = 2`) and semicolon-chained bodies.
- Always use braces `{}` on `if` / `for` blocks so edits cannot silently break control flow.
- Keep functions short, flat, and easy to scan with early returns and explicit types at module boundaries.
- Add brief comments only for non-obvious invariants or edge cases, not to restate the code.

## Conversion workflow

1. **Count all callers recursively** before renaming a file. Check nested directories (`src/platform/web/`, `src/app/settings/`, `services/`, `companion/`, `scripts/`, `tests/`). On PowerShell 5.1, `src\**\*.js` only matches one level deep—use `Get-ChildItem -Recurse` or `rg`.
2. **Rename or annotate** using erasable syntax only (no `enum`, `namespace`, or constructor parameter properties).
3. **Update every reference** to the new extension, including:
   - Static and dynamic `import` / `export ... from` specifiers
   - Bundler/manifest path lists such as [companion/build.mjs](../../companion/build.mjs)
   - Tests in `tests/`
4. **Add the file path** to `include` in [tsconfig.json](../../tsconfig.json).
5. **Fix the real defects types expose** (e.g. unguarded `undefined` reads, case mismatches, missing null checks) instead of silencing them with `any` or `!`.
6. **Add or extend a synthetic regression test** under `tests/` covering the bug or edge case the types caught. Keep restricted assets out of fixtures.
7. **Verify before committing:**
   - `npm run typecheck`
   - Focused `node --test <file>` (and `npm run test:public` for public changes)
   - `npm run build:web` and `npm run packages:audit` (or `npm run packages:audit -- --source-only` when no build artifacts changed)
   - `npm run licenses:check` when dependencies or notices change

## Good and bad examples

### 1. Erasable syntax only (Node 24+ native type stripping)

Node strips type annotations without compiling them. Syntax that emits runtime code fails in Node even when Vite bundles it.

**Bad** — non-erasable `enum` and parameter properties:
```ts
export enum ChannelCount {
  Gray = 1,
  Rgb = 3,
}

export class AssetError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}
```

**Good** — literal unions and explicit fields:
```ts
export type LinearChannels = 1 | 3

export class AssetError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}
```

### 2. Import extensions

Always include the exact file extension (`.ts`, `.js`, `.mjs`) in relative imports so Node ESM and TypeScript resolve the same target.

**Bad** — extensionless or stale `.js` import after renaming:
```ts
import { valid } from '../platform/project-file'
import { validAsset } from '../platform/project-file.js'
```

**Good** — exact `.ts` specifier and `type` keyword for type-only imports:
```ts
import { unzipSync, type Unzipped } from 'fflate'
import { valid, validAsset } from '../platform/project-file.ts'
```

### 3. Guard optional archive/map entries before use

Indexed records (`Unzipped`, `Record<string, Uint8Array>`) may return `undefined` at runtime.

**Bad** — passes possibly-`undefined` entry into `digest`:
```ts
for (const [file, key] of [['faces.json', 'faceLibraryHash']] as const) {
  if ((files[file] || doc[key] !== undefined) && await digest(files[file]) !== doc[key]) {
    throw Error()
  }
}
```

**Good** — narrows the entry before calling `digest`:
```ts
const libraries = [
  ['faces.json', 'faceLibraryHash'],
  ['lips.json', 'lipLibraryHash'],
  ['wardrobe.json', 'wardrobeHash'],
] as const

for (const [file, key] of libraries) {
  const entry = files[file]
  const expected = doc[key]
  if (entry || expected !== undefined) {
    if (!entry || await digest(entry) !== expected) throw Error()
  }
}
```

### 4. Model mutually dependent fields with discriminated unions

When one option requires sibling fields (like byte-range compressed downloads), avoid a single interface full of optional properties.

**Bad** — lets callers pass `compressed` without `start` or `archiveBytes`:
```ts
interface DownloadAsset {
  url: string
  bytes: number
  sha256: string
  compressed?: number
  start?: number
  archiveBytes?: number
}
```

**Good** — enforces valid combinations at compile time:
```ts
export interface BaseDownloadAsset {
  url: string
  bytes: number
  sha256: string
}

export interface PlainDownloadAsset extends BaseDownloadAsset {
  compressed?: undefined
  start?: undefined
  archiveBytes?: undefined
}

export interface CompressedDownloadAsset extends BaseDownloadAsset {
  compressed: number
  start: number
  archiveBytes: number
}

export type DownloadAsset = PlainDownloadAsset | CompressedDownloadAsset
```

### 5. Null-check optional runtime handles

**Bad** — assumes `currentCompanion()` is non-null:
```ts
if (web && !currentCompanion()?.connected) return mounted
if (web && !currentCompanion().enabled('packages')) {
  await currentCompanion().checkNative(signal, ['packages'])
}
```

**Good** — bind once and narrow:
```ts
const companion = currentCompanion()
if (web && !companion?.connected) return mounted
if (web && companion && !companion.enabled('packages')) {
  await companion.checkNative(signal ?? new AbortController().signal, ['packages'])
}
```

### 6. Derive types from `zod` schemas instead of duplicating them

**Bad** — hand-maintained interface that drifts from runtime validation:
```ts
export interface ExportInput {
  preset: 'rigged' | 'animation' | 'game'
  name?: string
  textureSize?: number
}
```

**Good** — single source of truth via `z.infer`:
```ts
export type FileCommandName = keyof typeof commands
export type FileCommandInput<K extends FileCommandName> = z.infer<(typeof commands)[K]['inputSchema']>
export type FileCommandOutput<K extends FileCommandName> = z.infer<(typeof commands)[K]['outputSchema']>
```

### 7. Avoid `any` and silent casts on validation inputs

**Bad** — weakens `strict: true` and hides real bugs:
```ts
export function validateGlb(file: any, bytes: any) {
  if (!file.endsWith('.glb')) throw Error('Invalid GLB')
}
```

**Good** — `unknown` inputs with type predicates / assertion functions (and case-insensitive matching consistent with `validAsset`):
```ts
export function validateGlb(file: unknown, bytes: unknown): asserts bytes is Uint8Array {
  if (
    !validAsset(file) ||
    !file.toLowerCase().endsWith('.glb') ||
    !(bytes instanceof Uint8Array) ||
    bytes.byteLength < 20
  ) {
    throw problem(400, 'Choose a valid GLB export.')
  }
}
```

### 8. High-fan-in `.js`/`.mjs` files with `// @ts-check`

When renaming would touch dozens or hundreds of files, add strict JSDoc checking in place while keeping the code clear and auditable:

**Bad** — renaming `src/math/mesh.js` in an unrelated PR (churning 179 import sites), or writing terse, compressed code:
```js
export function extent(pos, axis = 1) {
  let lo = Infinity, hi = -Infinity
  for (let i = axis; i < pos.length; i += 3) {
    if (pos[i] < lo) lo = pos[i]
    if (pos[i] > hi) hi = pos[i]
  }
  return [lo, hi]
}
```

**Good** — type-checking in place with zero caller churn, readable names, one statement per line, and explicit braces:
```js
// @ts-check
/**
 * Return the minimum and maximum coordinate along one XYZ axis.
 *
 * @param {ArrayLike<number>} positions - Flat XYZ vertex buffer.
 * @param {0 | 1 | 2} [axis=1] - Axis offset (0 = X, 1 = Y, 2 = Z).
 * @returns {[number, number]}
 */
export function extent(positions, axis = 1) {
  let minValue = Infinity
  let maxValue = -Infinity

  for (let index = axis; index < positions.length; index += 3) {
    const coordinate = positions[index]

    if (coordinate < minValue) {
      minValue = coordinate
    }

    if (coordinate > maxValue) {
      maxValue = coordinate
    }
  }

  return [minValue, maxValue]
}
```
