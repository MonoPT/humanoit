import {characterBase,requiredKeys} from '../../../services/character-catalog.mjs'
import {expectedHash,fileRoute,packageBase} from '../../../services/package-catalog.mjs'
import files from '../../../services/pack-files.json' with {type:'json'}
import {companion} from './companion.js'
import {workspaceLibrary} from '../library-sync.ts'
import {requestContentFile} from '../content.js'
import {contentFiles} from '../../../services/content-catalog.mjs'

// The active workspace tab owns the grant. The worker can request only
// catalogued, read-only files. It never receives a token or an arbitrary URL.
export async function nativeFiles(report){
  report?.('Checking Companion compatibility…')
  if(!await companion.ensure('packages',{startup:true,report}))return
  report?.('Checking local packages…')
  const [result,check]=await Promise.all([packageBase,characterBase].map(route=>companion.request('packages',route,{})))
  const known=key=>Object.hasOwn(files,key)
  if(result.ok&&check.status===404)return workspaceLibrary((await result.json()).present.filter(known))
  if(!result.ok||!check.ok)throw Error('Update Companion to read local packages.')
  // The full inventory includes optional files. Require a verified hash for
  // every startup file so same-size corruption offers setup before boot.
  const verified=new Set((await check.json()).present)
  return workspaceLibrary((await result.json()).present.filter(key=>known(key)&&(!requiredKeys.includes(key)||verified.has(key))))
}
export function packClientId(){
  const {port1,port2}=new MessageChannel()
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{
      port1.close()
      reject(Error('Close other editor tabs and reload to update the workspace service.'))
    },5000)
    port1.onmessage=event=>{clearTimeout(timer);port1.close();resolve(event.data)}
    navigator.serviceWorker.controller.postMessage('humanoit-pack-client',[port2])
  })
}
export function servePack(sw){
  const queue=[],tables=new Map()
  const clear=()=>tables.clear()
  window.addEventListener('humanoit-companion-disconnected',clear)
  const lifetime=new AbortController()
  const {signal}=lifetime
  companion.monitor(signal)
  let active=0
  async function consume(){
    if(active>=4||!queue.length)return
    active++
    const {key,resolve,reject}=queue.shift()
    try{
      if(!companion.connected)throw Error()
      if(!companion.enabled('packages'))await companion.checkNative(signal,['packages'])
      let bytes=tables.get(key)?.slice(0)
      if(!bytes){
        const res=contentFiles.has(key)?await requestContentFile(key,signal):
          await companion.request('packages',fileRoute(key),{signal})
        if(!res.ok)throw Error()
        bytes=await res.arrayBuffer()
        if(!expectedHash(files[key],bytes.byteLength)||!companion.connected)throw Error()
        // Dedicated workers synchronously request the same immutable tables.
        // The worker still checks every digest. Cache only during this grant.
        if(key.startsWith('Tables/')||key.endsWith('.txt')||key.endsWith('.json'))tables.set(key,bytes.slice(0))
      }
      resolve(bytes)
    }catch{reject(Error('Character file unavailable.'))}
    finally{active--;consume()}
  }
  function read(key){
    return new Promise((resolve,reject)=>{
      if(!Object.hasOwn(files,key)||signal.aborted)throw Error('Unavailable package file.')
      queue.push({key,resolve,reject})
      consume()
    })
  }
  function onRequest(event){
    if(event.source!==navigator.serviceWorker.controller||event.data?.type!=='humanoit-pack-file')return
    const [port]=event.ports,key=event.data.key
    if(!port||!Object.hasOwn(files,key))return
    read(key).then(bytes=>port.postMessage(bytes,[bytes]),()=>port.postMessage(null)).finally(()=>port.close())
  }
  sw?.addEventListener('message',onRequest)
  return {read,release(){
    lifetime.abort()
    clear()
    window.removeEventListener('humanoit-companion-disconnected',clear)
    sw?.removeEventListener('message',onRequest)
  }}
}
