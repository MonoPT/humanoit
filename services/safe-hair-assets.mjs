import {createHash} from 'node:crypto'
import {createReadStream,lstatSync} from 'node:fs'
import {mkdir,realpath} from 'node:fs/promises'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {AssetError,downloadVerified} from './package-download.ts'
export {downloadVerified} from './package-download.ts'

// These URLs, byte counts and hashes are shipped with the Companion. The
// browser supplies neither source URLs nor filenames. No models ship in the app.
const safe='6d0bada7f0a3f9011337b60675db60b3df7c990c'
const weights='bc491235de69048f2570088000d18e1f600985b1'
const parser='a99b26503a09c8cc0de4aad7057d39ac9224979e'
const dino='bc369b77e60351bf01d13a0bb3a59ed9d05a575b'
const salon='https://www.dropbox.com/s/gsutznb4z58hm93/hairstyles.zip?dl=1'
const face='https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task'

export const hairAssetTerms=Object.freeze([
  {name:'USC-HairSalon',url:'https://huliwenkidkid.github.io/liwenhu.github.io/',
    note:'Internal noncommercial research, evaluation and testing only. No redistribution. Citation and reporting requirements apply.'},
  {name:'Face parsing',url:'https://huggingface.co/jonathandinu/face-parsing#license-and-citation',
    note:'Noncommercial research and education only.'},
  {name:'SAFE-Hair model',url:'https://huggingface.co/WANGAndyYucheng/SAFE-Hair',note:'CC BY-NC 4.0'},
  {name:'SAFE-Hair code',url:'https://github.com/SAFE-Hair/Code/blob/'+safe+'/SAFE-Hair/pyproject.toml',note:'Apache 2.0'},
  {name:'DINOv2',url:'https://huggingface.co/spaces/hugging-apps/safe-hair/blob/'+dino+'/safehair_lib/dinov2/LICENSE',note:'Apache 2.0'},
  {name:'MediaPipe Face Landmarker',url:'https://huggingface.co/litert-community/MediaPipe-FaceLandmarker',note:'Apache 2.0'}
].map(Object.freeze))

const file=(publisher,path,url,bytes,sha256)=>({publisher,path,url,bytes,sha256})
const source=(path,bytes,hash)=>file('SAFE-Hair code','model/source/SAFE-Hair/'+path,
  'https://raw.githubusercontent.com/SAFE-Hair/Code/'+safe+'/SAFE-Hair/'+path,bytes,hash)
const feature=(path,bytes,hash)=>file('DINOv2','features/dinov2/'+path,
  'https://huggingface.co/spaces/hugging-apps/safe-hair/resolve/'+dino+'/safehair_lib/dinov2/'+path,bytes,hash)
const mask=(path,bytes,hash)=>file('Face parsing','assets/face-parsing/'+path,
  'https://huggingface.co/jonathandinu/face-parsing/resolve/'+parser+'/'+path,bytes,hash)
const weight=(path,bytes,hash)=>file('SAFE-Hair model','assets/'+path,
  'https://huggingface.co/WANGAndyYucheng/SAFE-Hair/resolve/'+weights+'/'+path,bytes,hash)

