import test from 'node:test'
import assert from 'node:assert/strict'
import {createPattern,meshPattern,normalizePattern,splitEdge,edgeLength} from '../../src/clothing/pattern.js'
import {applyKnifePleats} from '../../src/clothing/pleated-skirt.js'
import {weld} from '../../src/clothing/pattern-weld.js'
import {createGarment,normalizeWardrobe,packWardrobe} from '../../src/clothing/wardrobe.js'
import {garmentInput,decodeMotion} from '../../src/clothing/nedo.js'
import {commands as outfit} from '../../src/automation/outfit-protocol.ts'
import {commands as sewing} from '../../src/automation/sewing-protocol.js'
import {preparePattern,readPattern} from '../../src/automation/pattern.js'
import {inspectSewing} from '../../src/automation/sewing.js'
import {run} from '../../src/automation/outfit.js'
import {commands,permission} from '../../src/automation/protocol.js'

const version=crypto.randomUUID()
const apron=()=>({
  kind:'custom',spacing:8,pins:[],
  panels:[
    {id:'band',points:[{x:-100,y:0,pin:true},{x:100,y:0},{x:100,y:24},{x:-100,y:24}]},
    {id:'apron',offsetY:-24,points:[{x:-150,y:0},{x:150,y:0},{x:150,y:220},{x:-150,y:220}]}
  ],
  seams:[{a:{panel:'apron',edge:0},b:{panel:'band',edge:2,start:1,end:0},
    ease:{side:'a',count:5,reach:120,profile:'pleat',press:65}}]
})
const prepare=pattern=>preparePattern(null,null,outfit.humanoit_set_pattern.inputSchema.parse({pattern,version}))
const inspect=item=>sewing.humanoit_inspect_sewing.outputSchema.parse(inspectSewing(item,version))
const xyz=(positions,i)=>positions.slice(3*i,3*i+3)
// Closed collider well behind the sample. Only the band supports it.
const anchor=Float32Array.of(0,1.3,-.5,.1,1.3,-.5,0,1.4,-.5,0,1.3,-.4)
const body={anchor,triangles:[0,2,1,0,1,3,1,2,3,2,0,3]}
function packet(item,pattern,frames=1){
  const poses=Array.from({length:frames},(_,k)=>{
    const dx=.01*Math.sin(k*2*Math.PI/frames)
    return pattern.positions.map((v,i)=>i%3===0?v+dx:v)
  })
  return garmentInput(body,poses.map(()=>anchor),[{pattern,item,poses}])
}

test('gathered panels retain the long cut, meet the shorter support and release the free hem',()=>{
  const p=apron(),m=meshPattern(p)
  delete p.seams[0].ease
  const baseline=meshPattern(p)
  assert.deepEqual(m.indices,baseline.indices)
  assert.deepEqual(m.rest2d,baseline.rest2d)
  assert.deepEqual(m.pins,baseline.pins)
  assert.deepEqual(m.uv,baseline.uv)
  for(const [i,j] of m.seams){
    assert.deepEqual(xyz(m.positions,i),xyz(m.positions,j))
    assert.deepEqual(xyz(m.positions,j),xyz(baseline.positions,j))
  }
  const row=[]
  for(const [i,panel] of m.panelIds.entries())if(panel===1){
    const y=-m.rest[2*i+1]
    if(y>.12)assert.deepEqual(xyz(m.positions,i),xyz(baseline.positions,i))
    if(Math.abs(y-.02771)<.0001)row.push(xyz(m.positions,i))
  }
  const peaks=row.filter((v,i)=>v[2]>row[i-1]?.[2]&&v[2]>row[i+1]?.[2])
  assert.equal(peaks.length,5)
  assert.ok(row.some((v,i)=>v[0]<row[i-1]?.[0]),'pressed return folds back')
  assert.ok(Math.max(...row.map(v=>v[2]))-Math.min(...row.map(v=>v[2]))>.008)
  const soft=apron()
  soft.seams[0].ease={side:'a',count:5,reach:120}
  const rounded=meshPattern(soft)
  assert.notDeepEqual(rounded.positions,m.positions)
  assert.notDeepEqual(rounded.positions,baseline.positions)
  assert.equal(rounded.gatherPress,undefined)
})

