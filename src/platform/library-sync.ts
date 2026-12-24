import {directLibrary} from './library-cache.js'
import {contentItems, localFeet, contentOrigin, libraryRoute} from '../../services/content-catalog.mjs'
import {libraryStatus, librarySupport, type LibraryStatusResult} from './content.ts'

export interface LibraryRelease {
  id: string
  version: number
  bytes: number
  license: string
  terms: string
  revision: string
}

export interface SyncableContentItem {
  id: string
  version: number
  revision: string
  keys: string[]
  bundled?: boolean
  distributable?: boolean
  publisher?: string
  source?: string
  route?: string
  starter?: boolean
  kind?: string
  terms?: string
  license?: string
  bytes: number
}

export interface SyncLibraryOptions {
  items?: readonly SyncableContentItem[]
  status?: (item: LibraryRelease | SyncableContentItem, signal?: AbortSignal) => Promise<LibraryStatusResult>
  install?: (item: SyncableContentItem, signal?: AbortSignal) => Promise<unknown>
  signal?: AbortSignal
}

// Released first-party revisions, including the initial installs that predate
// update support. Keep earlier pins for users who skip a release. Only a
// verified installation with the same terms qualifies for a data update.
export const releases: LibraryRelease[] = [
  {id: 'lexi', version: 1, bytes: 1382771, license: 'Humanoit content terms', terms: './licenses/index.html#library',
    revision: '159-a45b75774c74aaf172e234e88e1fc3d5d1ed36010529de506589cc4bfc5f717c'},
  {id: 'footsie2', version: 2, bytes: 7698406, license: 'Humanoit content terms', terms: './licenses/index.html#library',
    revision: '900-4b00e9a6dcc0dbcd8b58a426c45b2200eac964c3861d2b35d06e89e14381ab43'},
  {id: 'footsie2-profile', version: 2, bytes: 4314455, license: 'Humanoit content terms', terms: './licenses/index.html#library',
    revision: '355-cc5df7b208a80e311c249a24e93faa5dbde2d249aaa0d051109dc19cbb5e24b7'},
  {id: 'porcelain', version: 1, bytes: 16927423, license: 'MIT', terms: './licenses/index.html#porcelain',
    revision: '352-b6ee93e729b81ed55b88fc9f5599908c621bd523b036131b0ee9b46eaa04cfa6'},
  {id: 'sora-05', version: 1, bytes: 1306021, license: 'Humanoit content terms', terms: './licenses/index.html#library',
    revision: '162-278592f2d8e9c534225df37605fc9c1d24a217d70a363bc8a896c4abd51714dd'},
  {id: 'shadow-blonde', version: 1, bytes: 5565145, license: 'Humanoit content terms', terms: './licenses/index.html#library',
    revision: '260-36cbfc6e572a9b5df1538591a09d6e774dac82c895196cce42721eb3c70c556c'}
]

function previous(item: SyncableContentItem): LibraryRelease[] {
  if (!item.distributable || item.publisher !== 'Humanoit' || item.source !== contentOrigin || item.route !== libraryRoute) {
    return []
  }
  // Migrate v1.1 starter installs once. Only the two exact public releases
  // qualify, and only after verifying an existing same-terms starter.
  const feet = Boolean(
    item.starter &&
    item.kind === 'feet' &&
    releases.some(r => r.id === item.id && r.version === 2 && r.revision === item.revision)
  )
  return releases.filter(old =>
    old.terms === item.terms &&
    old.license === item.license &&
    (
      (old.id === item.id && old.version < item.version && old.revision !== item.revision) ||
      (feet && old.version === 1 && ['sora-05', 'shadow-blonde'].includes(old.id))
    )
  )
}

// The Companion's base inventory only knows the files from its own build.
// Ask its stable library interface about the editor's exact revisions.
export async function syncLibrary(
  present: Iterable<string>,
  {items = contentItems, status = libraryStatus, install, signal}: SyncLibraryOptions = {}
): Promise<string[]> {
  const found = new Set(present)
  const verified = new Set<string>()
  for (const item of items) {
    if (item.bundled) {
      continue
    }
    for (const key of item.keys) {
      found.delete(key)
    }
    try {
      let state = await status(item, signal)
      const local = localFeet.find(old => old.id === item.id)
      if (state === 'missing' && local && (await status(local, signal)) === 'installed') {
        for (const key of local.keys) {
          found.add(key)
        }
        continue
      }
      if (install && state === 'missing') {
        for (const old of previous(item)) {
          if (!verified.has(old.revision) && (await status(old, signal)) !== 'installed') {
            continue
          }
          await install(item, signal)
          state = await status(item, signal)
          break
        }
      }
      if (state === 'installed') {
        verified.add(item.revision)
        for (const key of item.keys) {
          found.add(key)
        }
      }
    } catch (error) {
      signal?.throwIfAborted()
      // Keep unrelated packages usable offline. Settings offers a manual
      // retry, and the next workspace will check again.
      const detail = error instanceof Error ? error.message : String(error)
      console.warn('Could not verify library package ' + item.id, detail)
    }
  }
  return [...found]
}

export async function workspaceLibrary(present: Iterable<string>): Promise<string[] | Iterable<string>> {
  if (directLibrary || librarySupport() !== 'supported') {
    return present
  }
  return syncLibrary(present, {
    async install(item) {
      const {transferPackage} = await import('../app/package-install.js')
      await transferPackage(item, libraryRoute, AbortSignal.timeout(90000), () => {})
    }
  })
}
