import assert from 'node:assert/strict'
import {mkdtemp,readFile,readdir,rm,stat,writeFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {test} from 'node:test'
import {keyStore,keysMiddleware,providerConfig} from '../../services/api-keys.ts'
import {createService} from '../../services/hair-studio.mjs'
import {createLipService} from '../../services/lips.mjs'

async function fixture(t){
  const root=await mkdtemp(join(tmpdir(),'humanoit-keys-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const dir=join(root,'settings')
  return {root,dir,store:keyStore(dir),file:join(dir,'api-keys.json')}
}

test('API settings keep unchanged keys, survive restart and refuse to overwrite damaged files',async t=>{
  const {dir,file,store}=await fixture(t)
  assert.deepEqual(store.status(),{gemini:false,tripo:false})
  store.save({gemini:'test-gemini',tripo:'test-tripo'})
  const reopened=keyStore(dir)
  assert.deepEqual(reopened.read(),{gemini:'test-gemini',tripo:'test-tripo'})
  reopened.save({gemini:'new-test'})
  assert.deepEqual(store.read(),{gemini:'new-test',tripo:'test-tripo'})
  store.save({tripo:null})
  assert.deepEqual(reopened.read(),{gemini:'new-test'})
  assert.deepEqual(await readdir(dir),['api-keys.json'])
  if(process.platform!=='win32'){
    assert.equal((await stat(dir)).mode&0o777,0o700)
    assert.equal((await stat(file)).mode&0o777,0o600)
  }
  await writeFile(file,'{incomplete')
  assert.throws(()=>store.save({tripo:'test'}),/Could not read/)
  assert.equal(await readFile(file,'utf8'),'{incomplete')
})

test('settings route requires local same-origin writes and returns only booleans',async t=>{
  const {store}=await fixture(t)
  const server=createServer(keysMiddleware(store))
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(()=>server.close())
  const url='http://127.0.0.1:'+server.address().port
  const headers={'X-Humanoit':'settings','Content-Type':'application/json',Origin:url}
  const post=(changes,overrides={})=>fetch(url,{method:'POST',headers:{...headers,...overrides},body:JSON.stringify(changes)})
  const valid={gemini:'gemini-fixture',tripo:'tripo-fixture'}
  assert.equal((await fetch(url)).status,403)
  for(const Origin of ['https://example.com','null','',url+'1']){
    assert.equal((await post(valid,{Origin})).status,403)
  }
  for(const bad of [{},null,[],{other:'test'},{gemini:'two words'},{tripo:42},{gemini:''}]){
    assert.equal((await post(bad)).status,400)
  }
  assert.equal((await post({gemini:'X'.repeat(5000)})).status,413)
  assert.deepEqual(store.read(),{})
  const status={gemini:true,tripo:true}
  assert.deepEqual(await (await post(valid)).json(),status)
  const read=await fetch(url,{headers:{'X-Humanoit':'settings'}})
  assert.equal(read.headers.get('cache-control'),'no-store')
  assert.deepEqual(await read.json(),status)
  assert.deepEqual(await (await post({gemini:null})).json(),{gemini:false,tripo:true})
})

test('live hair and lip services use saved keys, ignore legacy keys and pick up removals',async t=>{
  const {root,dir,store}=await fixture(t)
  await writeFile(join(root,'.env.test'),'GEMINI_API_KEY=unused\nTRIPO_API_KEY=unused\n')
  const config=providerConfig({config:{root,mode:'test'}},keyStore(dir))
  assert.equal(config.GEMINI_API_KEY,undefined)
  assert.equal(config.TRIPO_API_KEY,undefined)
  const lip=createLipService(config)
  const calls=[]
  const hair=createService(config,join(root,'jobs'),async(url,{headers})=>{
    calls.push(headers)
    if(url.includes('generateContent'))return Response.json({candidates:[{content:{parts:[{inlineData:{mimeType:'image/png',data:'AA=='}}]}}]})
    return Response.json({data:{status:'running',progress:10}})
  })
  store.save({gemini:'new-gemini',tripo:'new-tripo'})
  assert.equal(lip.status.available,true)
  assert.equal(hair.status.concept,true)
  assert.equal(hair.status.shape,true)
  await hair.submit('concept',{requestId:crypto.randomUUID(),prompt:'fixture',variant:0})
  await hair.poll('fixture')
  assert.equal(calls[0]['x-goog-api-key'],'new-gemini')
  assert.equal(calls[1].Authorization,'Bearer new-tripo')
  store.save({tripo:null,gemini:null})
  assert.equal(hair.status.shape,false)
  assert.equal(lip.status.available,!!config.FORMA_GOOGLE_PROJECT)
  await assert.rejects(hair.poll('fixture'),/missing API key/)
  assert.equal(calls.length,2)
})

test('integration switches survive restart, retain keys and block disabled provider calls',async t=>{
  const {root,dir,store}=await fixture(t)
  const config=providerConfig({config:{root,mode:'test'}},store)
  config.FORMA_GOOGLE_PROJECT='vertex-project'
  const rejectCall=()=>assert.fail('Unexpected provider call')
  const hair=createService(config,join(root,'jobs'),rejectCall)
  const lips=createLipService(config,rejectCall)
  store.save({gemini:'example',tripo:'test',geminiEnabled:false,tripoEnabled:false})
  assert.deepEqual(keyStore(dir).status(),{gemini:true,tripo:true,geminiEnabled:false,tripoEnabled:false})
  assert.equal(hair.status.concept,false)
  assert.equal(hair.status.shape,false)
  assert.equal(lips.status.available,false)
  await assert.rejects(lips.height({}),/Nano Banana/)
  await assert.rejects(hair.submit('concept',{}),/Nano Banana/)
  await assert.rejects(hair.poll('fixture'),/Enable Tripo/)
  await assert.rejects(hair.submit('shape',{}),/Tripo/)
  for(const bad of [{geminiEnabled:'false'},{tripoMulti:null},{other:true}])assert.throws(()=>store.save(bad))
  store.save({geminiEnabled:true,tripoEnabled:true,geminiHair:false,tripoSingle:false})
  assert.equal(lips.status.available,true)
  assert.equal(hair.status.concept,false)
  assert.equal(hair.status.shape,true)
  assert.equal(hair.status.multi,true)
  assert.equal(hair.status.single,false)
  await assert.rejects(hair.submit('shape',{}),/single-image/)
  store.save({geminiHair:true,geminiLips:false,tripoSingle:true,tripoMulti:false})
  assert.equal(hair.status.concept,true)
  assert.equal(lips.status.available,false)
  await assert.rejects(hair.submit('shape',{key:'lime',extra:{back:'x'}}),/multi-view/)
  assert.equal(config.GEMINI_API_KEY,'example')
  assert.equal(config.TRIPO_API_KEY,'test')
  assert.deepEqual(await readdir(root),['settings'])
})
