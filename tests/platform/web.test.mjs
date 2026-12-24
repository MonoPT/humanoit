import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {parse} from 'acorn'
import {strToU8,zipSync} from 'fflate'
import {browserProjects} from '../../src/platform/web/projects.js'
import {privateRoute,packResponse} from '../../src/platform/web/pack.js'
import {parseTable} from '../../src/platform/table.ts'
import runtime from '../../services/epic-runtime.json' with {type:'json'}

test('the static allowlist excludes private data and credential paths',async()=>{
  const assets=(await readFile('services/web-assets.txt','utf8')).trim().split(/\r?\n/)
  for(const name of assets){
    assert(!privateRoute(name),name)
    assert(!/\.humanoit|\.json|^\.|private|credentials/i.test(name),name)
  }
  assert(assets.includes('licenses/index.html'))
  assert(runtime.every(privateRoute))
})

test('the worker resolves only listed pack files and never executes table code',async()=>{
  const paths=[]
  const root={
    getDirectoryHandle(dir){paths.push(dir);return root},
    getFileHandle(name){paths.push(name);return {getFile:()=>new Blob(['data'])}}
  }
  for(const path of ['api/humanoit/keys','api/humanoit/projects','epic/unknown.bin','epic/../secret','Tables/rig/mapping.json','api/humanoit/body-detail/99']){
    assert.equal((await packResponse(root,path)).status,404)
  }
  assert.deepEqual(paths,[])
  await assert.rejects(packResponse(root,'epic/form-v1.bin'),/size/)
  assert.deepEqual(paths,['Runtime','epic','form-v1.bin'])
  assert.match((await packResponse(root,'unknown')).headers.get('Cache-Control'),/no-store/)
  assert.deepEqual(parseTable('table.js','export const x=Object.freeze({test:[1,-2,false]})'),{x:{test:[1,-2,false]}})
  for(const input of ['export const x=fetch("test")','export const y=Object[freeze](7)','export const x=()=>1','alert(1)'])
    assert.throws(()=>parseTable('table.js',input))
})

function folder(){
  const files=new Map()
  return {
    name:'Projects',files,
    queryPermission:async()=>'prompt',requestPermission:async()=>'denied',
    async *values(){for(const key of files.keys())yield await this.getFileHandle(key)},
    async getFileHandle(name,{create}={}){
      if(!files.has(name)){
        if(!create)throw new DOMException('missing','NotFoundError')
        files.set(name,new Uint8Array())
      }
      return {
        name,kind:'file',
        getFile:async()=>new File([files.get(name)],name),
        async createWritable({mode}){
          assert.equal(mode,'exclusive')
          let staged
          return {write:async bytes=>{staged=bytes},abort:async()=>{},close:async()=>{files.set(name,staged)}}
        }
      }
    }
  }
}
const project=name=>zipSync({'project.json':strToU8(JSON.stringify({name,preset:'asian'}))})
test('browser store preserves existing files, verifies bundles and detects external edits',async()=>{
  const dir=folder(),store=browserProjects(dir,'workspace'),file='Design.humanoit'
  await assert.rejects(store.authorize(),/Allow read/)
  const original=project('first'),next=project('second')
  for(const name of ['../bad.humanoit','foo.forma','bad/name.humanoit','.hidden.humanoit','x.txt']){
    await assert.rejects(store.save(name,next),{status:400})
  }
  await assert.rejects(store.save(file,zipSync({'project.json':strToU8('{"preset":"asian","wardrobeHash":"broken"}')})),{status:400})
  assert.equal(dir.files.size,0)
  const saved=await store.save(file,original)
  assert.deepEqual((await store.read(file)).bytes,original)
  await assert.rejects(store.save(file,next),{status:409})
  const other=project('other')
  dir.files.set(file,other)
  await assert.rejects(store.save(file,next,saved.version),{status:409})
  assert.deepEqual(dir.files.get(file),other)
  const {version}=await store.read(file)
  const updated=await store.save(file,next,version)
  assert.notEqual(updated.version,version)
  assert.deepEqual(dir.files.get(file),next)
  dir.files.set('Old.forma',original)
  dir.files.set('private.txt',original)
  assert.deepEqual((await store.list()).map(r=>r.name),['Design','Old'])
  dir.files.delete(file)
  await assert.rejects(store.save(file,original,updated.version),{status:409})
  assert(!dir.files.has(file))
})

test('browser GLB writes preserve existing files and validate before creating',async()=>{
  const dir=folder(),store=browserProjects(dir,'workspace')
  const bytes=strToU8('glTF\x02\0\0\0\x18\0\0\0\x04\0\0\0JSON{}  ')
  await assert.rejects(store.saveGlb('../Design.glb',bytes),{status:400})
  await assert.rejects(store.saveGlb('Design.glb',bytes.slice(0,20)),{status:400})
  assert.equal(dir.files.size,0)
  await assert.rejects(store.saveGlb('Design.glb',bytes,AbortSignal.abort()),{name:'AbortError'})
  assert.equal(dir.files.size,0)
  assert.equal((await store.saveGlb('Design.glb',bytes)).file,'Design.glb')
  await assert.rejects(store.saveGlb('Design.glb',bytes),{status:409})
  assert.deepEqual(dir.files.get('Design.glb'),bytes)
  assert.deepEqual(await store.list(),[])
})

test('the web Dockerfile context includes every static module imported by deploy/web.mjs',async()=>{
  const ignore=(await readFile('deploy/Dockerfile.web.dockerignore','utf8')).trim().split(/\r?\n/)
  const allowed=new Set(ignore.filter(line=>line.startsWith('!')).map(line=>line.slice(1)))
  const seen=new Set(['deploy/web.mjs'])
  for(const file of seen){
    const program=parse(await readFile(file,'utf8'),{ecmaVersion:'latest',sourceType:'module'})
    for(const node of program.body){
      if(!['ImportDeclaration','ExportNamedDeclaration','ExportAllDeclaration'].includes(node.type))continue
      const spec=node.source?.value
      if(!spec?.startsWith('.'))continue
      seen.add(new URL(spec,new URL('file:///'+file)).pathname.slice(1))
    }
  }
  for(const file of seen)assert(allowed.has(file),file+' missing from deploy/Dockerfile.web.dockerignore')
})