// Raw DEFLATE spans of exactly three members of Hu et al.'s archive. The
// first two styles together cover all 10,000 roots. Never download the full
// archive, unpack arbitrary paths, or ship the source or derived head.
const geometry=(path,start,compressed,bytes,hash)=>({
  ...file('USC-HairSalon','template/raw/'+path,salon,bytes,hash),start,compressed,archiveBytes:3451499650
})
export const hairAssets=Object.freeze([
  geometry('head_model.obj',654,391895,2017536,'5984a5ebd9b42a57525e021b35a948cc15487a61c44f718bc095a2b2044e92da'),
  geometry('strands00001.data',392830,11024458,12012680,'910e4a8a286b95c9878b6135a7de14d047aa55a7340a6da5a1c5ec17e52432f6'),
  geometry('strands00002.data',11417378,10168419,11222660,'de3e8df0c36b09f60e24f797d2a8f40ed76329ab8650fb0aa7e5d798f51c9aa0'),
  file('MediaPipe Face Landmarker','assets/face_landmarker.task',face,3758596,'64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff'),
  source('pyproject.toml',649,'1d8cafd07642a68e73bcfc8d46eb79f418eeb6d42e9f83c8339f1e065199d39e'),
  source('scripts/build_template.py',12892,'613335707a34e03aa6d4fae6e2901f2f3271d4d953eec1b37b34c980368e17bf'),
  source('safe_hair/__init__.py',22,'91447944015cec709e8aa7655f7e9d64e1e4508e7023a57fe3746911c0fc6fed'),
  source('safe_hair/appearance.py',4197,'7098e45860d5905d25bdfaa1fb934e3ffc5d2b73db29f2ebc3d31e441bb23121'),
  source('safe_hair/curl.py',7693,'d227b259917132a50ec9d4f425f1f58b9ce6477c989d93923ff39b44b61ef788'),
  source('safe_hair/data/__init__.py',1,'01ba4719c80b6fe911b091a7c05124b64eeece964e09c058ef8f9805daca546b'),
  source('safe_hair/data/canonicalize.py',5540,'e139563a8ed8d0ce0b6dbffbf355b86f5ed415ac86cf0bab2977e321888db600'),
  source('safe_hair/data/strand_io.py',7705,'ddedb650dc8f98e5133f708f5bf50eb00b02c193b344c5a26bd53340a38a420d'),
  source('safe_hair/export.py',5897,'e82417f2be032e0f57130831b5f149e0b4737e247ebcbb55bfec7496a1f5a5a6'),
  source('safe_hair/infer.py',7671,'1f99ebc125fdbf9b5709b228f8374afbfd241110533dcb795e845fa0f3c1a5e3'),
  source('safe_hair/infer_wild.py',7140,'a43d2a80c75904fd1c151064fb0d3a5cf7186310ad39ec2f4559c53e7ffd97ca'),
  source('safe_hair/models/__init__.py',155,'d350dc48cb6ca26f2a64ea9e714c34d64f43ec80577633cb341b57404665f30d'),
  source('safe_hair/models/common.py',3948,'fc643c203170ead0e9832decf5d9d34d7f0ec95928d0a5958c5034687f367755'),
  source('safe_hair/models/conditioning.py',8742,'2f37bacbbf21ce2c7a4408d0b226739b7f7b5af7ef168df30138782c4fd519b2'),
  source('safe_hair/models/field_ae.py',1489,'e7b0dc7e63a748ec963f4532014bed411bf65d0664538c1eb66a2e443b62c1b9'),
  source('safe_hair/models/flow_net.py',6773,'e2987fdabd9d27aff85b0a32a81e1dba8563bd78762bffc81afb5dec9493c25c'),
  source('safe_hair/models/follicle_decoder.py',3445,'892b7e4ff4add3925126776774c4b4ced1ae6778f1442daaca979b1880e8fb60'),
  source('safe_hair/refine.py',16221,'9a0559ec0a6f35e0109063ea4056aa5afc18262f627603d40b7c12a507adfda5'),
  source('safe_hair/render/__init__.py',157,'a23b497ec28bce6b445c25313eadda282fd380bd53a2ef94502138ed67c488d9'),
  source('safe_hair/render/camera.py',5088,'7fe0851ba95752a7b779df89872c6f475801cae4728225fc58ff16b070f0289c'),
  source('safe_hair/render/strand_raster.py',9009,'f5004be779d518f6753f5ee4e30e9e2d4beb114542079f2069e9850c71236ad4'),
  source('safe_hair/scalp/__init__.py',105,'f1fbabc147a11ea9b3ec48f65bfb03c877d52d12a7db648d237c5fc0f63cd825'),
  source('safe_hair/scalp/template.py',15205,'3f5c4fe401538134c6491e210cacdbb763756b1a4bf26a0e5b5288a611a8d8bf'),
  source('safe_hair/system.py',8261,'5b0e2e9f613eeae4ee4a5a51d5321a0461484e3c6e08d53be6a060eaeeaee65f'),
  source('safe_hair/wild.py',11334,'24e6ce59024692f9ed7149c600e10c42c58bd07fc63be7ab413fc0b488925ef4'),
  feature('LICENSE',11359,'600cc67cc4cb2f5ea317dcfc687ad1c74dc4bec8782bbe9db0afd83513b935b7'),
  feature('__init__.py',218,'0d2b87b7e71c7f7279ccc4b4f8b541d26071425284a0ea01a5a435fac4511cfe'),
  feature('layers/__init__.py',498,'1b55deed39d5ab0b589bef421bbfe06f24a10cd590a0f8403234c9ee4e34109d'),
  feature('layers/attention.py',3298,'79c7be7a452b3aad96698ec38d5d5150b9f4d8ac084fa93324510dc9f624775d'),
  feature('layers/block.py',11609,'60c0ac7dfa4474be313fabfa5a23d82faf6f0cecd4e720a88be35de9788cb636'),
  feature('layers/dino_head.py',2007,'9fdb1fa61c0609dc0876f711f9d0d828c33bf9fd972aab3d9c968d44e16b98d1'),
  feature('layers/drop_path.py',1157,'b9f8236e86054b9d9a71275efcad2a9ecaa1f86b529d4b8d6109ddb5e806f67a'),
  feature('layers/layer_scale.py',1097,'dadd5aafe178f1bf72a205a02a6645c7e635cacbad585d4a7369c200c6e89135'),
  feature('layers/mlp.py',1269,'255825c73b60a916dd00eb1e38aacbcdbf316e40d6a005efb46e245b7edb43aa'),
  feature('layers/patch_embed.py',2829,'40da6add3d811198ea3e17cb99cdd4e5cda59e369efbbe3d18d89308618cf142'),
  feature('layers/swiglu_ffn.py',3200,'e46d2948fb97e497cf991ff82ce30cb59b59fdf2e12a19568417113716b4f119'),
  feature('models/__init__.py',1574,'b93329ce676f3eb0c9a7790d1b3b2b114a0855ea8dc76e32e262d1a7dc6c55ae'),
  feature('models/vision_transformer.py',16433,'5ce6daea0202d441ee1893402446e1ad7a99c4779a509c235a6de50e6b72615c'),
  mask('config.json',1689,'01d82e818569beda6aec804642e34ce187bed43326337d52ce370ff015964d68'),
  mask('preprocessor_config.json',374,'e5a25d8fc054bf780be930e161b47d188bec1b0bf0a44fd5fdfb3f3312c0be0b'),
  mask('model.safetensors',338580732,'c2bec795a8c243db71bd95be538fd62559003566466c71237e45c99b920f4b62'),
  weight('curl_bank.npz',24427667,'f4555061c4d0ccd217073a0adb7af947af17a2b359655a63819e002e9f882b82'),
  weight('safehair_hair20k.pt',778155526,'bbb1edfd0abfb1bf16ecd806aabd5d37f368c1b49d3cb958bd9a568b9813974e'),
].map(Object.freeze))
const transferSize=asset=>asset.compressed??asset.bytes
export const hairAssetBytes=hairAssets.reduce((n,asset)=>n+transferSize(asset),0)

