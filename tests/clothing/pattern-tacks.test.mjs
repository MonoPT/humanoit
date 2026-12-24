import test from 'node:test'
import assert from 'node:assert/strict'
import {commands} from '../../src/automation/outfit-protocol.ts'
import {run} from '../../src/automation/outfit.js'
import {checkPattern} from '../../src/automation/pattern.js'
import {decodeMotion,garmentInput} from '../../src/clothing/nedo.js'
import {createGarment,normalizeWardrobe,packWardrobe} from '../../src/clothing/wardrobe.js'
import {cutPanel,meshPattern,normalizePattern} from '../../src/clothing/pattern.js'
import {attachmentPoints} from '../../src/clothing/pattern-tacks.js'
import {applyKnifePleats} from '../../src/clothing/pleated-skirt.js'
import {dropPanel,transformPanel} from '../../src/clothing/draft-tools.js'

function patch(){
  const panel=(id,pin,offsetZ)=>({id,offsetZ,points:[{x:0,y:0,pin},{x:80,y:0},{x:80,y:80},{x:0,y:80}]})
  const tacks=[20,60].map(x=>({a:{panel:'support',x,y:20},b:{panel:'trim',x,y:20}}))
  return {kind:'custom',spacing:20,panels:[panel('support',true,0),panel('trim',false,20)],pins:[],seams:[],tacks}
}

test('tacks round-trip through MCP preview, replacement and wardrobe saves without pinning fabric',()=>{
  const ctx={s:{engine:'epic',look:{}},edit(fn){fn(this.s)}}
  function call(key,args){
    const c=commands[key]
    return c.outputSchema.parse(run(ctx,key,c.inputSchema.parse(args)))
  }
  const {version}=call('humanoit_read_pattern',{kind:'custom'})
  const pattern=patch()
  Object.assign(pattern.tacks[1],{length:7,strength:.25})
  const preview=call('humanoit_set_pattern',{pattern,version,preview:true})
  assert.equal(ctx.s.wardrobe,undefined)
  assert.equal(preview.meshBudget.pins,4)
  const {id}=call('humanoit_set_pattern',{pattern,version})
  ctx.s.wardrobe=normalizeWardrobe(JSON.parse(JSON.stringify(packWardrobe(ctx.s.wardrobe))))
  const read=call('humanoit_read_pattern',{id})
  assert.deepEqual(read.pattern.tacks,[{...pattern.tacks[0],length:3,strength:1},pattern.tacks[1]])
  assert.deepEqual(read.pattern.pins,[])
  const replace=()=>call('humanoit_set_pattern',{id,version:read.version,pattern:read.pattern})
  read.pattern.tacks[0].b.y=-1
  assert.throws(replace,/endpoint/)
  assert.deepEqual(call('humanoit_read_pattern',{id}).pattern.tacks[0].b,pattern.tacks[0].b)
  read.pattern.tacks=[]
  replace()
  assert.equal(call('humanoit_read_pattern',{id}).pattern.tacks,undefined)
})

test('two free particles carry a NeDO distance spring across remesh, layer offsets and first-pose transport',()=>{
  const item=createGarment('custom'),p=patch()
  Object.assign(p.tacks[1],{length:7,strength:.25})
  for(const spacing of [20,12]){
    p.panels[1].spacing=spacing
    const pattern=meshPattern(p)
    const [a,b]=pattern.tacks[0]
    assert.equal(pattern.panelIds[a],0)
    assert.equal(pattern.panelIds[b],1)
    for(const i of [a,b]){
      assert.ok(Math.abs(pattern.rest[2*i]+.02)<1e-6)
      assert.ok(Math.abs(pattern.rest[2*i+1]+.02)<1e-6)
      assert.ok(!pattern.pins.includes(i))
    }
    assert.equal(new Set(pattern.indices).size,pattern.positions.length/3)
    const body={anchor:[],triangles:[]},poses=[pattern.positions]
    const packet=()=>garmentInput(body,poses.map(()=>[]),Array(2).fill({pattern,poses,item}))
    const {input,maps}=packet()
    assert.equal(input.pins.length,2*pattern.pins.length)
    assert.deepEqual(input.tacks,maps.flatMap(m=>pattern.tacks.map(([i,j,len,s])=>[m[i],m[j],len,12*s])))
    assert.deepEqual(input.tacks[1].slice(2),[.007,3])
    poses.unshift(pattern.positions.map((x,i)=>i%3?x:x+.12))
    const moving=packet().input
    assert.deepEqual(moving.tacks,input.tacks)
    const xyz=decodeMotion(moving.positions)
    assert.ok(Math.abs(xyz[3*b]-pattern.positions[3*b]-.12)<1e-5)
  }
})

test('distinct ordered and reversed marks cannot stack or collapse across welded edges',()=>{
  const p=patch()
  p.seams.push({a:{panel:'support',edge:2},b:{panel:'trim',edge:2}})
  p.tacks[0].a.y=p.tacks[0].b.y=80
  assert.throws(()=>checkPattern({pattern:p}),/distinct/)
  p.seams[0].strength=0
  const m=meshPattern(p)
  assert.deepEqual(m.indices,meshPattern({...p,tacks:p.tacks.slice(1)}).indices)
  const {a,b}=p.tacks[1]
  p.tacks.push({a:b,b:a})
  assert.throws(()=>checkPattern({pattern:p}),/Duplicate tack/)
  p.tacks=[{a,b:{...a,x:a.x+.01}}]
  assert.throws(()=>meshPattern(p),/distinct/)
  for(const bad of [{length:0},{strength:2},{a:{...a,panel:'unknown'}},{b:{...b,y:NaN}}]){
    p.tacks=[{a,b,...bad}]
    assert.throws(()=>normalizePattern(p,p.kind,true),/tack/i)
  }
  p.tacks=Array(513).fill({a,b})
  assert.throws(()=>normalizePattern(p,p.kind,true),/512/)
})

test('cutting, moving and removing a panel preserves only the corresponding fabric attachments',()=>{
  const p=patch()
  const id=cutPanel(p,'trim',{edge:0,t:.5},{edge:2,t:.5})
  const other=p.panels.find(q=>q.id===id)
  transformPanel(other,attachmentPoints(p),{dx:200})
  assert.deepEqual(p.tacks[0].b,{panel:id,x:220,y:20})
  assert.equal(meshPattern(p).tacks.length,2)
  dropPanel(p,id)
  assert.equal(meshPattern(p).tacks.length,1)
  assert.equal(p.tacks[0].b.panel,'trim')
})

test('released tacks carry no force, and knife pleats keep their fixed grid',()=>{
  const item=applyKnifePleats(createGarment('skirt')),p=item.pattern
  const original=meshPattern(p)
  p.tacks=[{a:{panel:'front',x:300,y:220},b:{panel:'front',x:400,y:220},strength:0}]
  const pattern=meshPattern(p)
  assert.deepEqual(pattern.indices,original.indices)
  assert.deepEqual(pattern.pins,original.pins)
  const input=mesh=>garmentInput({anchor:[],triangles:[]},[[]],[{pattern:mesh,poses:[mesh.positions],item}]).input
  assert.deepEqual(input(pattern).tacks,input(original).tacks)
  p.tacks[0].strength=1
  assert.equal(input(meshPattern(p)).tacks.length,input(original).tacks.length+1)
})
