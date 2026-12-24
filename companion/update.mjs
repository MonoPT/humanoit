import {createServer} from 'node:http'
import {lstat,mkdtemp,readFile,realpath,rm} from 'node:fs/promises'
import {basename,dirname,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {pairing} from './pairing.mjs'
import {humanoitPaths} from '../services/humanoit-home.mjs'
import {downloadVerified} from '../services/package-download.ts'
import {unpackRelease} from './unpack.mjs'

const production='https://humanoit.dev'
const limit=20_000_000
export function releaseItem(manifest,expected){
  const item=manifest?.downloads?.[0]
  if(manifest?.protocol!==1||!Array.isArray(manifest.downloads)||manifest.downloads.length!==1||
     item?.platform!=='cli'||item.arch!=='any'||!Number.isSafeInteger(item.size)||item.size<1||item.size>limit||
     typeof expected!=='string'||!/^[a-f0-9]{64}$/.test(expected)||item.sha256!==expected||
     item.file!=='humanoit-companion-cli-'+expected.slice(0,16)+'.zip'||
     typeof item.installerSha256!=='string'||!/^[a-f0-9]{64}$/.test(item.installerSha256))
    throw Error('Unrecognized Companion release.')
  return item
}

async function localFile(path,max){
  const meta=await lstat(path)
  if(!meta.isFile()||meta.size>max||await realpath(path)!==path)throw Error('Invalid local release file.')
  return readFile(path)
}

async function hostedManifest(signal){
  const response=await fetch(production+'/companion/manifest.json',{cache:'no-store',redirect:'error',signal})
  if(!response.ok)throw Error('Companion manifest unavailable.')
  let length=0
  const parts=[]
  for await(const bytes of response.body){
    if((length+=bytes.length)>8192)throw Error('Oversized Companion manifest.')
    parts.push(bytes)
  }
  return JSON.parse(Buffer.concat(parts))
}

// The paired editor supplies only an expected digest. Code always comes
// from the installed release's channel, never a page-selected host or path.
export async function prepareRelease(root,channel,expected,signal){
  const local=join(root,'.local')
  const manifest=channel===production?await hostedManifest(signal):
    JSON.parse(await localFile(join(local,'manifest.json'),8192))
  const item=releaseItem(manifest,expected)
  if(channel!==production)return unpackRelease(root,item,await localFile(join(local,item.file),item.size))
  const temp=await mkdtemp(join(root,'.fetch-'))
  try{
    const path=join(temp,item.file)
    await downloadVerified(path,{url:production+'/companion/'+item.file,bytes:item.size,sha256:item.sha256},()=>{},signal)
    return await unpackRelease(root,item,await readFile(path))
  }finally{await rm(temp,{recursive:true,force:true})}
}

async function channelFor(release){
  try{
    const {origin}=JSON.parse(await localFile(join(release,'companion/origin.json'),1024))
    return origin===production?origin:'manual'
  }catch(e){if(e.code==='ENOENT')return 'local';throw e}
}

// Keep the loopback listener and live grants while replacing the complete
// service module graph. A failed import leaves the old handler in place.
export async function managedServer(release,create,{port=5868,grantFile=humanoitPaths().connections}={}){
  const root=dirname(release),channel=await channelFor(release)
  const grants=pairing(grantFile)
  function service(dir,factory){
    const updates={
      release:basename(dir),channel,
      async prepare(expected,signal){
        const next=await prepareRelease(root,channel,expected,signal)
        if(await channelFor(next)!==channel)throw Error('Companion channel changed.')
        const {companionServer}=await import(pathToFileURL(join(next,'companion/main.mjs')))
        return ()=>{
          const previous=live
          const replacement=service(next,companionServer)
          process.chdir(next)
          live=replacement
          previous.emit('close')
          console.log('Humanoit Companion updated to '+basename(next))
        }
      }
    }
    return factory({grants,updates,port})
  }
  let live=service(release,create)
  const server=createServer({headersTimeout:10000,requestTimeout:60000},(req,res)=>live.emit('request',req,res))
  server.maxConnections=48
  server.once('close',()=>{live.emit('close');grants.clear()})
  return server
}
