import {test} from 'node:test'
import assert from 'node:assert/strict'
import {commands} from '../../src/automation/headfit-protocol.ts'
import {headFit,cleanup} from '../../src/automation/headfit.js'

const marks=[[301,351],[403,356],[499,357],[608,356],[451,440],[451,465],[443,612]]
const pixelReport=value=>({
  normalWarnings:3,validation:{All:{n:100,mean:value,p90:2,withinMm:{'0.5':18,'1':46,'2':95}}}
})
function fixture(){
  const ctx={
    s:{engine:'epic',head:{preset:'neutral',values:{brow:1}}},origin:{},history:[],
    snapshot(){return structuredClone(this.s)},
    edit(fn,phase){assert.equal(phase,'commit');this.history.push(this.snapshot());fn(this.s)}
  }
  const store={id:'private',readMesh:async file=>new File(['synthetic'],file)}
  const options={signal:new AbortController().signal}
  options.guard=()=>options.signal.throwIfAborted()
  const history=[pixelReport(1.1),pixelReport(.9)]
  const worst={expression:{blink:.68},measured:10,vertices:[1,2,3],degenerate:0,low:0,reversed:0,min:.8}
  const motion={steps:101,extraPoses:16,channel:'blink',threshold:.07,flags:[],flaggedSteps:0,worst}
  const safetyFlags=[]
  const worker=async(_ctx,file,item,args)=>{
    assert.equal(file.name,'scan.glb')
    assert.equal(item.turn,90)
    if(!args.marks)return {sha256:'synthetic'}
    assert.equal(args.fitBite,false)
    return {rms:1.25,fit:{head:{preset:'neutral',values:{brow:4}},
      report:{history,samples:1400,excludedSamples:121,limits:[],controls:90,stop:'iteration limit',
        review:{initial:history[0].validation,sliders:history.at(-1).validation,final:history.at(-1).validation,
          regressions:[],normalWarnings:3,guardMotion:null,refinement:null,addedPoints:0,safetyFlags,motion}}}}
  }
  const call=async(name,args)=>{
    name='humanoit_'+name
    const input=commands[name].inputSchema.parse(args)
    const data=await headFit(ctx,name,input,options,store,worker,()=>({mimeType:'image/png',data:'cG5n'}))
    return commands[name].outputSchema.parse(data)
  }
  const open=()=>call('head_overview',{file:'scan.glb',turn:90})
  const fit=overviewId=>call('fit_head',{overviewId,marks})
  const apply=fitId=>call('apply_head_fit',{fitId})
  return {ctx,store,history,open,fit,apply,motion,safetyFlags}
}

test('head landmarks require seven pixel pairs from the latest 900 px frame',()=>{
  const {inputSchema:overview}=commands.humanoit_head_overview
  assert.equal(overview.parse({file:'head.glb'}).turn,0)
  const wizardId=crypto.randomUUID()
  assert.equal(overview.parse({file:'head.glb',wizardId}).wizardId,wizardId)
  assert.ok(!overview.safeParse({file:'head.glb',wizardId:'other'}).success)
  assert.ok(!overview.safeParse({file:'../head.glb'}).success)
  assert.ok(!overview.safeParse({file:'head.glb',turn:50}).success)
  const overviewId=crypto.randomUUID()
  for(const points of [marks.slice(1),[...marks,[1,2]],[[900,0],...marks.slice(1)],[[1.2,2],...marks.slice(1)]]){
    assert.ok(!commands.humanoit_fit_head.inputSchema.safeParse({overviewId,marks:points}).success)
  }
})

