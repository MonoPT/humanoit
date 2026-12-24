import {unzipSync, type Unzipped} from 'fflate'

export interface ProjectFileError extends Error {
  status: number
}

export type ArchiveDigest = (bytes: Uint8Array) => Promise<string>

const limit=256e6
const extensions=/\.(humanoit|ultrahuman|forma)$/i
const problem=(status:number,message:string):ProjectFileError=>Object.assign(Error(message),{status})
const conflict=():ProjectFileError=>problem(409,'The project changed on disk. Reopen it or save a copy with a different name.')
function filename(file:unknown,suffix:RegExp):file is string{
  return typeof file==='string'&&suffix.test(file)&&file.trim()===file&&!file.startsWith('.')&&
    !/[\x00-\x1f\x7f<>:"/\\|?*]/.test(file)&&new TextEncoder().encode(file).length<=255&&
    !/^(con|prn|aux|nul|com\d|lpt\d)\./i.test(file)
}
const valid=(file:unknown):file is string=>filename(file,extensions)
export const validAsset=(file:unknown):file is string=>filename(file,/\.(glb|obj)$/i)
export function validateGlb(file:unknown,bytes:unknown):asserts bytes is Uint8Array{
  if(!validAsset(file)||!file.toLowerCase().endsWith('.glb')||!(bytes instanceof Uint8Array)||bytes.byteLength<20)
    throw problem(400,'Choose a valid GLB export.')
  if(bytes.byteLength>limit)throw problem(413,'GLB exceeds the 256 MB limit. Reduce texture size.')
  const data=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  if(data.getUint32(0,true)!==0x46546c67||data.getUint32(4,true)!==2||
    data.getUint32(8,true)!==bytes.byteLength||data.getUint32(12,true)>bytes.byteLength-20||
    data.getUint32(16,true)!==0x4e4f534a)throw problem(400,'Incomplete GLB export.')
}

function thumbnail(bytes:Unzipped):Uint8Array|undefined{
  const jpg=bytes['thumbnail.jpg']
  if(jpg&&(jpg.length>512000||jpg[0]!==255||jpg[1]!==216))throw problem(400,'Invalid project thumbnail.')
  return jpg
}

interface ProjectManifest {
  preset?: unknown
  targets?: unknown
  faceLibraryHash?: unknown
  lipLibraryHash?: unknown
  wardrobeHash?: unknown
  attachments?: Record<string,{id?:unknown}>
}

// A failed or incomplete transfer must never replace a working project.
// Match the archive budgets and attachment checks in src/app/storage.js.
async function validate(bytes:Uint8Array,digest:ArchiveDigest):Promise<boolean>{
  try{
    const limits:Record<string,number>={'project.json':2.7e6,'faces.json':48e6,'wardrobe.json':32e6,'lips.json':25e6,'thumbnail.jpg':512000}
    let total=0
    const seen=new Set<string>()
    const files=unzipSync(bytes,{filter:({name,originalSize})=>{
      total+=originalSize
      if(seen.has(name)||seen.size>=256||total>350e6)throw Error()
      seen.add(name)
      if(Object.hasOwn(limits,name)){
        if(originalSize>limits[name])throw Error()
      }else if(!/^assets\/[0-9a-f]{64}$/.test(name))throw Error()
      return true
    }})
    const projectBytes=files['project.json']
    if(!projectBytes)throw Error()
    const doc=JSON.parse(new TextDecoder().decode(projectBytes)) as ProjectManifest
    if(!doc.preset&&!doc.targets)throw Error()
    const libraries=[['faces.json','faceLibraryHash'],['lips.json','lipLibraryHash'],['wardrobe.json','wardrobeHash']] as const
    for(const [file,key] of libraries){
      const entry=files[file]
      const expected=doc[key]
      if(entry||expected!==undefined){
        if(!entry||await digest(entry)!==expected)throw Error()
      }
    }
    for(const {id} of Object.values(doc.attachments||{})){
      if(typeof id!=='string'||!/^[0-9a-f]{64}$/.test(id))throw Error()
      const asset=files['assets/'+id]
      if(!asset||await digest(asset)!==id)throw Error()
    }
    return !!thumbnail(files)
  }catch{throw problem(400,'The project bundle is incomplete or invalid. Nothing was saved.')}
}

export {valid,validate,thumbnail,limit,extensions,problem,conflict}
