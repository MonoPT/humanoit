// Shared by package installers. Callers provide fixed, reviewed source entries.
import {createHash,randomUUID} from 'node:crypto'
import {open,rename,rm} from 'node:fs/promises'
import {pipeline} from 'node:stream/promises'
import {createInflateRaw} from 'node:zlib'

export interface BaseDownloadAsset {
  url: string
  bytes: number
  sha256: string
}

export interface PlainDownloadAsset extends BaseDownloadAsset {
  compressed?: undefined
  start?: undefined
  archiveBytes?: undefined
}

export interface CompressedDownloadAsset extends BaseDownloadAsset {
  compressed: number
  start: number
  archiveBytes: number
}

export type DownloadAsset = PlainDownloadAsset | CompressedDownloadAsset

const transferSize=(asset:DownloadAsset):number=>asset.compressed??asset.bytes
function allowedRedirect(original:URL,url:URL):boolean{
  if(url.protocol!=='https:'||url.username||url.password||url.port)return false
  if(url.host===original.host)return true
  if(original.host==='humanoit.dev'&&/^\/companion\/humanoit-companion-cli-[0-9a-f]{16}\.zip$/.test(original.pathname))
    return url.host==='t3.storageapi.dev'||url.host.endsWith('.t3.storageapi.dev')
  if(original.host==='www.dropbox.com')return url.host==='dl.dropboxusercontent.com'||url.host.endsWith('.dl.dropboxusercontent.com')
  return original.host==='huggingface.co'&&url.host.endsWith('.hf.co')
}

export class AssetError extends Error {}

async function request(asset:DownloadAsset,signal:AbortSignal):Promise<ReadableStream<Uint8Array>>{
  const origin=new URL(asset.url),headers:Record<string,string>={'accept-encoding':'identity'}
  const range=asset.compressed!==undefined?asset.start+'-'+(asset.start+asset.compressed-1):undefined
  if(range)headers.range='bytes='+range
  let url=origin
  for(let i=0;i<7;i++){
    const res=await fetch(url,{headers,redirect:'manual',signal})
    if([301,302,303,307,308].includes(res.status)&&res.headers.has('location')){
      await res.body?.cancel()
      url=new URL(res.headers.get('location')!,url)
      if(!allowedRedirect(origin,url))throw new AssetError('Unexpected publisher redirect.')
      continue
    }
    const length=res.headers.get('content-length')
    const valid=range?res.status===206&&res.headers.get('content-range')==='bytes '+range+'/'+asset.archiveBytes:res.status===200
    if(!valid||length!==null&&Number(length)!==transferSize(asset)){
      await res.body?.cancel()
      if(res.status>=500)throw Error('Publisher unavailable.')
      throw new AssetError('Unexpected download response (HTTP '+res.status+').')
    }
    if(!res.body)throw new AssetError('Empty download response.')
    return res.body
  }
  throw new AssetError('Too many publisher redirects.')
}

export async function downloadVerified(
  path:string,
  asset:DownloadAsset,
  update:(transferred:number)=>void,
  signal?:AbortSignal
):Promise<void>{
  const tmp=path+'.'+randomUUID()+'.part'
  const max=transferSize(asset),hash=createHash('sha256')
  const timeout=AbortSignal.timeout(30*60*1000)
  const job=signal?AbortSignal.any([signal,timeout]):timeout
  let transferred=0,written=0
  // Cap both the response and decompressed output, even for chunked HTTP.
  async function* count(source:AsyncIterable<Uint8Array>){
    for await(const chunk of source){
      transferred+=chunk.length
      if(transferred>max)throw new AssetError('Download exceeded expected size.')
      update(transferred)
      yield chunk
    }
  }
  async function* check(source:AsyncIterable<Uint8Array>){
    for await(const chunk of source){
      written+=chunk.length
      if(written>asset.bytes)throw new AssetError('File exceeded expected size.')
      hash.update(chunk)
      yield chunk
    }
  }
  // A lazy createWriteStream can finish opening after cancellation has
  // already removed the path. Own the file before starting any transfer.
  job.throwIfAborted()
  const output=await open(tmp,'wx',0o600)
  try{
    const body=await request(asset,job)
    const decode=asset.compressed!==undefined?[createInflateRaw()]:[]
    await pipeline(body,count,...decode,check,output.createWriteStream(),{signal:job})
    if(transferred!==max||written!==asset.bytes||hash.digest('hex')!==asset.sha256)
      throw new AssetError('Size or SHA-256 verification failed.')
    job.throwIfAborted()
    await rename(tmp,path)
  }finally{
    await output.close()
    await rm(tmp,{force:true})
  }
}