test('isolated head preview returns held-out diagnostics and applies once through Undo',async()=>{
  const {ctx,open,fit,apply}=fixture()
  const {overviewId,labels}=await open()
  assert.equal(labels.length,7)
  const before=ctx.snapshot(),result=await fit(overviewId)
  assert.deepEqual(ctx.s,before)
  assert.equal(result.initial.All.mean,1.1)
  assert.equal(result.final.All.mean,.9)
  assert.equal(result.final.All.withinMm[1],46)
  assert.equal(result.normalWarnings,3)
  await apply(result.fitId)
  assert.equal(ctx.s.head.values.brow,4)
  assert.deepEqual(ctx.history,[before])
  await assert.rejects(apply(result.fitId),/overview/)
})

test('head previews reject changed project, folder, character, grant or replaced fit',async()=>{
  for(const change of [
    ({ctx})=>ctx.s.head.values.brow++,
    ({ctx})=>ctx.origin={},
    ({store})=>store.id='other',
    ({ctx})=>cleanup(ctx),
    async({open})=>open(),
    async({fit},id)=>fit(id)
  ]){
    const f=fixture(),{overviewId}=await f.open()
    const {fitId}=await f.fit(overviewId)
    await change(f,overviewId)
    await assert.rejects(f.apply(fitId),/overview|fitId/)
    assert.deepEqual(f.ctx.history,[])
  }
})

test('no accepted motion-safe step produces metrics but no apply token',async()=>{
  const {open,fit,history}=fixture()
  history.pop()
  const {fitId}=await fit((await open()).overviewId)
  assert.equal(fitId,null)
})

test('the scan overview requires both file and capture grants',async t=>{
  const {runEditorCommand}=await import('../../src/automation/editor.js')
  const old=globalThis.document
  globalThis.document={querySelector:()=>null}
  t.after(()=>{if(old)globalThis.document=old;else delete globalThis.document})
  const call=options=>runEditorCommand({},'control','humanoit_head_overview',{file:'head.glb'},options)
  assert.throws(()=>call({capture:true}),/allow project files/)
  assert.throws(()=>call({files:true}),/allow viewport captures/)
  assert.throws(()=>runEditorCommand({},'control','humanoit_fit_head',{overviewId:crypto.randomUUID(),marks}),/allow project files/)
  const overviewId=crypto.randomUUID()
  assert.throws(()=>runEditorCommand({},'control','humanoit_fit_head',{overviewId,marks,intensive:true},{files:true}),/allow viewport captures/)
  assert.throws(()=>runEditorCommand({},'control','humanoit_verify_head',{overviewId},{files:true}),/allow viewport captures/)
  assert.throws(()=>runEditorCommand({},'control','humanoit_verify_head',{overviewId},{capture:true}),/allow project files/)
  assert.throws(()=>runEditorCommand({},'control','humanoit_apply_head_fit',{fitId:crypto.randomUUID()}),/allow project files/)
})


test('a flagged result cannot produce an apply token or leave an earlier candidate available',async()=>{
  for(const flag of [
    f=>f.motion.flags.push({...f.motion.worst,low:1,min:.02}),
    f=>f.safetyFlags.push('movedPin'),
    f=>f.safetyFlags.push('foldedSurface'),
    f=>f.safetyFlags.push('reservedMeanIncreased')
  ]){
    const f=fixture(),{overviewId}=await f.open()
    const {fitId}=await f.fit(overviewId)
    assert.ok(fitId)
    flag(f)
    assert.equal((await f.fit(overviewId)).fitId,null)
    await assert.rejects(f.apply(fitId),/fitId/)
    assert.deepEqual(f.ctx.history,[])
  }
})

test('head refinement and motion rollback are separate opt-ins',()=>{
  const schema=commands.humanoit_fit_head.inputSchema
  const args={overviewId:crypto.randomUUID(),marks}
  assert.deepEqual(schema.parse(args),{...args,fitBite:false,guardMotion:false,refine:false})
  assert.equal(schema.parse({...args,guardMotion:true}).refine,false)
  assert.equal(schema.parse({...args,refine:true}).guardMotion,false)
  assert.ok(!schema.safeParse({...args,guardMotion:0}).success)
})
