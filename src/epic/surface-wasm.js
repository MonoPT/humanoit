import {createMorphBlend} from '../../wasm-modules/morph.mjs'

let pending,compiled

export function preloadSurfaceWasm(){
  if(!import.meta.env?.HUMANOIT_WASM||typeof document==='undefined'||!globalThis.WebAssembly)return
  const url=(import.meta.env?.BASE_URL||'./')+'wasm/humanoit_wasm_geometry.wasm'
  pending??=fetch(url,{mode:'same-origin',redirect:'error'}).then(async response=>{
    if(response.ok)compiled=await WebAssembly.compile(await response.arrayBuffer())
  }).catch(()=>{})
  return pending
}

export function canBlendSurface(base,delta){
  // Smaller meshes have little to gain once normal recomputation is included.
  return base instanceof Float32Array&&delta instanceof Float32Array&&
    base.length>=3*30_000&&base.length===delta.length
}

export function fixedSurfaceBlend(base,delta){
  if(!compiled||!canBlendSurface(base,delta))return
  try{
    const blend=createMorphBlend(new WebAssembly.Instance(compiled),base.length)
    blend.setInputs(base,delta)
    return blend.apply
  }catch{
    return undefined
  }
}
