import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {importContent,libraryStore} from '../../services/content-store.ts'
import {contentItems} from '../../services/content-catalog.mjs'
import files from '../../services/pack-files.json' with {type:'json'}
import {accessoryFormat,accessoryPackage,parseAccessories} from '../../src/content/accessories.js'
import {accessoryLibrary,verifiedAccessories} from '../../src/content/accessory-library.js'
import {accessoryPresets,addAccessory,wearAccessorySet} from '../../src/clothing/atelier.js'
import {includedAccessories,surfaceFamily} from '../../src/clothing/definitions.js'
import {jewelryDesign} from '../../src/clothing/jewelry-design.js'
import {createGarment,duplicateGarment,normalizeWardrobe,packWardrobe,resetRegion} from '../../src/clothing/wardrobe.js'

function fixture(){
  return {format:accessoryFormat,id:'sample',version:1,title:'Sample',designs:[
    {id:'orbit',name:'Orbit',side:'both',digit:'ring',
      fit:{thickness:1.9,roundness:94,height:40,clearance:.24,scale:101,turn:17},
      finish:{color:'#e2ab81',metalness:.87,roughness:.24},
      bands:[{y:0,width:16}],paths:[{points:[[-36,0],[0,26],[36,0],[0,-26]],closed:true,width:6}]}
  ]}
}
function storage(){
  const map=new Map()
  return {get length(){return map.size},key:i=>[...map.keys()][i],getItem:k=>map.get(k),
    setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)}
}

test('a new accessory starts with the same silver tint as the included collection',()=>{
  const item=createGarment('accessory')
  assert.equal(item.regions.whole.material.color,'#edece9')
  for(const design of includedAccessories.designs)
    assert.equal(design.finish.color,item.regions.whole.material.color)
})

test('new package survives fresh sessions, version changes, duplication, removal and project reset',()=>{
  const store=storage(),library=accessoryLibrary(store),input=fixture()
  library.install(input)
  const pack=accessoryLibrary(store).active().find(p=>p.id===input.id)
  assert.equal(pack.version,1)
  const state={look:{}}
  const item=addAccessory(state,accessoryPresets(pack)[0])
  assert.equal(item.type,'accessory')
  assert.equal(surfaceFamily(item),'jewelry')
  assert.equal(item.regions.whole.material.color,'#e2ab81')
  const mesh=jewelryDesign(item.accessory.design)
  assert.ok(mesh.points.length>4096&&mesh.points.flat().every(Number.isFinite))
  assert.ok(mesh.faces.every(i=>i>=0&&i<mesh.points.length))
  const copy=duplicateGarment(state.wardrobe)
  copy.digit='bigtoe'
  copy.regions.whole.fit.roundness=10
  input.version++
  input.designs[0].bands.push({y:34,width:10})
  input.designs[0].fit.roundness=75
  const next=library.install(input)
  wearAccessorySet(state,next)
  assert.equal(state.wardrobe.items[0].accessory.design.bands.length,2)
  assert.equal(item.accessory.design.bands.length,1)
  const saved=JSON.stringify(packWardrobe(state.wardrobe))
  library.remove(input.id)
  library.showIncluded(false)
  assert.deepEqual(accessoryLibrary(store).active(),[])
  const restored=normalizeWardrobe(JSON.parse(saved))
  assert.deepEqual(restored,state.wardrobe)
  resetRegion(restored.items[1])
  assert.equal(restored.items[1].regions.whole.fit.roundness,94)
  assert.equal(restored.items[1].digit,'bigtoe')
  library.showIncluded(true)
  assert.deepEqual(library.active(),[includedAccessories])
})

test('untrusted packages cannot add executable fields, invalid shapes or excessive mesh work',()=>{
  for(const change of [
    d=>d.script='untrusted',d=>d.paths[0].points[1]=[-36,0],d=>d.digit='constructor',
    d=>d.fit.roundness=101,d=>d.finish.color='url(unsupported)',d=>d.bands[0].width=0,
    d=>d.paths[0].points[0][0]=Infinity,d=>d.bands=Array(8).fill({y:0,width:2}),
    d=>d.paths=Array(16).fill({points:[[-260,0],[260,0]],width:3})
  ]){
    const doc=fixture()
    change(doc.designs[0])
    assert.throws(()=>accessoryPackage(doc),/Invalid accessory/)
    const {id:packageId,version,designs:[design]}=doc
    assert.throws(()=>createGarment('accessory',{accessory:{packageId,version,design}}),/Invalid accessory/)
  }
  const doc=fixture()
  doc.designs.push(doc.designs[0])
  assert.throws(()=>accessoryPackage(doc),/Duplicate design/)
  assert.throws(()=>parseAccessories(' '.repeat(131073)),/128 KB/)
  assert.throws(()=>normalizeWardrobe({version:1,items:[{id:'empty',type:'accessory'}]}),/Invalid accessory/)
})

test('failed installs and corrupt storage cannot replace valid recipes',()=>{
  const store=storage(),library=accessoryLibrary(store),pack=library.install(fixture())
  assert.throws(()=>library.install({...includedAccessories,title:'Spoof'}),/catalog/)
  assert.throws(()=>library.install(fixture()),/Already installed/)
  assert.throws(()=>library.install({...fixture(),version:2,designs:[]}),/Invalid accessory/)
  const other=library.install({...fixture(),id:'other'})
  store.setItem(store.key(0),'invalid')
  assert.equal(library.list().filter(r=>r.error).length,1)
  assert.deepEqual(library.active(),[includedAccessories,other])
  assert.equal(library.install(pack).id,pack.id)
})

test('the Silver jewelry manifest and package match Companion pins and reject tampering',async t=>{
  const pack=includedAccessories
  const root=await mkdtemp(join(tmpdir(),'humanoit-accessories-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const item=contentItems.find(i=>i.id===pack.id)
  assert.equal(item.kind,'accessories')
  const bytes=Buffer.from(JSON.stringify(pack))
  const store=libraryStore({root,pack:root})
  await assert.rejects(store.check(item.revision))
  await importContent(item,root,()=>bytes)
  assert.equal(await store.check(item.revision),bytes.length)
  const installed=await store.get(item.revision,0)
  assert.deepEqual(await verifiedAccessories(item,installed),pack)
  const broken=Buffer.from(bytes)
  broken[4]^=1
  await assert.rejects(verifiedAccessories(item,broken),/verification/)
  await assert.rejects(verifiedAccessories({...item,version:2},bytes),/catalog/)
  await writeFile(join(root,'Library',files[item.keys[0]].sha256),broken)
  await assert.rejects(store.check(item.revision))
})
