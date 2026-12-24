import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {strToU8,zipSync} from 'fflate'
import {valid,validAsset,validate,validateGlb} from '../../src/platform/project-file.ts'

const sha256=async bytes=>createHash('sha256').update(bytes).digest('hex')

function makeGlb(totalBytes=20,jsonChunkLength=0,magic=0x46546c67){
  const bytes=new Uint8Array(totalBytes)
  const view=new DataView(bytes.buffer)
  view.setUint32(0,magic,true)
  view.setUint32(4,2,true)
  view.setUint32(8,totalBytes,true)
  view.setUint32(12,jsonChunkLength,true)
  view.setUint32(16,0x4e4f534a,true)
  return bytes
}

test('valid and validAsset check filenames safely',()=>{
  assert.equal(valid('hero.humanoit'),true)
  assert.equal(valid('hero.ULTRAHUMAN'),true)
  assert.equal(valid('.hidden.humanoit'),false)
  assert.equal(valid('bad/name.humanoit'),false)
  assert.equal(valid('CON.humanoit'),false)
  assert.equal(valid('hero.glb'),false)
  assert.equal(validAsset('model.glb'),true)
  assert.equal(validAsset('model.GLB'),true)
  assert.equal(validAsset('model.obj'),true)
  assert.equal(validAsset('model.fbx'),false)
})

test('validateGlb accepts valid GLB headers including uppercase extension',()=>{
  assert.doesNotThrow(()=>validateGlb('model.glb',makeGlb()))
  assert.doesNotThrow(()=>validateGlb('model.GLB',makeGlb()))
  assert.throws(()=>validateGlb('model.obj',makeGlb()),{status:400})
  assert.throws(()=>validateGlb('model.glb',makeGlb(20,0,0x12345678)),{status:400})
  assert.throws(()=>validateGlb('model.glb',new Uint8Array(12)),{status:400})
})

test('validate verifies project archive integrity and rejects missing entries',async()=>{
  const faces=strToU8('{"items":[]}')
  const faceHash=await sha256(faces)
  const project=strToU8(JSON.stringify({preset:'base',faceLibraryHash:faceHash}))
  const thumb=new Uint8Array([255,216,255,224])

  const good=zipSync({'project.json':project,'faces.json':faces,'thumbnail.jpg':thumb})
  assert.equal(await validate(good,sha256),true)

  const noThumb=zipSync({'project.json':project,'faces.json':faces})
  assert.equal(await validate(noThumb,sha256),false)

  // Previously passed undefined into digest() when faceLibraryHash was set without faces.json.
  const missingFaces=zipSync({'project.json':project})
  let calls=0
  await assert.rejects(
    validate(missingFaces,async bytes=>{
      calls++
      assert.ok(bytes instanceof Uint8Array)
      return sha256(bytes)
    }),
    {status:400}
  )
  assert.equal(calls,0)

  const badHash=zipSync({'project.json':project,'faces.json':strToU8('{"items":[1]}')})
  await assert.rejects(validate(badHash,sha256),{status:400})

  const missingProject=zipSync({'faces.json':faces})
  await assert.rejects(validate(missingProject,sha256),{status:400})
})
