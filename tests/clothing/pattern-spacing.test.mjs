import test from 'node:test'
import assert from 'node:assert/strict'
import {createPattern,meshPattern,mirrorPanel,normalizePattern} from '../../src/clothing/pattern.js'
import {applyKnifePleats} from '../../src/clothing/pleated-skirt.js'
import {createGarment,normalizeWardrobe,packWardrobe} from '../../src/clothing/wardrobe.js'
import {checkPattern,patternBudget} from '../../src/automation/pattern.js'
import {commands} from '../../src/automation/outfit-protocol.ts'
import {run} from '../../src/automation/outfit.js'

function panels(){
  const p=createPattern('custom')
  p.panels.push(mirrorPanel(p.panels[0],'back'),mirrorPanel(p.panels[0],'trim'))
  p.seams.push({a:{panel:'front',edge:2,start:.15,end:.65},b:{panel:'back',edge:2,start:.9,end:.1}})
  return p
}

test('panel distance refines only its interior and matching seam marks, including reversed partial spans',()=>{
  const p=panels(),base=meshPattern(p)
  p.panels[0].spacing=p.spacing
  assert.deepEqual(meshPattern(p),base)
  p.panels[0].spacing=10
  const {mesh,meshBudget}=checkPattern({pattern:p},true)
  // 150 mm at 10 mm requests 15 intervals, 240 mm at 30 mm only eight.
  assert.equal(mesh.seams.length,16)
  assert.equal(meshBudget.stitches,16)
  assert.deepEqual(meshBudget.panels.map(s=>s.stitches),[16,16,0])
  assert.equal(new Set(mesh.indices).size,mesh.positions.length/3)
  for(const [k,[i,j]] of mesh.seams.entries()){
    assert.equal(mesh.panelIds[i],0)
    assert.equal(mesh.panelIds[j],1)
    assert.ok(Math.abs(mesh.rest[2*i]-(.105-.010*k))<1e-6)
    assert.ok(Math.abs(mesh.rest[2*j]-(.120-.016*k))<1e-6)
  }
  const size=(m,i)=>m.panelIds.filter(n=>n===i).length
  assert.ok(size(mesh,0)>5*size(base,0))
  assert.equal(size(mesh,1)-size(base,1),mesh.seams.length-base.seams.length)
  assert.equal(size(mesh,2),size(base,2))
  assert.deepEqual(mesh.rest.slice(-2*size(mesh,2)),base.rest.slice(-2*size(base,2)))
  p.panels[1].spacing=8
  assert.equal(meshPattern(p).seams.length,31)
})

test('quadratic skirt joins remain closed between fine and coarse panels',()=>{
  const p=createPattern('skirt')
  p.panels[0].spacing=8
  p.panels[1].spacing=50
  const mesh=meshPattern(p)
  assert.ok(mesh.seams.length>100)
  for(const [a,b] of mesh.seams){
    for(let i=0;i<3;i++)assert.ok(Math.abs(mesh.positions[3*a+i]-mesh.positions[3*b+i])<1e-6)
  }
})

test('a panel override survives MCP preview, commit and wardrobe reopening, then deletion restores inheritance',()=>{
  const ctx={s:{engine:'epic',look:{}},edit(fn){fn(this.s)}}
  const call=(name,args)=>{
    const key='humanoit_'+name,c=commands[key]
    return c.outputSchema.parse(run(ctx,key,c.inputSchema.parse(args)))
  }
  const {version}=call('read_pattern',{kind:'custom'})
  const pattern=panels()
  pattern.panels[0].spacing=9.5
  const preview=call('set_pattern',{pattern,version,preview:true})
  assert.equal(ctx.s.wardrobe,undefined)
  assert.equal(preview.meshBudget.panels.reduce((n,p)=>n+p.vertices,0),preview.vertices)
  const created=call('set_pattern',{pattern,version})
  assert.deepEqual(created.meshBudget,preview.meshBudget)
  ctx.s.wardrobe=normalizeWardrobe(JSON.parse(JSON.stringify(packWardrobe(ctx.s.wardrobe))))
  const read=call('read_pattern',{id:created.id})
  assert.equal(read.pattern.panels[0].spacing,9.5)
  assert.equal(Object.hasOwn(read.pattern.panels[1],'spacing'),false)
  assert.deepEqual(read.meshBudget.panels.map(p=>p.spacing),[9.5,30,30])
  delete read.pattern.panels[0].spacing
  read.pattern.spacing=24
  const updated=call('set_pattern',{id:read.id,version:read.version,pattern:read.pattern})
  assert.deepEqual(updated.meshBudget.panels.map(p=>p.spacing),[24,24,24])
  assert.ok(updated.vertices<created.vertices)
})

