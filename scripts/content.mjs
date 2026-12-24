// Maintainer tools. Read the exact approved files, never a directory or archive.
import {companionPaths} from '../services/humanoit-home.mjs'
import {contentItems,bindingKey,contentManifest,manifestRecord,objectName} from '../services/content-catalog.mjs'
import {importContent,libraryStore} from '../services/content-store.ts'
import {readPackFile,readVerified,validate} from '../services/package-store.mjs'
import files from '../services/pack-files.json' with {type:'json'}

const [mode,id,flag,...extra]=process.argv.slice(2)
const item=contentItems.find(entry=>entry.id===id)
if(!item||!['import','publish'].includes(mode)||extra.length||flag&&flag!=='--dry-run')
  throw Error('Expected import or publish, a library ID and optionally --dry-run.')
const paths=companionPaths()
const {pack,root,source}=paths
const store=libraryStore(paths)
const dry=flag==='--dry-run'||process.env.npm_config_dry_run==='true'
const manifest=manifestRecord(item.revision)
const doc=validate(Buffer.from(contentManifest(item)),manifest)
async function localInput(key){
  if(item.bundled&&item.kind==='accessories'){
    const {includedAccessories}=await import('../src/clothing/definitions.js')
    return Buffer.from(JSON.stringify(includedAccessories))
  }
  try{return await readPackFile(key,pack)}
  catch(error){
    if(!source)throw error
    return readPackFile(key,source)
  }
}
const staged=mode==='publish'&&process.env.HUMANOIT_LIBRARY_ROOT
const inputs=await Promise.all(item.keys.map(async(key,index)=>{
  const bytes=staged?await readVerified(staged,files[key].sha256,files[key]):
    key===bindingKey?await (await import('./foot-binding.mjs')).makeFootBinding():
    mode==='import'?await localInput(key):await store.get(item.revision,index)
  const {bytes:size,sha256}=files[key]
  const record={bytes:size,sha256}
  return {record,bytes:validate(bytes,record)}
}))
if(item.preview){
  const {thumb}=JSON.parse(inputs[0].bytes)
  if(!thumb?.startsWith('data:image/jpeg;base64,'))throw Error('Missing JPEG preview.')
  inputs.push({record:item.preview,bytes:validate(Buffer.from(thumb.split(',')[1],'base64'),item.preview)})
}
if(item.kind==='accessories'){
  const {parseAccessories}=await import('../src/content/accessories.js')
  const pack=parseAccessories(inputs[0].bytes.toString('utf8'))
  if(inputs.length!==1||pack.id!==id||pack.version!==item.version||pack.title!==item.title)
    throw Error('Accessory metadata does not match its catalog entry.')
}
console.log(item.title+' v'+item.version+' · '+inputs.length+' files · '+inputs.reduce((n,input)=>n+input.bytes.length,0)+' bytes verified')
if(mode==='publish'&&!item.distributable)throw Error('Redistribution has not been approved.')
if(dry)console.log('Dry run complete. No changes or network requests.')
else if(mode==='import'){
  await importContent(item,root,key=>inputs[item.keys.indexOf(key)].bytes)
  console.log('Installed '+await store.check(item.revision)+' bytes in '+root+'/Library')
}else{
  const {credentials,publishArchive}=await import('./publish-companion.mjs')
  const {libraryObject}=await import('../deploy/bucket.mjs')
  const config=credentials()
  // Publish the manifest only after a complete read-back of every blob.
  for(const {record,bytes} of [...inputs,{record:manifest,bytes:doc}]){
    const object=libraryObject(config,objectName(record))
    await publishArchive(object,{...record,size:record.bytes,contentType:'application/octet-stream'},bytes)
    console.log('Verified '+object.key)
  }
}
