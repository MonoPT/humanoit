// @ts-check
import {web} from './host.js'

/**
 * @typedef {{
 *   connected?: boolean,
 *   services: {packages?: {lowerLeg?: boolean, library?: unknown}, mcp?: {available?: boolean, reason?: string}},
 *   enabled: (key: string) => boolean,
 *   backend: (key: string) => string | null,
 *   ensure: (key: string, options?: {signal?: AbortSignal, interactive?: boolean, migration?: boolean}) => Promise<boolean>,
 *   checkNative: (signal: AbortSignal, keys: string[]) => Promise<unknown>,
 *   request: (key: string, url: string, options?: RequestInit) => Promise<Response>
 * }} CompanionClient
 */

// Keep the same entry points in the desktop editor, the web page and its
// dedicated bake workers. Only the page owns credentials and can pair.
/** @type {CompanionClient | undefined} */
let client
export function currentCompanion(){return client}
/** @param {CompanionClient | undefined} connection */
export function installCompanion(connection){client=connection}
const worker=web&&typeof (/** @type {any} */ (globalThis)).DedicatedWorkerGlobalScope!=='undefined'&&globalThis instanceof (/** @type {any} */ (globalThis)).DedicatedWorkerGlobalScope
/** @type {Record<string, {available?: boolean, backend?: string | null}>} */
let state={}
const clothKeys=['cloth','garment']
const cancelled=()=>new DOMException('Companion connection cancelled.','AbortError')

/** @param {string} key */
export function companionEnabled(key){
  if(!web)return true
  return worker?!!state[key]?.available:!!client?.enabled(key)
}

/** @param {string} key */
export function companionBackend(key){
  return (worker?state[key]?.backend:client?.backend(key))??null
}

/**
 * @param {string} key
 * @param {{signal?: AbortSignal, interactive?: boolean, migration?: boolean}} [options]
 * @returns {Promise<boolean>}
 */
export function ensureCompanion(key,{signal,interactive=true,migration=false}={}){
  if(!web)return Promise.resolve(true)
  if(signal?.aborted)return Promise.resolve(false)
  if(worker)return ask({key,interactive},signal).then(Boolean,()=>false)
  if(!client)return Promise.resolve(false)
  return client.ensure(key,{signal,interactive,...(migration?{migration:true}:{})})
}

/** @param {AbortSignal} signal */
export async function mcpLauncher(signal){
  if(!web)return
  const ready=await ensureCompanion('mcp',{signal}).catch(()=>{
    throw Error('Could not reach Companion. Check that it is running and try again.')
  })
  signal.throwIfAborted()
  const launcher=currentCompanion()?.services.mcp
  if(!ready||!launcher?.available)throw Error(launcher?.reason||'MCP is off. Connect Companion and try again.')
  return launcher
}

/**
 * @param {string} key
 * @param {string} url
 * @param {RequestInit} [options]
 * @param {{interactive?: boolean}} [settings]
 * @returns {Promise<Response>}
 */
export async function localFetch(key,url,options={}, {interactive=true}={}){
  if(!web)return fetch(url,options)
  const {signal,...init}=options
  signal?.throwIfAborted()
  if(worker)return /** @type {Promise<Response>} */ (ask({key,url,init,interactive},signal??undefined))
  if(!await ensureCompanion(key,{signal:signal??undefined,interactive}))throw cancelled()
  signal?.throwIfAborted()
  if(!client)throw cancelled()
  return client.request(key,url,options)
}

// The preview worker can only ask its own window for cloth jobs. Transfer
// the progress stream back to the worker without buffering a whole bake.
const tag='humanoit-companion'
if(worker)self.addEventListener('message',event=>{
  if(event.data?.type!==tag)return
  event.stopImmediatePropagation()
  state=event.data.state
},true)

/**
 * @param {{key: string, url?: string, init?: RequestInit, interactive: boolean}} request
 * @param {AbortSignal} [signal]
 * @returns {Promise<any>}
 */
function ask(request,signal){
  return new Promise((resolve,reject)=>{
    const {port1,port2}=new MessageChannel()
    function close(){
      signal?.removeEventListener('abort',abort)
      port1.close()
    }
    function abort(){
      port1.postMessage('cancel')
      close()
      reject(cancelled())
    }
    signal?.addEventListener('abort',abort,{once:true})
    port1.onmessage=({data})=>{
      close()
      state=data.state
      if(data.error)return reject(data.cancelled?cancelled():Error(data.error))
      resolve(request.url?new Response(data.body,data.response):data.ok)
    }
    (/** @type {any} */ (self)).postMessage({type:tag,...request},[port2])
  })
}

/**
 * @param {Worker} target
 * @param {{interactive?: () => boolean, signal?: AbortSignal}} [options]
 */
export function attachCompanionWorker(target,{interactive=()=>true,signal}={}){
  if(!web||signal?.aborted)return
  const snapshot=()=>Object.fromEntries(clothKeys.map(key=>[key,{
    available:companionEnabled(key),backend:companionBackend(key)
  }]))
  const update=()=>target.postMessage({type:tag,state:snapshot()})
  update()
  window.addEventListener('humanoit-companion-changed',update,{signal})
  target.addEventListener('message',async event=>{
    if(event.data?.type!==tag)return
    event.stopImmediatePropagation()
    const [port]=event.ports
    const {key,url,init}=event.data
    const controller=new AbortController()
    port.onmessage=()=>controller.abort()
    const job=signal?AbortSignal.any([signal,controller.signal]):controller.signal
    const options={interactive:!!event.data.interactive&&interactive(),signal:job}
    try{
      if(!clothKeys.includes(key))throw cancelled()
      if(!url){
        const ok=await ensureCompanion(key,options)
        port.postMessage({ok,state:snapshot()})
      }else{
        const result=await localFetch(key,url,{...init,signal:job},options)
        const {status,body,headers}=result
        port.postMessage({state:snapshot(),body,response:{status,headers:[...headers]}},body?[body]:[])
      }
    }catch(e){
      const error=/** @type {Error} */ (e)
      port.postMessage({state:snapshot(),error:error.message,cancelled:error.name==='AbortError'})
    }finally{port.close()}
  },{capture:true,signal})
}