test('preflight charges only local boundary searches and keeps the garment vertex cap',()=>{
  const p=createPattern('custom')
  const [panel]=p.panels
  p.panels=Array.from({length:32},(_,i)=>({...panel,id:'panel'+i,spacing:16}))
  const {meshBudget,vertices}=checkPattern({pattern:p})
  assert.ok(meshBudget.lattice*meshBudget.edges>meshBudget.limits.work)
  assert.equal(meshBudget.work,meshBudget.panels.reduce((sum,s)=>sum+s.work,0))
  assert.ok(vertices<meshBudget.limits.vertices)
  p.panels.push(...p.panels.slice(0,5).map((p,i)=>({...p,id:'extra'+i})))
  assert.throws(()=>checkPattern({pattern:p}),/too dense.*vertices.*16000/)
})

test('invalid, extremely fine, and repeated joins fail before costly meshing or editor changes',()=>{
  const p=panels()
  for(const spacing of [0,4.9,100.1,null,NaN,Infinity,'10']){
    p.panels[1].spacing=spacing
    assert.throws(()=>normalizePattern(p,'custom',true),/particle distance/)
    assert.equal(commands.humanoit_set_pattern.inputSchema.safeParse({pattern:p,version:crypto.randomUUID()}).success,false)
  }
  p.panels[1].spacing=5
  const seam=p.seams[0]
  p.seams=Array(100).fill(seam)
  assert.throws(()=>checkPattern({pattern:p}),/too dense.*stitches.*4000/)
  p.seams=[seam]
  p.panels[1].points[2].y=p.panels[1].points[3].y=49000
  const ctx={s:{engine:'epic',look:{}},edit(){assert.fail('invalid cut must stay detached')}}
  const {version}=run(ctx,'humanoit_read_pattern',{kind:'custom'})
  assert.throws(()=>run(ctx,'humanoit_set_pattern',{version,pattern:p}),/too dense.*lattice.*24000.*panel 2 at 5 mm/)
  assert.equal(ctx.s.wardrobe,undefined)
})

test('knife pleats use the tightest required row spacing on both sides, with exact preflight sizing',()=>{
  const item=applyKnifePleats(createGarment('skirt'))
  const base=meshPattern(item.pattern)
  item.pattern.panels[1].spacing=10
  const {mesh,meshBudget,vertices}=checkPattern(item,true)
  assert.equal(mesh.rowWidth,base.rowWidth)
  assert.ok(mesh.positions.length>base.positions.length)
  assert.equal(vertices,meshBudget.sharedRows*mesh.rowWidth*2)
  assert.equal(vertices,patternBudget(item.pattern).lattice)
  assert.equal(meshBudget.panels[0].vertices,meshBudget.panels[1].vertices)
  for(const [a,b] of mesh.seams)assert.equal(mesh.positions[3*a+1],mesh.positions[3*b+1])
})

test('adaptive drafting refines selected panels within a measured vertex budget and preserves the proposal on preview',()=>{
  const ctx={s:{engine:'epic',look:{}},edit(fn){fn(this.s)}}
  const set=args=>{
    const key='humanoit_set_pattern',cmd=commands[key]
    return cmd.outputSchema.parse(run(ctx,key,cmd.inputSchema.parse(args)))
  }
  const pattern=panels()
  const start=run(ctx,'humanoit_read_pattern',{kind:'custom'})
  const added=set({version:start.version,pattern})
  const {id,version,vertices}=added
  const before=structuredClone(ctx.s.wardrobe)
  const refine={panels:['front'],spacing:5,maxVertices:vertices+450}
  const preview=set({id,version,refine,preview:true})
  assert.ok(preview.vertices>vertices&&preview.vertices<=refine.maxVertices)
  const achieved=preview.meshBudget.panels[0].spacing
  assert.ok(achieved>5&&achieved<pattern.spacing)
  assert.equal(preview.meshBudget.panels[2].vertices,added.meshBudget.panels[2].vertices)
  const full=set({id,version,preview:true,refine:{...refine,maxVertices:16000}})
  assert.equal(full.meshBudget.panels[0].spacing,5)
  assert.throws(()=>set({id,version,refine:{...refine,maxVertices:3}}),/No refinement fits/)
  assert.throws(()=>set({id,version,refine:{...refine,panels:['missing']}}),/panel IDs/)
  assert.deepEqual(ctx.s.wardrobe,before)
  const result=set({id,version,refine})
  assert.deepEqual(result.meshBudget,preview.meshBudget)
  assert.equal(ctx.s.wardrobe.items[0].pattern.panels[0].spacing,achieved)
  assert.equal(ctx.s.wardrobe.items[0].pattern.panels[2].spacing,undefined)
})
