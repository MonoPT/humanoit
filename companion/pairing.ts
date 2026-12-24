import {createHash, randomBytes} from 'node:crypto'
import type {ServerResponse} from 'node:http'
import {lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs'
import {dirname} from 'node:path'

interface Grant {
  origin: string
  expires: number
  remember?: boolean
}

export interface PairingStore {
  supportsRemember: boolean
  begin: (origin: string, remember?: boolean) => string | undefined
  approve: (id: string) => string | undefined
  authenticate: (origin: string | undefined, authorization: string | undefined) => string | undefined
  sessionOnly: (token: string) => void
  disconnect: (token: string) => void
  clear: () => void
}

const secret = (): string => randomBytes(32).toString('base64url')
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const minute = 60_000

// Only a hash and the exact approved site survive process restarts. Keep
// this file outside all release directories so an update can reuse it.
const fingerprint = (token: string): string => createHash('sha256').update(token).digest('hex')

function errorCode(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string') {
    return error.code
  }
  return undefined
}

function readConnections(file?: string): Map<string, string> {
  const saved = new Map<string, string>()
  if (!file) {
    return saved
  }
  try {
    const stat = lstatSync(file)
    if (!stat.isFile() || stat.size > 1024 * 1024) {
      return saved
    }
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return saved
    }
    for (const [hash, origin] of Object.entries(parsed)) {
      if (/^[a-f0-9]{64}$/.test(hash) && typeof origin === 'string') {
        saved.set(hash, origin)
      }
    }
  } catch (error) {
    if (errorCode(error) !== 'ENOENT') {
      console.warn('Could not read saved Companion connections. Connect again to approve this editor.')
    }
  }
  return saved
}

export function pairing(file?: string): PairingStore {
  const pending = new Map<string, Grant>()
  const sessions = new Map<string, Grant>()
  const saved = readConnections(file)

  function update(hash: string, origin?: string): void {
    if (!file) {
      return
    }
    const next = new Map(saved)
    if (origin) {
      next.set(hash, origin)
    } else if (!next.delete(hash)) {
      return
    }
    mkdirSync(dirname(file), {recursive: true, mode: 0o700})
    const tmp = file + '.' + secret()
    try {
      writeFileSync(tmp, JSON.stringify(Object.fromEntries(next)), {flag: 'wx', mode: 0o600})
      renameSync(tmp, file)
    } finally {
      rmSync(tmp, {force: true})
    }
    if (origin) {
      saved.set(hash, origin)
    } else {
      saved.delete(hash)
    }
  }

  function issue(
    map: Map<string, Grant>,
    origin: string,
    duration: number,
    limit: number,
    remember = false
  ): string | undefined {
    const now = Date.now()
    for (const [id, grant] of map) {
      if (grant.expires <= now) {
        map.delete(id)
      }
    }
    if (map.size >= limit) {
      return undefined
    }
    const id = secret()
    map.set(id, {origin, expires: now + duration, remember})
    return id
  }

  function lookup(map: Map<string, Grant>, id: string): Grant | undefined {
    const grant = map.get(id)
    if (grant && grant.expires > Date.now()) {
      return grant
    }
    map.delete(id)
    return undefined
  }

  return {
    supportsRemember: !!file,
    begin: (origin, remember = false) => issue(pending, origin, 2 * minute, 32, remember && !!file),
    approve(id) {
      const grant = lookup(pending, id)
      pending.delete(id)
      if (!grant) {
        return undefined
      }
      if (!grant.remember) {
        return issue(sessions, grant.origin, 12 * 60 * minute, 64)
      }
      const token = secret()
      update(fingerprint(token), grant.origin)
      return token
    },
    authenticate(origin, authorization) {
      if (!authorization || !origin) {
        return undefined
      }
      const token = /^Bearer ([\w-]{43})$/.exec(authorization)?.[1]
      if (token && (lookup(sessions, token)?.origin === origin || saved.get(fingerprint(token)) === origin)) {
        return token
      }
      return undefined
    },
    sessionOnly(token) {
      const hash = fingerprint(token)
      const origin = saved.get(hash)
      if (!origin) {
        return
      }
      update(hash)
      sessions.set(token, {origin, expires: Date.now() + 12 * 60 * minute})
    },
    disconnect(token) {
      update(fingerprint(token))
      sessions.delete(token)
    },
    clear() {
      pending.clear()
      sessions.clear()
      saved.clear()
    }
  }
}

