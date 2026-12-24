// Offline import of licensed UV layout, rig metadata and other non-parameter
// fields. No installed archive is written or required by the direct readers.
import {readFile,writeFile,realpath,mkdtemp,rename,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {deserialize} from 'node:v8'
import {gunzipSync,gzipSync} from 'node:zlib'
import assert from 'node:assert/strict'
import inventory from '../../services/pack-files.json' with {type:'json'}
import {bindingKey} from '../../services/content-catalog.mjs'
import {readMountedFile,validate} from '../../services/package-store.mjs'
import {parseTable} from '../../src/platform/table.ts'
import {loadPoseSkin} from '../../src/posing/skin.js'
import {readFaceFitModel} from '../../src/conform/face-fit-model.js'
import {readArray,decodeComponent} from '../../src/character/arrays.js'
import {HEAD} from '../../src/head/archive.js'
import {prepareAtlas,restoreAtlas} from './atlas.mjs'
import {encodeOrder,decodeOrder} from './order.mjs'
import {authoredMask,maskNames} from '../../src/portrait/mask-source.js'
import {triangulate} from '../../src/character/surface.js'
import {transferPlan} from './transfer.mjs'
import {nativeSurface,nativeTiles} from './native-surface.mjs'
import {assemble} from './topology.mjs'
import {directory,components} from './profile.mjs'

process.umask(0o077)
const input=join(directory,'parameters')
assert.equal(await realpath(input),input)
const checks=new Map((await readFile(join(input,'checksums.txt'),'utf8')).trim().split('\n').map(s=>s.split('  ').reverse()))
const record=bytes=>({bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')})
const files={}
const types=new Map([[Float32Array,'f4'],[Uint32Array,'u4'],[Uint16Array,'u2'],[Int16Array,'i2'],[Uint8Array,'u1']])
const stage=await mkdtemp(join(directory,'.support-'))

// Compare oriented faces and physical diagonals before using any ordering
// information. Rotating the start by one swaps the two diagonal labels.
function canonicalFaces({quads,diagonal}){
  return Array.from(diagonal,(flip,i)=>{
    const q=Array.from(quads.subarray(i*4,i*4+4))
    const k=q.indexOf(Math.min(...q))
    return [...q.slice(k),...q.slice(0,k),flip^(k%2)].join(',')
  }).sort()
}

// Derive seam mapping and center coordinates before using traversal hints.
function checkSurface(source,reference){
  const atlas=prepareAtlas(source,HEAD)
  const {uv,baseIndex,parents}=restoreAtlas(source.base,atlas)
  for(const [field,actual] of Object.entries({uv,baseIndex})){
    assert.equal(actual.length,source[field].length)
    const bad=actual.findIndex((value,i)=>!Object.is(value,source[field][i]))
    assert.equal(bad,-1,'Reconstructed '+field+' differs at '+bad)
  }
  const input={base:source.base,baseIndex}
  const canonical=canonicalFaces(assemble(input,parents))
  const expected=canonicalFaces(reference)
  assert.equal(canonical.length,expected.length)
  for(const [i,face] of canonical.entries())assert.equal(face,expected[i],'Surface mismatch at sorted face '+i)
  const starts=new Uint8Array(parents.length)
  let offset=0
  for(const [id,{corners}] of parents.entries()){
    const first=corners.indexOf(reference.quads[offset])
    assert.ok(first>=0,'Unmatched parent '+id)
    starts[id]=first
    offset+=4*corners.length
  }
  const order=encodeOrder(parents,baseIndex,HEAD,starts)
  const decoded=decodeOrder(parents,baseIndex,HEAD,order)
  assert.deepEqual(decoded,starts)
  const {quads,diagonal,counts}=assemble(input,parents,decoded)
  for(const [field,actual] of Object.entries({quads,diagonal})){
    assert.equal(actual.length,reference[field].length)
    const bad=actual.findIndex((value,i)=>value!==reference[field][i])
    assert.equal(bad,-1,'Reconstructed '+field+' differ at '+bad)
  }
  console.log('Checked surface',counts,'order bytes',order.length,'UV exceptions',atlas.exceptions.length)
  const blocks=[]
  for(const region of [parents.filter(p=>baseIndex[p.center]<HEAD),parents.filter(p=>baseIndex[p.center]>=HEAD)]){
    const end=blocks.length?id=>id>=HEAD:id=>id<HEAD
    for(const key of ['corners','mids','center']){
      blocks.push(new Set(region.flatMap(p=>p[key]).map(i=>baseIndex[i]).filter(end)).size)
    }
  }
  const geometry={blocks:Uint32Array.from(blocks),traversal:order}
  const native=nativeSurface({base:source.base,...geometry})
  assert.deepEqual(native.quads,quads.map(i=>baseIndex[i]))
  assert.deepEqual(native.diagonal,diagonal)
  return {atlas,geometry,native}
}

// This optional four-channel library field uses a magnified toe region
// and a second crop at the ankle. Apply its transform after interpolation.
async function writeFootMap(source,reference,native,body){
  let data
  try{data=await readMountedFile('Addons/footsie2-profile/complexion.bin')}
  catch(e){
    if(e.code!=='ENOENT')throw e
    console.log('Skipping unavailable fitted foot profile')
    return
  }
  // Earlier local studies index the original UV splits. Convert that
  // binding once using the existing Library converter and pinned digest.
  try{await readMountedFile(bindingKey)}
  catch(error){
    if(error.code!=='ENOENT')throw error
    const {makeFootBinding}=await import('../foot-binding.mjs')
    const binding=validate(await makeFootBinding(),inventory[bindingKey])
    files['binding.json']=record(binding)
    await writeFile(join(stage,'binding.json'),binding,{flag:'wx'})
  }
  const ids=triangulate(reference.quads,reference.diagonal).subarray(native.headEnd)
  const old=[],next=[]
  for(let i=0;i<ids.length;i+=3){
    if(!ids.subarray(i,i+3).some(j=>source.base[source.baseIndex[j]*3+1]<21))continue
    for(let j=i;j<i+3;j++){old.push(ids[j]);next.push(body.indices[j])}
  }
  const uv=source.uv.map((x,i)=>i%2?x:x-1)
  function footCrop(x,y){
    const v=1-y
    return v<1/3?[Math.min(1,Math.max(0,.5+3*(x-.5))),2.5*v]:[x,.75+.75*(v-1/3)]
  }
  const transfer=transferPlan({uv,indices:old},{uv:body.uv,indices:next},2048,2,footCrop)
  const pixels=transfer({size:1024,channels:4,data},128).data
  assert.ok(pixels.some(x=>x!==128),'Empty foot complexion')
  const bytes=gzipSync(pixels,{level:2})
  files['foot.gz']=record(bytes)
  await writeFile(join(stage,'foot.gz'),bytes,{flag:'wx'})
  console.log('Transferred foot complexion',bytes.length)
}

async function writeMasks(source,reference,native){
  const {face,body}=nativeTiles(native)
  await writeFootMap(source,reference,native,body)
  const ids=triangulate(reference.quads,reference.diagonal).subarray(0,native.headEnd)
  const convert=transferPlan({uv:source.uv,indices:ids},face,2048)
  for(const id of maskNames){
    const {channels,data}=convert(await authoredMask(id))
    assert.ok(data.some(x=>x>0),'Empty makeup mask '+id)
    const bytes=gzipSync(Buffer.concat([Buffer.from([channels]),data]),{level:2})
    const file='makeup-'+id+'.gz'
    files[file]=record(bytes)
    await writeFile(join(stage,file),bytes,{flag:'wx'})
  }
  console.log('Transferred makeup masks',maskNames.length)
  // Existing oral shading is a binary material selection. Convert its
  // recessed cheek islands once, keeping only the selected face numbers.
  const lining=[]
  for(let i=0;i<ids.length;i+=3){
    const face=ids.subarray(i,i+3)
    if(face.every(j=>Math.abs(source.uv[2*j]-.5)>.22&&source.uv[2*j+1]>.84)&&
       face.some(j=>{
         const k=3*source.baseIndex[j]
         return Math.abs(source.base[k])<5&&Math.abs(source.base[k+1]-153.5)<5&&source.base[k+2]<12
       }))lining.push(i/3)
  }
  assert.ok(lining.length&&ids.length/3<=65536)
  return Uint16Array.from(lining)
}

async function writeSupport(id,bytes,retained,meta={},parameters={}){
  const support={},chunks=[]
  let offset=0
  for(const [name,value] of Object.entries(retained)){
    const type=types.get(value.constructor)
    assert.ok(type,name)
    support[name]=[type,offset,value.length]
    chunks.push(Buffer.from(value.buffer,value.byteOffset,value.byteLength))
    const pad=(8-value.byteLength%8)%8
    chunks.push(Buffer.alloc(pad))
    offset+=value.byteLength+pad
  }
  const json=Buffer.from(JSON.stringify({version:1,id,size:bytes.length,meta,parameters,support}))
  const header=Buffer.alloc(Math.ceil((4+json.length)/8)*8)
  header.writeUInt32LE(json.length)
  json.copy(header,4)
  const extra=Buffer.concat([header,...chunks])
  decodeComponent(id,bytes,extra)
  files[id+'.hcs']=record(extra)
  await writeFile(join(stage,id+'.hcs'),extra,{flag:'wx'})
  console.log(id,bytes.length,'support',extra.length)
}

async function prepare(key,name){
  const id=name.split('.')[0],file=join(input,name)
  assert.equal(await realpath(file),file)
  const bytes=await readFile(file)
  files[name]=record(bytes)
  assert.equal(files[name].sha256,checks.get(name))
  const parameters={},retained={}
  let meta={},cursor=0
  function retain(name,value){retained[name]=value}
  // Locate each contiguous numeric span once. Browsers read the unchanged
  // bytes by range and never execute a native object deserializer.
  function index(field,value){
    const data=Buffer.from(value.buffer,value.byteOffset,value.byteLength)
    const start=bytes.indexOf(data,cursor)
    assert.ok(start>=cursor&&start-cursor<256,field)
    cursor=start+data.length
    if(field)parameters[field]=[types.get(value.constructor),start,value.length]
  }
  if(id==='body'||id==='face'){
    const raw=gunzipSync(await readMountedFile(key))
    const size=raw.readUInt32LE(4)
    meta=JSON.parse(raw.toString('utf8',8,8+size))
    const arrays=meta.arrays??meta.tables
    delete meta.arrays
    delete meta.tables
    const payload=raw.subarray(8+Math.ceil(size/4)*4)
    const omit=new Set()
    if(id==='body'){
      const {base,bind,geometry:g,matrix,global}=deserialize(bytes)
      const get=key=>readArray(payload,arrays[key])
      const input={base,uv:get('uv'),baseIndex:get('baseIndex')}
      const reference={quads:get('quads'),diagonal:get('diagonal')}
      const {atlas,geometry,native}=checkSurface(input,reference)
      for(const [key,values] of Object.entries(geometry))retain(key,values)
      if(process.env.HUMANOIT_NATIVE_ONLY==='1')retain('liningFaces',await writeMasks(input,reference,native))
      else await writeSupport('atlas',Buffer.alloc(0),atlas)
      omit.add('uv')
      omit.add('baseIndex')
      omit.add('quads')
      omit.add('diagonal')
      const fields={base,jointBase:bind,basisOffsets:g.starts,basisIds:g.channels,basis:g.vectors,jointBasis:matrix,globalBasis:global}
      for(const [field,value] of Object.entries(fields)){
        index(field,value)
        omit.add(field)
      }
    }else{
      for(const p of meta.patches)for(const suffix of ['Ids','Weights','Pca','PcaScale'])omit.add(p.id+suffix)
      // Legacy packs also contain a retired crown library and atlas. The
      // oral cavity still needs teethFaces and toothUV for jaw movement.
      for(const field of ['toothModes','toothModesScale','teethAtlasFaces','teethAtlasVertex','teethAtlasUV'])omit.add(field)
    }
    for(const [field,range] of Object.entries(arrays))if(!omit.has(field))retain(field,readArray(payload,range))
  }else if(id==='fitting'){
    const {mean,mask,patches}=await readFaceFitModel()
    meta.patches=patches.map(({id,modes})=>({id,modes}))
    retain('mean',mean)
    retain('mask',mask)
  }else if(id==='skinning'){
    const {offsets,jointIds}=await loadPoseSkin()
    retain('offsets',offsets)
    retain('jointIds',jointIds)
    assert.equal(bytes.length,jointIds.length*16*4)
    parameters.coefficients=['f4',0,bytes.length/4]
  }else if(id==='pose'){
    const {packed,drivers,twists,count}=parseTable(key,(await readMountedFile(key)).toString())
    const raw=gunzipSync(Buffer.from(packed,'base64'))
    meta={drivers,twists,count}
    retain('rows',readArray(raw,['u2',0,count]))
    retain('columns',readArray(raw,['u2',count*2,count]))
    assert.equal(bytes.length,count*16*4)
    parameters.basis=['f4',0,bytes.length/4]
  }
  if(id==='face'||id==='fitting'){
    const {zones}=deserialize(bytes)
    assert.equal(zones.length,meta.patches.length)
    for(const [i,z] of zones.entries()){
      const prefix=meta.patches[i].id
      index(prefix+'Ids',z.indices)
      index(prefix+'Weights',z.gains)
      index(null,z.anchor)
      index(prefix+'Pca',z.slopes)
      index(id==='face'?prefix+'PcaScale':null,z.steps)
    }
  }
  if(name.endsWith('.v8'))assert.ok(bytes.length-cursor<32)
  await writeSupport(id,bytes,retained,meta,parameters)
}

try{
  for(const [key,name] of components)await prepare(key,name)
  await writeFile(join(stage,'index.json'),JSON.stringify({version:1,files},null,2)+'\n',{flag:'wx'})
  await rename(stage,join(directory,'support'))
}catch(error){
  await rm(stage,{recursive:true})
  throw error
}
