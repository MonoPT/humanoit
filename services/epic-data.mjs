// Read generated data without executing code from the local workspace.
import {readFileSync,realpathSync,statSync} from 'node:fs'
import {join} from 'node:path'
import {parseTable} from '../src/platform/table.ts'
import {generatedKeys,managedFolder} from './character-catalog.mjs'
import {epicRoot} from './epic-paths.mjs'
import tables from './epic-tables.json' with {type:'json'}
import files from './pack-files.json' with {type:'json'}
import {expectedHash,atlasKey,contactKey,conversions,textileKeys} from './package-catalog.mjs'
import {validate,modelRoot} from './package-store.mjs'

function verified(root,key,name=key){
  const file=join(realpathSync(root),name)
  if(realpathSync(file)!==file||!expectedHash(files[key],statSync(file).size))throw Error('Unexpected table file.')
  return validate(readFileSync(file),files[key])
}
const table=(...args)=>verified(...args).toString('utf8')
export function loadTables(root=epicRoot,models=modelRoot,profile){
  function readTable(key){
    const name='Tables/'+key
    try{return table(root,name)}
    catch(error){
      const group=generatedKeys.get(name)
      if(!group)throw error
      return table(models,name,join(managedFolder,group,name))
    }
  }
  const data=Object.fromEntries(tables.filter(key=>!profile?.has('Tables/'+key)).map(key=>[key,parseTable(key,readTable(key))]))
  // Worker contacts and geometry need synchronous access. Only literal
  // verified data crosses this boundary, never a generated JS module.
  for(const key of [atlasKey,contactKey]){
    try{data[key]=table(root,key)}catch{/* An unavailable add-on must not block standard editing. */}
  }
  if(!data[atlasKey]){
    try{data[atlasKey]=table(models,atlasKey,conversions.anatomy.path)}catch{}
  }
  // Only pass verified file names to the editor. Image bytes stay in the
  // private store until a worn garment requests them through epic-local.
  const present=textileKeys.filter(key=>{
    try{verified(root,key);return true}catch{return false}
  })
  if(present.length)data.textiles=present
  return data
}