// No external assets or editor scripts run in the companion origin.
function page(res: ServerResponse, body: string, script = ''): void {
  const nonce = secret()
  res.setHeader(
    'Content-Security-Policy',
    `default-src 'none'; connect-src 'self'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`
  )
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  res.end(`<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Humanoit Companion</title>
<style nonce="${nonce}">
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#1b1917;color:#f9f4ef;font:14px/1.5 system-ui,sans-serif}
main{width:min(100%,470px);padding:24px}
header{display:flex;align-items:center;gap:9px;font-size:13px;font-weight:600;color:#ffb492}
svg{width:21px;height:21px}
h1{font-size:21px;letter-spacing:-.55px;margin:20px 0 10px}
p{color:#d6cec6;margin:10px 0}
code{display:block;color:#ffb492;font-size:14px;overflow-wrap:anywhere;background:#110f0d;border:1px solid #433a34;border-radius:6px;padding:9px 12px}
footer{display:flex;justify-content:flex-end;gap:10px;margin-top:20px}
button{border-radius:6px;border:1px solid #53483f;padding:8px 16px;cursor:pointer;font:600 13px system-ui;background:#332f2b;color:inherit}
#allow{background:#ffb492;color:#190e08;border-color:#ffb492}
button:hover{filter:brightness(1.1)}
button:focus-visible{outline:2px solid white;outline-offset:3px}
button:disabled{opacity:.5;cursor:default}
</style></head>
<body><main><header><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="2" y="3" width="20" height="14" rx="3"/><path d="M8 21h8m-4-4v4M7 10l3 3 6-6"/></svg>Humanoit Companion</header>
${body}</main>${script ? `<script nonce="${nonce}">${script}</script>` : ''}</body></html>`)
}

export function readyPage(res: ServerResponse): void {
  page(res, `<h1>Ready to connect</h1>
<p>Return to Humanoit in your browser. If it doesn’t reconnect automatically, choose Connect. Allow local network access if prompted, then check the editor address before approving.</p>
<p>Keep Humanoit Companion running while using native features. You can close this tab.</p>`)
}

export function connectPage(
  res: ServerResponse,
  query: URLSearchParams,
  origins: ReadonlySet<string>,
  grants: PairingStore,
  projects = false
): void {
  const origin = query.get('origin')
  const nonce = query.get('nonce')
  const remember = grants.supportsRemember && query.get('remember') === '1'
  if (query.size !== (remember ? 3 : 2) || !origin || !origins.has(origin) || !nonce || !uuid.test(nonce)) {
    res.writeHead(400).end()
    return
  }
  const challenge = grants.begin(origin, remember)
  if (!challenge) {
    res.writeHead(429).end()
    return
  }
  // origin is a canonical, validated web origin. All other substitutions are
  // restricted to UUID/base64url characters. The URL never carries a grant.
  page(res, `<h1>Allow this editor to connect?</h1>
<code>${origin}</code>
<p>This site can bake cloth and voice, process hair locally and change your provider settings. It can read verified character packages and install models or hair software. AI tools can send images to Google or Tripo and incur charges.${projects ? ' It can also list, read and save projects and exports in the Projects folder set for Companion.' : ''}</p>
<p role="status">Only allow a site you trust. ${remember ? 'This browser can reconnect after Companion restarts until you choose Disconnect in Humanoit.' : 'Access ends when you disconnect, quit Companion or the temporary session expires.'}</p>
<footer><button id="cancel">Cancel</button><button id="allow">Allow connection</button></footer>`, `
const allow=document.querySelector('#allow')
const statusText=document.querySelector('[role=status]')
const editor=window.opener
document.querySelector('#cancel').onclick=()=>window.close()
function retry(){
  allow.disabled=true
  statusText.textContent='Return to the editor and choose Connect again.'
}
if(!editor||editor.closed)retry()
allow.onclick=async event=>{
  if(!event.isTrusted||allow.disabled)return
  allow.disabled=true
  try{
    if(editor.closed)return retry()
    const response=await fetch('/v1/approve',{method:'POST',credentials:'omit',redirect:'error',
      headers:{'X-Humanoit-Approval':'${challenge}'}})
    if(!response.ok)return retry()
    const {token}=await response.json()
    editor.postMessage({type:'humanoit-connected',nonce:'${nonce}',token},'${origin}')
    window.close()
  }catch{retry()}
}`)
}
