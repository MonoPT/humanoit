import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'

test('custom mesh worker receives package tables before the lazy solver loads',async t=>{
  let cleanupHooks=()=>{}
  if(process.env.VITEST){
    const {vi}=await import('vitest')
    vi.resetModules()
    vi.doMock('../../src/platform/host.js',()=>({web:true}))
    cleanupHooks=()=>{vi.doUnmock('../../src/platform/host.js');vi.resetModules()}
  }else{
    const hooks=registerHooks({load(url,context,next){
      if(url.endsWith('/platform/host.js'))return {format:'module',source:'export const web=true',shortCircuit:true}
      return next(url,context)
    }})
    cleanupHooks=()=>hooks.deregister()
  }
  globalThis.DedicatedWorkerGlobalScope=EventTarget
  globalThis.self=new EventTarget()
  t.after(()=>{
    cleanupHooks()
    delete globalThis.self
    delete globalThis.DedicatedWorkerGlobalScope
  })

  await import('../../src/conform/custom/worker.js')
  // attachPack sends this once, before the first solver request. Importing
  // the reader in the test any earlier would hide a missing listener.
  const tables={synthetic:true}
  self.dispatchEvent(new MessageEvent('message',{data:{type:'humanoit-pack-init',tables}}))
  const {workerPack}=await import('../../src/platform/pack-reader.js')
  assert.equal(await Promise.race([workerPack,'still pending']),tables)
})
