import assert from 'node:assert/strict'
import test from 'node:test'
import {BufferAttribute,BufferGeometry} from 'three'
import {MeshBVH} from 'three-mesh-bvh'
import {HEAD,JOINTS} from '../../src/head/archive.js'
import {precisionLayer} from '../../src/head/precision.js'
import {fitSamples,validationStats} from '../../src/precision/solve/fit.js'
import {measureSurface,point} from '../../src/precision/solve/surface.js'
import {reviewHeadFit} from '../../src/precision/solve/head-review.js'
import {commands} from '../../src/automation/headfit-protocol.ts'

// Synthetic eye and forehead patches. A fitted eye control creates an
// inversion only at blink 68. The scan also has a smooth forehead bump.
function fixture(){
  const anchor=new Float32Array(HEAD*3),indices=[],target=[]
  function grid(n,centerX,centerY,bump){
    const start=target.length/3
    for(let j=0;j<n;j++)for(let i=0;i<n;i++){
      const k=start+j*n+i,x=i-((n-1)/2),y=j-((n-1)/2)
      anchor.set([centerX+x*.002,centerY+y*.002,.107],k*3)
      const p=point(anchor,k)
      target.push(p.x,p.y,p.z+bump*Math.exp(-(x*x+y*y)/32))
      if(i&&j)indices.push(k-n-1,k-n,k,k-n-1,k,k-1)
    }
  }
  grid(10,.025,1.601,0)
  grid(25,0,1.643,1)
  const g=new BufferGeometry()
  g.setAttribute('position',new BufferAttribute(new Float32Array(target),3))
  g.setIndex(indices)
  const bvh=new MeshBVH(g),data={anchor,triangles:new Uint32Array(indices)}
  const field=precisionLayer({fit:[1,0,0,0,0,1,0,0,0,0,1,0],mask:new Float32Array(HEAD).fill(1)},anchor)
  function pose(h){
    const p=anchor.slice()
    if(h.precision){
      const d=field(new Float32Array(3*(HEAD+JOINTS)),h.precision)
      for(let i=0;i<target.length;i++)p[i]+=.01*d[i+3*JOINTS]
    }
    if(h.expression?.blink===.68)p[0]+=.0001*(h.values.eyeOpen-10)
    return p
  }
  const rig={apply:(_,h)=>({head:{anchor:pose(h)}}),canDetail:i=>i<target.length/3,precisionOffset:field.offset,markers:()=>[]}
  const head={preset:'neutral',values:{eyeOpen:10}}
  const nearest=measureSurface(bvh)
  const {samples,excludedSamples}=fitSamples(data,anchor,nearest)
  const validation=validationStats(samples.map(s=>({...s,distance:nearest(point(anchor,s.i)).distance})))
  const fit={head:{...head,values:{eyeOpen:50}},report:{
    samples:samples.length,excludedSamples,changes:{eyeOpen:40},history:[{validation},{validation}]}}
  return {args:{data,pose,rig,bvh,head},fit}
}

test('unrepaired mid-blink inversion blocks the candidate even when rollback is off',()=>{
  const {args,fit}=fixture()
  const {review}=reviewHeadFit(args,fit,{}).report
  assert.equal(review.motion.steps,101)
  assert.equal(review.motion.extraPoses,16)
  assert.deepEqual(review.motion.flags.map(f=>f.expression),[{blink:.68}])
  assert.deepEqual(review.safetyFlags,['motion'])
  assert.equal(review.guardMotion,null)
  assert.equal(review.refinement,null)
})

test('rollback plus sparse refinement reports the exact remeasured candidate against the original sample split',()=>{
  const {args,fit}=fixture()
  const baseline=structuredClone(args.head),sliders=structuredClone(fit)
  const {head,report}=reviewHeadFit(args,fit,{guardMotion:true,refine:true})
  assert.deepEqual(args.head,baseline)
  assert.deepEqual(fit,sliders)
  const {review}=report
  assert.ok(review.guardMotion.accepted,review.guardMotion.reason)
  assert.equal(review.guardMotion.initialFlags,1)
  assert.equal(head.values.eyeOpen,fit.head.values.eyeOpen+review.guardMotion.restored.eyeOpen)
  assert.ok(review.refinement.accepted,review.refinement.reason)
  assert.ok(review.addedPoints>0)
  assert.equal(Object.keys(head.precision.points).length,review.addedPoints)
  assert.equal(review.motion.flags.length,0)
  assert.deepEqual(review.safetyFlags,[])
  assert.equal(review.initial.All.n,review.final.All.n)
  assert.ok(review.final.Forehead.mean<review.sliders.Forehead.mean)
  const positions=args.pose(head),nearest=measureSurface(args.bvh)
  const {samples}=fitSamples(args.data,args.data.anchor,nearest)
  assert.deepEqual(review.final,validationStats(samples.map(s=>({...s,distance:nearest(point(positions,s.i)).distance}))))
  commands.humanoit_fit_head.outputSchema.parse({...review,fitId:crypto.randomUUID(),alignmentRmsMm:.1,
    samples:report.samples,excludedSamples:report.excludedSamples,limits:[],controls:1,stop:'synthetic'})
})

test('intensive fit reports independent triangle samples and skips skull changes on an open patch',async()=>{
  const {columns}=await import('../../src/precision/solve/head-volume.js')
  const {args,fit}=fixture()
  const g=args.bvh.geometry
  args.grid=columns(g.attributes.position.array,g.index.array)
  const {report}=reviewHeadFit(args,fit,{intensive:true})
  const {detail}=report.review
  assert.equal(detail.before.valid,false)
  assert.equal(detail.passes[0].accepted,false)
  assert.equal(detail.triangles.before.All.n,detail.triangles.after.All.n)
  assert.ok(detail.triangles.after.All.n>100)
  assert.ok(report.review.addedPoints<=256)
  commands.humanoit_fit_head.outputSchema.parse({...report.review,fitId:null,alignmentRmsMm:.1,
    samples:report.samples,excludedSamples:report.excludedSamples,limits:[],controls:1,stop:'synthetic'})
})
