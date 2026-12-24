import {chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import type {IncomingMessage, ServerResponse} from 'node:http'
import {humanoitPaths} from './humanoit-home.mjs'
import {join} from 'node:path'
import {createRequire} from 'node:module'

const switches = [
  'geminiEnabled',
  'geminiHair',
  'geminiLips',
  'tripoEnabled',
  'tripoSingle',
  'tripoMulti'
] as const

export type IntegrationSwitch = (typeof switches)[number]
export type ProviderKeyId = 'gemini' | 'tripo'
export type KeyChanges = Partial<Record<ProviderKeyId, string | null> & Record<IntegrationSwitch, boolean>>
export type StoredKeys = Partial<Record<ProviderKeyId, string> & Record<IntegrationSwitch, boolean>>

export interface KeyStatus extends Partial<Record<IntegrationSwitch, boolean>> {
  gemini: boolean
  tripo: boolean
}

export interface KeyStore {
  read: () => StoredKeys
  status: () => KeyStatus
  save: (changes: unknown) => KeyStatus
}

interface MiddlewareServer {
  config?: {mode: string; root: string}
  middlewares: {use: (route: string, handler: (req: IncomingMessage, res: ServerResponse) => void) => void}
}

const dataDir = (): string => humanoitPaths().settings
// Missing switches preserve the behavior of existing installations.
const switchSet = new Set<string>(switches)

function errorCode(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string') {
    return error.code
  }
  return undefined
}

function valid(data: unknown): data is KeyChanges {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return false
  }
  return Object.entries(data).every(([id, key]) => {
    if (switchSet.has(id)) {
      return typeof key === 'boolean'
    }
    if (id === 'gemini' || id === 'tripo') {
      return key === null || (typeof key === 'string' && /^[!-~]{1,1024}$/.test(key))
    }
    return false
  })
}

// Local, infrequent operations. Read on demand so dev, preview and restarted
// servers share changes without rebuilding services or resetting paid job IDs.
export function keyStore(dir: string = dataDir()): KeyStore {
  const file = join(dir, 'api-keys.json')

  function read(): StoredKeys {
    try {
      const keys: unknown = JSON.parse(readFileSync(file, 'utf8'))
      if (!valid(keys)) {
        throw Error()
      }
      return keys as StoredKeys
    } catch (error) {
      if (errorCode(error) === 'ENOENT') {
        return {}
      }
      throw Error('Could not read Humanoit API keys.')
    }
  }

  function status(): KeyStatus {
    const data = read()
    const result: KeyStatus = {gemini: !!data.gemini, tripo: !!data.tripo}
    for (const key of switches) {
      if (typeof data[key] === 'boolean') {
        result[key] = data[key]
      }
    }
    return result
  }

  function save(changes: unknown): KeyStatus {
    if (!valid(changes) || !Object.keys(changes).length) {
      throw Error('Invalid API keys.')
    }
    const keys: Record<string, unknown> = {...read(), ...changes}
    for (const id of Object.keys(keys)) {
      if (keys[id] === null) {
        delete keys[id]
      }
    }
    mkdirSync(dir, {recursive: true, mode: 0o700})
    chmodSync(dir, 0o700)
    const tmp = join(dir, randomUUID() + '.tmp')
    try {
      writeFileSync(tmp, JSON.stringify(keys), {flag: 'wx', mode: 0o600, flush: true})
      renameSync(tmp, file)
    } finally {
      rmSync(tmp, {force: true})
    }
    return status()
  }

  return {read, status, save}
}

export function providerConfig(server: {config?: {mode: string; root: string}}, store: KeyStore = keyStore()) {
  // Keep the separate Vertex project and model overrides. API keys are
  // sourced exclusively from the user's local Humanoit settings.
  // The standalone companion has neither a Vite dependency nor a project .env.
  const env: Record<string, string | undefined> = server.config
    ? createRequire(import.meta.url)('vite').loadEnv(server.config.mode, server.config.root, 'FORMA_')
    : process.env
  return {
    FORMA_GOOGLE_PROJECT: env.FORMA_GOOGLE_PROJECT,
    FORMA_GOOGLE_TOKEN: env.FORMA_GOOGLE_TOKEN,
    FORMA_TRIPO_MODEL: env.FORMA_TRIPO_MODEL,
    get integrations() {
      return store.status()
    },
    get GEMINI_API_KEY() {
      return store.read().gemini
    },
    get TRIPO_API_KEY() {
      return store.read().tripo
    }
  }
}

export function keysMiddleware(store: KeyStore = keyStore()) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Type', 'application/json')
    const fail = (code: number, error: string): void => {
      res.statusCode = code
      res.end(JSON.stringify({error}))
    }
    const {host, origin} = req.headers
    const remoteAddress = req.socket.remoteAddress ?? ''
    const isEncrypted = 'encrypted' in req.socket && Boolean(req.socket.encrypted)
    const local =
      typeof host === 'string' &&
      /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host) &&
      ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remoteAddress)
    const sameOrigin = typeof host === 'string' && origin === (isEncrypted ? 'https://' : 'http://') + host
    if (!local || req.headers['x-humanoit'] !== 'settings' || (!sameOrigin && (origin || req.method !== 'GET'))) {
      fail(403, 'Local editor access only.')
      return
    }
    try {
      if (req.url !== '/') {
        fail(404, 'Unknown settings request.')
        return
      }
      if (req.method === 'GET') {
        res.end(JSON.stringify(store.status()))
        return
      }
      const contentType = req.headers['content-type']
      if (req.method !== 'POST' || typeof contentType !== 'string' || !/^application\/json(?:;|$)/i.test(contentType)) {
        fail(400, 'Expected JSON.')
        return
      }
      const chunks: Buffer[] = []
      let size = 0
      for await (const chunk of req) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        size += buffer.length
        if (size > 4096) {
          fail(413, 'Request too large.')
          return
        }
        chunks.push(buffer)
      }
      let changes: unknown
      try {
        changes = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      } catch {
        fail(400, 'Invalid settings.')
        return
      }
      if (!valid(changes) || !Object.keys(changes).length) {
        fail(400, 'Check the integration settings and API keys.')
        return
      }
      res.end(JSON.stringify(store.save(changes)))
    } catch {
      fail(500, 'Cannot access your local Humanoit settings. Check file permissions.')
    }
  }
}

function setup(server: MiddlewareServer): void {
  server.middlewares.use('/api/humanoit/keys', keysMiddleware())
}

export const apiKeys = {name: 'humanoit-api-keys', configureServer: setup, configurePreviewServer: setup}
