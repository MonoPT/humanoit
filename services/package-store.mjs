// @ts-check
import {createHash} from 'node:crypto'
import {constants} from 'node:fs'
import {open,realpath,stat} from 'node:fs/promises'
import {join} from 'node:path'
import {generatedKeys,managedFolder} from './character-catalog.mjs'
import {contentFiles} from './content-catalog.mjs'
import {epicRoot,modelRoot} from './epic-paths.mjs'
import files from './pack-files.json' with {type:'json'}
import {expectedHash,matchesHash,entries,managed,conversions} from './package-catalog.mjs'

/** @typedef {import('./package-catalog.mjs').PackFileRecord} PackFileRecord */
/** @type {Record<string, PackFileRecord>} */
const fileTable=files
/** @type {Record<string, {path: string, key?: string, bytes: number, sha256?: string}>} */
const managedTable=/** @type {Record<string, {path: string, key?: string, bytes: number, sha256?: string}>} */ (/** @type {unknown} */ (managed))

export {modelRoot}
/**
 * @template {Uint8Array} T
 * @param {T} bytes
 * @param {PackFileRecord} record
 * @returns {T}
 */
export function validate(bytes,record){
  if(!matchesHash(record,bytes.length,createHash('sha256').update(bytes).digest('hex')))
    throw Error('Package checksum mismatch.')
  return bytes
}

/**
 * @param {string} root
 * @param {string} key
 * @returns {Promise<string>}
 */
async function pathFor(root,key){
  const path=join(await realpath(root),key)
  if(await realpath(path)!==path)throw Error('Unexpected package link.')
  return path
}

/**
 * @param {string} root
 * @param {string} key
 * @param {PackFileRecord} record
 * @returns {Promise<Buffer>}
 */
export async function readVerified(root,key,record){
  const path=await pathFor(root,key)
  const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
  try{
    const info=await file.stat()
    if(!info.isFile()||!expectedHash(record,info.size))throw Error('Unexpected file size.')
    return validate(await file.readFile(),record)
  }finally{await file.close()}
}
/**
 * @param {string} key
 * @param {string} [root]
 * @returns {Promise<Buffer>}
 */
export function readPackFile(key,root=epicRoot){
  if(!Object.hasOwn(fileTable,key))throw Error('Unknown package file.')
  return readVerified(root,key,fileTable[key])
}
/**
 * @param {string} id
 * @param {string} [root]
 * @returns {Promise<Buffer>}
 */
export function readModel(id,root=modelRoot){
  if(!Object.hasOwn(managedTable,id))throw Error('Unknown package.')
  const item=managedTable[id]
  return readVerified(root,item.path,item.key?fileTable[item.key]:/** @type {PackFileRecord} */ (item))
}

const supplements=new Map(Object.entries(conversions).map(([id,item])=>[item.key,id]))
const extras=entries.filter(([key])=>!generatedKeys.has(key))
/** @param {string} key */
const libraryPath=key=>join('Library',fileTable[key].sha256)
/**
 * @param {string} key
 * @param {string | undefined} pack
 * @param {string} [root]
 * @param {string} [source]
 * @returns {Promise<Buffer>}
 */
export async function readMountedFile(key,pack,root=modelRoot,source){
  if(contentFiles.has(key)){
    try{return await readVerified(root,libraryPath(key),fileTable[key])}
    catch{/* An authorized local pack can also provide the same pinned file. */}
  }
  try{return await readPackFile(key,pack)}
  catch(error){
    const group=generatedKeys.get(key)
    if(group)return readVerified(root,join(managedFolder,group,key),fileTable[key])
    const id=supplements.get(key)
    if(id){
      try{return await readModel(id,root)}
      catch(e){if(!source)throw e}
    }
    // Read each optional input in place only if no installed copy is valid.
    if(source)return readPackFile(key,source)
    throw error
  }
}
/**
 * @param {string} id
 * @param {string | undefined} pack
 * @param {string} [root]
 * @param {string} [source]
 * @returns {Promise<Buffer>}
 */
export function readMountedModel(id,pack,root,source){
  if(!Object.hasOwn(managedTable,id))throw Error('Unknown package.')
  const {key}=managedTable[id]
  return key?readMountedFile(key,pack,root,source):readModel(id,root)
}

// Presence is cheap. Verify again against the pinned hash on every read.
/**
 * @param {string} root
 * @param {ReadonlyArray<[string, PackFileRecord]>} selection
 * @param {(key: string) => string} [location]
 * @returns {Promise<string[]>}
 */
async function discover(root,selection,location=key=>key){
  const present=await Promise.all(selection.map(async([key,record])=>{
    try{
      const info=await stat(await pathFor(root,location(key)))
      if(info.isFile()&&expectedHash(record,info.size))return key
    }catch{}
  }))
  return present.filter(/** @returns {key is string} */ key=>typeof key==='string')
}
export const availableFiles=(root=epicRoot)=>discover(root,entries)

// Discovery only. readMountedFile checks the full digest before every use.
/**
 * @param {string} [pack]
 * @param {string} [root]
 * @param {string} [source]
 * @returns {Promise<string[]>}
 */
export async function availableMountedFiles(pack=epicRoot,root=modelRoot,source){
  const present=new Set(await availableFiles(pack))
  if(source)for(const key of await discover(source,extras))present.add(key)
  const library=[...contentFiles.keys()].map(key=>/** @type {[string, PackFileRecord]} */ ([key,fileTable[key]]))
  for(const key of await discover(root,library,libraryPath))present.add(key)
  await Promise.all([...generatedKeys].map(async([key,id])=>{
    if(present.has(key))return
    try{
      const info=await stat(await pathFor(root,join(managedFolder,id,key)))
      if(info.isFile()&&expectedHash(fileTable[key],info.size))present.add(key)
    }catch{}
  }))
  return [...present]
}
