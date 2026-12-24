import runtime from '../../../services/epic-runtime.json' with {type:'json'}
import tables from '../../../services/epic-tables.json' with {type:'json'}
import sources from '../../../services/body-sources.json' with {type:'json'}
import files from '../../../services/pack-files.json' with {type:'json'}
import {expectedHash,matchesHash,addonPaths,entries,atlasKey,contactKey,textileKeys} from '../../../services/package-catalog.mjs'
import {parseTable} from '../table.ts'
import {packBodyDetail} from '../body-detail.js'
import {digest} from './projects.js'

const allowed=new Set(runtime)
const mime={png:'image/png',jpg:'image/jpeg',webp:'image/webp'}
const detail=new Map(sources.textures.map((_,i)=>['api/humanoit/body-detail/'+i,i]))
detail.set('api/humanoit/body-detail',2)
const headers={'Cache-Control':'private, no-store','Cross-Origin-Resource-Policy':'same-origin','X-Content-Type-Options':'nosniff'}
const binary=(bytes,type='application/octet-stream')=>new Response(bytes,{headers:{...headers,'Content-Type':type}})
export const privateRoute=path=>allowed.has(path)||addonPaths.has(path)||/^(api|epic|dna|head|motion|posing|presets)\//.test(path)

async function file(root,path){
  if(!Object.hasOwn(files,path))throw Error('Unknown package file.')
  if(root.read)return root.read(path)
  const parts=path.split('/'),name=parts.pop()
  for(const dir of parts)root=await root.getDirectoryHandle(dir)
  return (await root.getFileHandle(name)).getFile()
}
export async function folderFiles(root){
  const found=await Promise.all(entries.map(async([key,item])=>{
    try{if(expectedHash(item,(await file(root,key)).size))return key}catch{}
  }))
  return found.filter(Boolean)
}
async function checked(root,key){
  const input=await file(root,key)
  const record=files[key]
  if(!expectedHash(record,input.size))throw Error('Unexpected package size.')
  const bytes=await input.arrayBuffer()
  if(input.size!==bytes.byteLength||!matchesHash(record,bytes.byteLength,await digest(bytes)))throw Error('Unexpected package file.')
  return bytes
}
export async function packResponse(root,path){
  if(allowed.has(path)||addonPaths.has(path)){
    const bytes=await checked(root,addonPaths.get(path)??'Runtime/'+path)
    return binary(bytes,mime[path.split('.').pop()])
  }
  if(path==='api/humanoit/epic-tables'){
    const text=async key=>new TextDecoder().decode(await checked(root,key))
    const data=Object.fromEntries(await Promise.all(tables.map(async key=>[key,parseTable(key,await text('Tables/'+key))])))
    for(const key of [atlasKey,contactKey]){
      try{data[key]=await text(key)}catch{/* Optional geometry and fabric data. */}
    }
    const present=textileKeys.filter(key=>root.present?.includes(key))
    if(present.length)data.textiles=present
    return Response.json(data,{headers})
  }
  if(path==='api/humanoit/athletic-body')
    return binary(await checked(root,'BodySources/Athletic.body'))
  if(detail.has(path)){
    const i=detail.get(path)
    const bytes=await checked(root,'Skin/surface-'+i+'-2048.bin')
    const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
    return binary(packBodyDetail(new Uint8Array(await new Response(stream).arrayBuffer()),2048))
  }
  return new Response('Unavailable in the web editor',{status:404,headers})
}
