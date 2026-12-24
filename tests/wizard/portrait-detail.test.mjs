import test from 'node:test'
import assert from 'node:assert/strict'
import {BoxGeometry} from 'three'
import {columns,overlap} from '../../src/precision/solve/head-volume.js'
import {registeredFrames} from '../../src/wizard/comparison.js'
import {commands} from '../../src/automation/wizard-protocol.ts'
import {headStamp} from '../../src/wizard/head.js'

function box(height,offset=0){
  const mesh=new BoxGeometry(110,height,180).translate(0,offset,-40)
  return columns(mesh.attributes.position.array,mesh.index.array)
}
test('full head comparison detects a missing crown and reports incomplete rays',()=>{
  const a=box(200),b=box(190,-5)
  const same=overlap(a,a),changed=overlap(a,b)
  assert.ok(same.valid)
  assert.equal(same.regions.All.iou,1)
  assert.equal(changed.regions.Crown.missingMl,198)
  assert.equal(changed.regions.Crown.extraMl,0)
  assert.equal(changed.regions.Face.iou,1)
  assert.ok(changed.regions.All.iou<1)
  for(const row of b.rays)if(row)row.pop()
  assert.equal(overlap(a,b).valid,false)
  assert.equal(overlap(a,box(260,10)).valid,false)
})
test('registration preserves full frames, scale and pitch on both views',()=>{
  const images=[{width:440,height:500},{width:540,height:620}]
  const marks=[[.51,.12,.71],[.46,.20,.94]]
  const frames=registeredFrames(images,marks,540,520)
  const anchors=frames.map(([x,y,w,h],i)=>{
    assert.ok(x>=-1e-8&&y>=-1e-8&&x+w<=540.00001&&y+h<=520.00001)
    assert.ok(Math.abs(w/h-images[i].width/images[i].height)<1e-8)
    return [x+w*marks[i][0],y+h*marks[i][1],y+h*marks[i][2]].map(Math.round)
  })
  assert.deepEqual(anchors[0],anchors[1])
  const args={wizardId:crypto.randomUUID(),revision:0,nodeId:'head',slot:'fit-preview',capture:{},headFrame:{front:marks,side:marks}}
  const parse=a=>commands.humanoit_wizard_publish.inputSchema.safeParse(a).success
  assert.ok(parse(args))
  assert.ok(!parse({...args,nodeId:'body'}))
  assert.ok(!parse({...args,headFrame:{front:marks,side:[[.5,.8,.2],marks[1]]}}))
})
test('a changed pose invalidates the head stamp',async()=>{
  const ctx={s:{angles:{head:[0,0,0]}}}
  const first=await headStamp(ctx)
  ctx.s.angles.head[2]=1.5
  assert.notEqual(await headStamp(ctx),first)
})
