import test from 'node:test'
import assert from 'node:assert/strict'
import {underLayer} from '../../src/clothing/definitions.js'
import {meshPattern} from '../../src/clothing/pattern.js'
import {createGarment,normalizeWardrobe,packWardrobe,resetRegion,setBaseCoverage} from '../../src/clothing/wardrobe.js'
import {motionOutfit} from '../../src/motion/preview-outfit.js'
import {commands} from '../../src/automation/outfit-protocol.ts'
import {outfit,run} from '../../src/automation/outfit.js'
import {baseColor,previewLayers,studioTint} from '../../src/studio/base-layer.js'

test('zero Studio opacity hides both painted sections without editing the outfit',t=>{
  const initial=studioTint
  t.after(()=>previewLayers(initial,baseColor))
  const ctx={s:{look:{clothing:true},wardrobe:{items:[createGarment('sandShorts')]}}}
  const before=outfit(ctx)
  assert.deepEqual(before.studioBase,{top:true,bottom:false})
  previewLayers({...initial,opacity:0},baseColor)
  assert.deepEqual(outfit(ctx),{...before,studioBase:{top:false,bottom:false}})
  previewLayers({...initial,opacity:1},baseColor)
  assert.deepEqual(outfit(ctx),before)
})

function neckline(){
  const points=[[-200,0],[-90,0],[0,180],[90,0],[200,0],[200,540],[-200,540]].map(([x,y])=>({x,y}))
  return {kind:'custom',panels:[{id:'front',points}],seams:[],pins:[]}
}

test('a V-neck can replace the painted top without filling the opening or changing the cloth solve',()=>{
  const item=createGarment('custom',{pattern:neckline()})
  const original=structuredClone(item)
  const {rest,indices}=meshPattern(item.pattern,{item})
  // The 400 x 540 mm panel must exclude the triangular 180 x 180 mm neckline.
  let area=0
  for(let i=0;i<indices.length;i+=3){
    const a=indices[i]*2,b=indices[i+1]*2,c=indices[i+2]*2
    area+=Math.abs((rest[b]-rest[a])*(rest[c+1]-rest[a+1])-(rest[c]-rest[a])*(rest[b+1]-rest[a+1]))/2
  }
  assert.ok(Math.abs(area-(.4*.54-.18*.18/2))<1e-6)
  const look={clothing:true,stockings:41}
  assert.equal(underLayer(look,[item]),look)
  setBaseCoverage(item,'top')
  const rendered=underLayer(look,[item])
  assert.deepEqual(rendered,{...look,meshTop:true,meshShorts:false,fittedStockings:false})
  for(const template of ['Standing','Sitting','Take','Footsie'])
    assert.deepEqual(motionOutfit([item],template),motionOutfit([original],template))
  assert.deepEqual(item,{...original,baseCoverage:'top'})
  item.visible=false
  assert.ok(!underLayer(rendered,[item]).meshTop)
  item.visible=true
  assert.ok(!underLayer({...rendered,clothing:false},[item]).meshTop)
  assert.equal(underLayer(look,[item,createGarment('sandShorts')]).meshShorts,true)
  assert.deepEqual(look,{clothing:true,stockings:41})
})

test('legacy blocks do not infer coverage and invalid overrides cannot hide the Studio base',()=>{
  const look={clothing:true}
  for(const type of ['custom','dress','shirt','skirt']){
    const item=createGarment(type,{name:'Full dress'})
    const packed=packWardrobe({items:[item],selected:item.id})
    assert.ok(!Object.hasOwn(packed.items[0],'baseCoverage'))
    assert.equal(underLayer(look,normalizeWardrobe(packed).items),look)
    for(const bad of ['meshTop','__proto__',false,1,['top']]){
      assert.throws(()=>createGarment(type,{baseCoverage:bad}),/base coverage/)
    }
    setBaseCoverage(item,'bottom')
    resetRegion(item,'front')
    assert.equal(underLayer(look,[item]).meshShorts,true)
    resetRegion(item,'whole')
    assert.deepEqual(underLayer(look,[item]),look)
  }
  assert.throws(()=>createGarment('ribbon',{baseCoverage:'both'}),/base coverage/)
  const corrupted={...createGarment('dress'),baseCoverage:'meshTop'}
  assert.equal(underLayer(look,[corrupted]),look)
  assert.throws(()=>packWardrobe({items:[corrupted]}),/base coverage/)
})

test('MCP preview, apply, readback, visibility, reset and save all use the same layer setting',()=>{
  const ctx={s:{engine:'epic',look:{}},edit(fn){fn(this.s)}}
  const call=(name,args={})=>{
    const key='humanoit_'+name,c=commands[key]
    return c.outputSchema.parse(run(ctx,key,c.inputSchema.parse(args)))
  }
  const {version,baseCoverage}=call('read_pattern',{kind:'custom'})
  assert.equal(baseCoverage,'none')
  const edit={version,pattern:neckline(),baseCoverage:'top'}
  call('set_pattern',{...edit,preview:true})
  assert.equal(ctx.s.wardrobe,undefined)
  const created=call('set_pattern',edit)
  const {id}=created
  const initial=call('list_outfit')
  assert.deepEqual(initial.studioBase,{top:false,bottom:true})
  assert.equal(initial.layers[0].baseCoverage,'top')
  const adjust=args=>call('adjust_garment',{id,version:call('list_outfit').version,...args})
  assert.throws(()=>adjust({baseCoverage:'both',region:'front'}),/whole sewn/)
  assert.throws(()=>adjust({baseCoverage:'all'}))
  assert.deepEqual(call('list_outfit'),initial)
  const hidden=adjust({visible:false})
  assert.deepEqual(hidden.studioBase,{top:true,bottom:true})
  assert.throws(()=>adjust({version:initial.version,baseCoverage:'none'}),/changed/)
  call('set_pattern',{id,version:hidden.version,baseCoverage:'both'})
  ctx.s.wardrobe=normalizeWardrobe(JSON.parse(JSON.stringify(packWardrobe(ctx.s.wardrobe))))
  assert.equal(call('read_pattern',{id}).baseCoverage,'both')
  assert.deepEqual(call('list_outfit').studioBase,{top:true,bottom:true})
  assert.deepEqual(adjust({visible:true}).studioBase,{top:false,bottom:false})
  ctx.s.look.clothing=false
  assert.deepEqual(call('list_outfit').studioBase,{top:true,bottom:true})
  ctx.s.look.clothing=true
  assert.deepEqual(adjust({baseCoverage:'none'}).studioBase,{top:true,bottom:true})
  assert.ok(!Object.hasOwn(ctx.s.wardrobe.items[0],'baseCoverage'))
})
