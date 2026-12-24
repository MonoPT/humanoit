import {mkdir, writeFile, rename, rm} from 'node:fs/promises'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {privateDirectory} from './character-download.mjs'
import {readVerified, readMountedFile, validate} from './package-store.mjs'
import {contentItems, localFeet, manifestRecord, contentManifest, contentOrigin} from './content-catalog.mjs'
import type {DownloadAsset} from './package-download.ts'

export interface LibraryFilePin {
  bytes: number
  sha256: string
}

export interface LibraryManifest {
  files: LibraryFilePin[]
  total: number
}

export interface LibraryContentItem {
  id: string
  version: number
  revision: string
  keys: string[]
  distributable?: boolean
}

export interface LibraryStoreOptions {
  pack?: string
  root: string
  source?: string
  download: (
    path: string,
    asset: DownloadAsset,
    update: (transferred: number) => void,
    signal?: AbortSignal
  ) => Promise<void>
}

// Only raw bytes are installable. The server never supplies a pathname,
// executable recipe, redirect target or archive to extract.
function parse(bytes: Uint8Array): LibraryManifest {
  const doc: unknown = JSON.parse(Buffer.from(bytes).toString('utf8'))
  if (typeof doc !== 'object' || doc === null || Array.isArray(doc)) {
    throw Error('Invalid library manifest.')
  }
  const manifest = doc as {format?: unknown; id?: unknown; version?: unknown; files?: unknown}
  if (
    manifest.format !== 'humanoit-content-1' ||
    typeof manifest.id !== 'string' ||
    !/^[a-z0-9-]{1,80}$/.test(manifest.id) ||
    !Number.isSafeInteger(manifest.version) ||
    (manifest.version as number) < 1 ||
    !Array.isArray(manifest.files) ||
    !manifest.files.length ||
    manifest.files.length > 64
  ) {
    throw Error('Invalid library manifest.')
  }
  let total = 0
  const files: LibraryFilePin[] = manifest.files.map((file: unknown) => {
    const entry = typeof file === 'object' && file !== null ? (file as {bytes?: unknown; sha256?: unknown}) : {}
    const {bytes, sha256} = entry
    if (
      typeof bytes !== 'number' ||
      !Number.isSafeInteger(bytes) ||
      bytes < 1 ||
      bytes > 64 * 1024 * 1024 ||
      typeof sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(sha256)
    ) {
      throw Error('Invalid library file.')
    }
    total += bytes
    return {bytes, sha256}
  })
  if (total > 256 * 1024 * 1024) {
    throw Error('Library package too large.')
  }
  return {files, total}
}

export function libraryStore({pack, root, source, download}: LibraryStoreOptions) {
  const revisions: LibraryContentItem[] = [...contentItems, ...localFeet]
  const known = (revision: string): LibraryContentItem | undefined =>
    revisions.find(item => item.revision === revision)
  const read = (record: LibraryFilePin): Promise<Buffer> =>
    readVerified(root, join('Library', record.sha256), record)

  async function manifest(revision: string): Promise<LibraryManifest> {
    const record = manifestRecord(revision)
    const item = known(revision)
    return parse(item ? validate(Buffer.from(contentManifest(item)), record) : await read(record))
  }

  async function readFile(revision: string, doc: LibraryManifest, index: number): Promise<Buffer> {
    const record = doc.files[index]
    if (!Number.isSafeInteger(index) || !record) {
      throw Error('Unknown library file.')
    }
    const item = known(revision)
    const key = item?.keys[index]
    // Companions released before this item know only its verified manifest.
    if (!item || !key) {
      return read(record)
    }
    const bytes = await readMountedFile(key, pack, root, source)
    // A local authoring pack can contain an earlier loop of the same size.
    // A public revision must always serve the exact bytes in its manifest.
    return item.distributable ? validate(bytes, record) : bytes
  }

  async function get(revision: string, index: number): Promise<Buffer> {
    return readFile(revision, await manifest(revision), index)
  }

  async function check(revision: string): Promise<number> {
    const doc = await manifest(revision)
    for (const index of doc.files.keys()) {
      await readFile(revision, doc, index)
    }
    return doc.total
  }

  async function install(
    revision: string,
    report: (progress: {bytes: number}) => void,
    signal: AbortSignal
  ): Promise<number> {
    const record = manifestRecord(revision)
    if (known(revision)?.distributable === false) {
      throw Error('Local import only.')
    }
    signal.throwIfAborted()
    await mkdir(root, {recursive: true, mode: 0o700})
    const dir = await privateDirectory(root, 'Library')

    async function fetchObject(item: LibraryFilePin, progress: (transferred: number) => void): Promise<void> {
      const path = join(dir, item.sha256)
      await download(path, {...item, url: contentOrigin + item.sha256}, progress, signal)
    }

    let bytes: Buffer
    try {
      bytes = await read(record)
    } catch {
      await fetchObject(record, () => {})
      bytes = await read(record)
    }
    const doc = parse(bytes)
    let done = 0
    for (const [index, item] of doc.files.entries()) {
      signal.throwIfAborted()
      try {
        await readFile(revision, doc, index)
      } catch {
        await fetchObject(item, n => report({bytes: done + n}))
      }
      done += item.bytes
      report({bytes: done})
    }
    signal.throwIfAborted()
    return check(revision)
  }

  return {get, check, install}
}

// Import exactly one catalog entry from a local pack. Publish the manifest
// last and keep old revisions and user-owned input files intact.
export async function importContent(
  item: LibraryContentItem,
  root: string,
  load: (key: string) => Promise<Uint8Array>
): Promise<number> {
  const manifest = validate(Buffer.from(contentManifest(item)), manifestRecord(item.revision))
  const doc = parse(manifest)
  await mkdir(root, {recursive: true, mode: 0o700})
  const dir = await privateDirectory(root, 'Library')

  async function save(bytes: Uint8Array, record: LibraryFilePin): Promise<void> {
    validate(bytes, record)
    const temp = join(dir, randomUUID() + '.part')
    try {
      await writeFile(temp, bytes, {flag: 'wx', mode: 0o600})
      await rename(temp, join(dir, record.sha256))
    } finally {
      await rm(temp, {force: true})
    }
  }

  for (const [index, key] of item.keys.entries()) {
    await save(await load(key), doc.files[index])
  }
  await save(manifest, manifestRecord(item.revision))
  return doc.total
}