test('pressed gathers enter the welded NeDO still and motion inputs without new pins',()=>{
  const {staged:item}=prepare(apron())
  const m=meshPattern(item.pattern,{item})
  for(const frames of [1,50]){
    const {input,maps:[map]}=packet(item,m,frames)
    const positions=decodeMotion(input.positions)
    assert.equal(input.pins.length,m.pins.length)
    assert.ok(input.folds.length>10&&input.folds.length<=positions.length)
    for(const [i,j] of m.seams)assert.equal(map[i],map[j])
    for(const [a,b,c,d,angle,strength] of input.folds){
      assert.equal(new Set([a,b,c,d]).size,4)
      assert.ok([a,b,c,d].every(id=>id>=0&&3*id<positions.length))
      assert.ok(Math.abs(angle)<=Math.PI&&strength>0&&strength<=.65)
    }
    for(const [i,id] of map.entries())for(let d=0;d<3;d++)
      assert.ok(Math.abs(positions[3*id+d]-m.positions[3*i+d])<1e-5)
    if(frames>1){
      const targets=decodeMotion(input.targets)
      assert.ok(Math.abs(targets[3*input.pins.length]-targets[0]-.01*Math.sin(2*Math.PI/frames))<1e-6)
    }
  }
  item.pattern.seams[0].ease.press=0
  const free=meshPattern(item.pattern,{item})
  assert.deepEqual(free.positions,m.positions)
  assert.equal(packet(item,free).input.folds,undefined)
})

test('local NeDO settles the five pressed folds and preserves relief in motion',{skip:process.env.WIZARD_NEDO!=='1'},async()=>{
  const {nativeCapabilities}=await import('../../companion/native.mjs')
  const {runBake}=await import('../../services/cloth-bake.mjs')
  const {garment}=await nativeCapabilities('garment')
  assert.ok(garment.available,garment.reason)
  async function depths(pattern,frames){
    const {staged:item}=prepare(pattern),mesh=meshPattern(item.pattern,{item})
    const {input,maps:[map]}=packet(item,mesh,frames)
    const chunks=[]
    await runBake(JSON.stringify(input),AbortSignal.timeout(90000),garment.backend,chunk=>chunks.push(chunk))
    const {result,stats}=JSON.parse(Buffer.concat(chunks).toString().trim().split('\n').at(-1))
    assert.equal(stats.backend,garment.backend)
    const p=decodeMotion(result),stride=stats.vertices*3,row=[]
    assert.equal(p.length,stride*frames)
    assert.ok(p.every(Number.isFinite))
    for(const [i,panel] of mesh.panelIds.entries())
      if(panel===1&&Math.abs(mesh.rest[2*i+1]+.02771)<.0001)row.push(map[i])
    return Array.from({length:frames},(_,k)=>{
      const z=row.map(i=>p[k*stride+3*i+2])
      if(pattern.seams[0].ease&&frames===1)
        assert.equal(z.filter((v,i)=>v>z[i-1]&&v>z[i+1]).length,5)
      return Math.max(...z)-Math.min(...z)
    })
  }
  const plain=apron()
  delete plain.seams[0].ease
  const [base]=await depths(plain,1),[pressed]=await depths(apron(),1)
  assert.ok(pressed>.006&&pressed>base+.003)
  assert.ok(Math.min(...await depths(apron(),50))>.006)
})

test('MCP and project serialization preserve editable gathers, reject reversed and undersampled edits',()=>{
  const {proposal,staged}=prepare(apron())
  const [item]=normalizeWardrobe(JSON.parse(JSON.stringify(packWardrobe(proposal)))).items
  const result=outfit.humanoit_read_pattern.outputSchema.parse(readPattern(item,{},version))
  assert.deepEqual(result.pattern.seams[0].ease,staged.pattern.seams[0].ease)
  const p=apron()
  p.seams[0].ease.side='b'
  assert.throws(()=>preparePattern(proposal,staged,{pattern:p}),/longer/)
  p.seams[0].ease.side='a'
  p.seams[0].ease.count=12
  assert.throws(()=>preparePattern(proposal,staged,{pattern:p}),/spacing/)
  assert.equal(staged.pattern.seams[0].ease.count,5)
  p.seams[0].ease.profile='unsupported'
  assert.throws(()=>prepare(p))
  assert.throws(()=>normalizePattern(p,'custom',true),/ease/)
})

test('worn sewing inspection is a read-only project command and respects staged edits',()=>{
  const ctx={s:{engine:'epic',look:{}},edit(fn){fn(this.s)}}
  const call=(name,args)=>{
    const tool=commands[name]
    assert.equal(tool.handler,'outfit')
    return tool.outputSchema.parse(run(ctx,name,tool.inputSchema.parse(args)))
  }
  const {version}=call('humanoit_read_pattern',{kind:'custom'})
  const saved=call('humanoit_set_pattern',{version,pattern:apron()})
  const {id}=saved,name='humanoit_inspect_sewing'
  assert.equal(permission(name,{id}),'files')
  assert.equal(commands[name].readOnly,true)
  const before=structuredClone(ctx.s)
  const report=call(name,{id})
  assert.deepEqual(ctx.s,before)
  assert.equal(report.version,saved.version)
  assert.equal(report.seams[0].ratioAtoB,1.5)
  const pattern=apron()
  delete pattern.seams[0].ease
  call('humanoit_set_pattern',{id,version:report.version,pattern,preview:true})
  assert.deepEqual(call(name,{id}),report)
  call('humanoit_set_pattern',{id,version:report.version,pattern})
  assert.equal(call(name,{id}).seams[0].gathered,undefined)
})