function hasSize(path,asset){
  const info=lstatSync(path,{throwIfNoEntry:false})
  return !!info?.isFile()&&info.size===asset.bytes
}

// Fast readiness check for status polling. The full check reads over 1 GB.
export function hasHairAssets(home){
  try{return hairAssets.every(asset=>hasSize(join(home,asset.path),asset))}
  catch{return false}
}

async function verified(path,asset,signal){
  if(!hasSize(path,asset))return false
  const hash=createHash('sha256')
  for await(const chunk of createReadStream(path,{signal,highWaterMark:1024*1024}))hash.update(chunk)
  return hash.digest('hex')===asset.sha256
}

export async function verifyHairAssets(home,signal){
  try{
    for(const asset of hairAssets)if(!await verified(join(home,asset.path),asset,signal))return false
    return true
  }catch{return false}
}

function label(asset){
  if(asset.compressed)return 'the USC-HairSalon template inputs'
  if(asset.path.startsWith('model/'))return 'SAFE-Hair source files'
  if(asset.path.startsWith('features/'))return 'DINOv2 source files'
  if(asset.path.startsWith('assets/face-parsing/'))return 'the face parsing model'
  if(asset.path.endsWith('.task'))return 'the face landmark model'
  if(asset.path.endsWith('.npz'))return 'the curl library'
  return 'the SAFE-Hair model'
}

// Reuse complete files after interrupted setup. Never publish a partial or
// unverified file at a path imported by Python.
export async function installHairAssets(home,{progress,signal}={}){
  let done=0
  signal?.throwIfAborted()
  await mkdir(home,{recursive:true,mode:0o700})
  const root=await realpath(home)
  for(const asset of hairAssets){
    signal?.throwIfAborted()
    const path=join(home,asset.path),name=label(asset)
    const report=(message,offset=0)=>progress?.({message,bytes:done+offset,totalBytes:hairAssetBytes})
    // Reject linked parent directories before writing publisher files.
    let dir=root
    for(const name of asset.path.split('/').slice(0,-1)){
      dir=join(dir,name)
      await mkdir(dir,{recursive:true,mode:0o700})
      if(await realpath(dir)!==dir)throw Error('Unexpected SAFE-Hair package link.')
    }
    report('Checking '+name)
    if(!await verified(path,asset,signal)){
      const message='Downloading '+name
      for(let attempt=0;;attempt++){
        try{
          report(message)
          await downloadVerified(path,asset,n=>report(message,n),signal)
          break
        }catch(error){
          signal?.throwIfAborted()
          // Preserve filesystem error codes for the setup service. Never
          // forward private paths or signed CDN addresses to the web UI.
          if(error.code&&error.syscall)throw error
          if(error instanceof AssetError)throw Error('Could not install '+name+'. '+error.message)
          if(attempt===2)throw Error('Could not download '+name+'. Check your connection and retry.')
          report('Retrying '+name)
          await delay(1000*(attempt+1),undefined,{signal})
        }
      }
    }
    done+=transferSize(asset)
  }
  progress?.({message:'Verified SAFE-Hair assets',bytes:done,totalBytes:hairAssetBytes})
}
