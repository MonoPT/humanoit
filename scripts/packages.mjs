// Inspect or import a prepared pack. Never run code, acquire credentials,
// download a restricted package, or replace an existing user's files.
import {lstat,mkdir,realpath,rename,rm,writeFile,mkdtemp} from 'node:fs/promises'
import {dirname,join,resolve} from 'node:path'
import {localFeet} from '../services/content-catalog.mjs'
import {importContent} from '../services/content-store.ts'
import {companionPaths} from '../services/humanoit-home.mjs'
import {epicRoot} from '../services/epic-paths.mjs'
import {availableFiles,availableMountedFiles,readPackFile,readMountedFile,readModel,readVerified} from '../services/package-store.mjs'
import files from '../services/pack-files.json' with {type:'json'}
import {entries,groups,inventory,managed,textileKeys} from '../services/package-catalog.mjs'
import {missingCharacter,generatedKeys} from '../services/character-catalog.mjs'
import {fileURLToPath} from 'node:url'

export async function checkPack(root,report=console.log,mounted=false,models,source){
  const present=mounted?await availableMountedFiles(root,models,source):await availableFiles(root)
  const verified=[]
  if(mounted)for(const [id,item] of Object.entries(managed)){
    if(item.key&&!present.includes(item.key)&&await readModel(id,models).then(()=>true,()=>false))present.push(item.key)
  }
  for(const [key] of entries){
    if(!present.includes(key)){
      if(!await lstat(join(root,key)).catch(e=>{if(e.code!=='ENOENT')throw e}))continue
      present.push(key)
    }
    try{
      if(mounted)await readMountedFile(key,root,models,source)
      else await readPackFile(key,root)
      verified.push(key)
    }
    catch{report('Failed integrity check · '+key)}
  }
  const status=inventory(verified)
  for(const [id,{count,missing,bytes}] of Object.entries(status)){
    report(groups[id].title+' · '+(count-missing.length)+'/'+count+' verified · '+(bytes/1e6).toFixed(2)+' MB'+
      (id==='character'?' · required':' · optional'))
    if(id==='character'||missing.length<count){
      for(const key of missing){
        report('  '+(generatedKeys.has(key)?'Set up '+generatedKeys.get(key):'Missing or incompatible')+' · '+key)
      }
    }
  }
  return {status,verified,valid:!missingCharacter(verified).length&&verified.length===present.length}
}

export async function importPack(source,target,{partial=false}={}){
  source=await realpath(source)
  target=resolve(target)
  if(await lstat(target).catch(e=>{if(e.code!=='ENOENT')throw e}))
    throw Error('Destination already exists. Choose a new folder. No files were replaced.')
  const found=await availableFiles(source)
  for(const [key] of entries){
    if(!found.includes(key)&&await lstat(join(source,key)).catch(e=>{if(e.code!=='ENOENT')throw e}))
      throw Error('Incompatible file or unsupported link · '+key)
  }
  if(!partial&&missingCharacter(found).length)throw Error('Missing or incompatible Runtime or Tables. Check this pack first.')
  if(!found.length)throw Error('No recognized package files found.')
  await mkdir(dirname(target),{recursive:true,mode:0o700})
  const temp=await mkdtemp(join(dirname(target),'.pack-'))
  try{
    let count=0
    for(const [key] of entries){
      if(!found.includes(key))continue
      const bytes=await readPackFile(key,source)
      const path=join(temp,key)
      await mkdir(dirname(path),{recursive:true,mode:0o700})
      await writeFile(path,bytes,{flag:'wx',mode:0o600})
      process.stderr.write('\rVerified '+(++count)+' / '+found.length+' files')
    }
    await rename(temp,target)
    process.stderr.write('\n')
  }finally{await rm(temp,{force:true,recursive:true})}
}

// Add only this group to a populated private pack. Resolve each source
// against its pin, never copy the whole folder or overwrite an existing set.
export function importTextiles(source,root=epicRoot){
  return importAddon(source,root,'textiles',textileKeys)
}
export function importFootsie(source,root=epicRoot,profile=false){
  const group=profile?'footsie2-profile':'footsie2'
  return importAddon(source,root,group,localFeet.find(item=>item.id===group).keys)
}
async function importAddon(source,root,group,keys){
  const prefix='Addons/'+group+'/'
  const records=[]
  for(const key of keys){
    const name=key.slice(prefix.length)
    if(!key.startsWith(prefix)||!/^[a-z0-9-]+\.(png|json|bin)$/.test(name))throw Error('Unexpected add-on path.')
    records.push([name,await readVerified(source,name,files[key])])
  }
  if(!records.length)throw Error('Missing add-on catalog.')
  await mkdir(root,{recursive:true,mode:0o700})
  const parent=join(await realpath(root),'Addons')
  await mkdir(parent,{recursive:true,mode:0o700})
  if(await realpath(parent)!==parent)throw Error('Unexpected package link.')
  const target=join(parent,group)
  if(await lstat(target).catch(e=>{if(e.code!=='ENOENT')throw e}))
    throw Error('Add-on folder already exists. No files were replaced.')
  const temp=await mkdtemp(join(parent,'.'+group+'-'))
  try{
    for(const [name,data] of records)await writeFile(join(temp,name),data,{mode:0o600,flag:'wx'})
    await rename(temp,target)
  }finally{await rm(temp,{force:true,recursive:true})}
  return target
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [action,dir,target]=process.argv.slice(2)
  if(['import-footsie2','import-footsie2-profile'].includes(action)&&dir){
    const item=localFeet.find(item=>item.id===action.slice('import-'.length))
    await importFootsie(dir,epicRoot,item.id==='footsie2-profile')
    await importContent(item,companionPaths().root,key=>readPackFile(key,epicRoot))
    console.log('Installed verified local library package',item.title)
  }else if(action==='import-textiles'&&dir){
    console.log('Verified local textile maps at',await importTextiles(dir))
  }else if(['import','import-parts'].includes(action)&&dir){
    await importPack(dir,target??epicRoot,{partial:action==='import-parts'})
    console.log('Prepared local pack at '+(target??epicRoot))
  }else if(action==='check'){
    const installation=companionPaths()
    const {valid,status:groups}=await checkPack(dir??installation.pack,console.log,!dir,installation.root,installation.source)
    for(const [id,item] of Object.entries(managed)){
      if(item.key&&(dir||!groups[id].missing.length))continue
      const status=await readModel(id,installation.root).then(()=>'verified',()=>'available for setup')
      console.log(item.title+' · '+status+' · optional')
    }
    if(!valid)process.exitCode=1
  }else throw Error('Use check [pack], import <prepared-pack> [new-destination], import-textiles <folder>, import-footsie2 <runtime> or import-footsie2-profile <folder>.')
}