test('curved, partial reversed spans sew at even arc intervals and stay editable after a split',()=>{
  const p=apron(),s=p.seams[0]
  s.b.start=.9;s.b.end=.1
  Object.assign(p.panels[1].points[0],{cx:-96,cy:-28})
  ;[s.a,s.b]=[s.b,s.a]
  s.ease.side='b'
  const m=meshPattern(p)
  const lengths=m.seams.slice(1).map(([,i],k)=>{
    const j=m.seams[k][1]
    return Math.hypot(m.rest[2*i]-m.rest[2*j],m.rest[2*i+1]-m.rest[2*j+1])
  })
  assert.ok(Math.max(...lengths)/Math.min(...lengths)<1.01)
  const panel=p.panels[1]
  const ratio=edgeLength(panel,0,0,.5)/edgeLength(panel,0)
  splitEdge(p,'apron',0,.5)
  assert.equal(p.seams.length,2)
  assert.ok(Math.abs(p.seams[0].a.end-(.9-.8*ratio))<.001)
  assert.equal(p.seams[0].ease.count+p.seams[1].ease.count,5)
  const split=meshPattern(p)
  for(const [i,j] of split.seams)assert.deepEqual(xyz(split.positions,i),xyz(split.positions,j))
})

test('diagnostics follow welded support, individual tacks, isolated trim and body pins',()=>{
  const {staged:item}=prepare(apron())
  const p=item.pattern
  const trim={id:'trim',points:[{x:0,y:0},{x:32,y:0},{x:32,y:32},{x:0,y:32}]}
  p.panels.push(trim)
  const result=inspect(item)
  assert.deepEqual(result.isolatedPanels,['trim'])
  assert.deepEqual(result.unsupportedPanels,['trim'])
  assert.deepEqual(result.panels[0].pinEdges,[0])
  assert.deepEqual(result.panels[1].joinedTo,['band'])
  assert.equal(result.pinnedParticles,26)
  assert.deepEqual(result.seams[0],{index:0,a:'apron',b:'band',aMm:300,bMm:200,ratioAtoB:1.5,differenceMm:100,
    plannedSamples:39,samples:39,active:true,gathered:'a'})
  p.tacks=[{a:{panel:'trim',x:16,y:16},b:{panel:'apron',x:0,y:60}}]
  assert.deepEqual(inspect(item).unsupportedPanels,[])
  p.seams[0].strength=0
  assert.deepEqual(inspect(item).unsupportedPanels,['apron','trim'])
  p.tacks[0].strength=0
  p.pins.push({panel:'trim',x:16,y:16})
  assert.deepEqual(inspect(item).unsupportedPanels,['apron'])
  assert.equal(inspect(item).panels[2].pointPins,1)
  p.seams[0].strength=1
  p.panels[0].points[2].pin=true
  assert.ok(inspect(item).panels[1].pinnedVertices>0)
})

test('disabled duplicate seams cannot suppress a live weld or inflate the sewing report',()=>{
  for(const original of [createPattern('skirt'),applyKnifePleats(createGarment('skirt')).pattern]){
    const baseline=meshPattern(original),first=baseline.seamPairs[0]
    if(!original.pleats)assert.equal(first.length,8)
    for(const before of [true,false]){
      const pattern=structuredClone(original)
      const {a,b}=pattern.seams[0]
      const disabled=before?{a,b,strength:0}:{a:b,b:a,strength:0}
      pattern.seams.splice(before?0:1,0,disabled)
      const mesh=meshPattern(pattern),{map}=weld(mesh)
      assert.equal(mesh.seams.length,baseline.seams.length)
      for(const id of first){
        const [i,j]=baseline.seams[id]
        assert.equal(map[i],map[j])
      }
      const report=inspect({id:'test',pattern})
      const on=report.seams[before?1:0],off=report.seams[before?0:1]
      assert.equal(on.active,true)
      assert.equal(on.samples,first.length)
      assert.equal(off.active,false)
      assert.equal(off.samples,0)
      assert.equal(off.plannedSamples,first.length)
    }
  }
})

test('a span joined to itself contributes no welds even with positive strength',()=>{
  const pattern=createPattern('custom'),edge={panel:'front',edge:0}
  pattern.seams.push({a:edge,b:edge})
  const [s]=inspect({id:'test',pattern}).seams
  assert.ok(s.plannedSamples>1)
  assert.equal(s.samples,0)
  assert.equal(s.active,false)
})
