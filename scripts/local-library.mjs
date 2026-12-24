import {join} from 'node:path'
import {companionPaths} from '../services/humanoit-home.mjs'
import files from '../services/pack-files.json' with {type:'json'}
import {contentItems,localFeet,manifestRecord} from '../services/content-catalog.mjs'
import {importContent} from '../services/content-store.ts'
import {readVerified,readPackFile} from '../services/package-store.mjs'

// An already-running Companion may predate these authorised local inputs.
// Index only complete pinned sets from the configured private pack. Never
// copy an arbitrary directory or include local objects in the site build.
export async function indexLocalLibrary({pack,root,source}=companionPaths(),items=[...contentItems,...localFeet]){
  for(const item of items){
    if(item.distributable||item.bundled)continue
    const record=manifestRecord(item.revision)
    const read=key=>readPackFile(key,pack).catch(error=>{
      if(!source)throw error
      return readPackFile(key,source)
    })
    try{
      await readVerified(root,join('Library',record.sha256),record)
      for(const key of item.keys)await readVerified(root,join('Library',files[key].sha256),files[key])
      continue
    }catch{/* The cached revision is missing or incomplete. */}
    try{
      const inputs=await Promise.all(item.keys.map(read))
      await importContent(item,root,key=>inputs[item.keys.indexOf(key)])
      console.log('Indexed private library package',item.title)
    }catch(error){
      if(error.code!=='ENOENT')console.warn('Could not index '+item.title,error.message)
    }
  }
}
