import {stageLocalCompanion} from '../scripts/local-companion.mjs'
import {buildCli} from '../companion/cli-build.mjs'
import {compileWasm,wasmArtifacts} from '../wasm-modules/build.mjs'
import {readFile,realpath} from 'node:fs/promises'
import {relative,resolve,sep} from 'node:path'

// Vite's default recursive public/ copy includes ignored files. Only these
// named files may accompany the compiled editor on a dedicated static host.
export function webAssets(downloads=true,wasm=false){
  return {
    name:'humanoit-web-assets',apply:'build',
    // Both npm run dev and a direct rebuild can replace the live local site.
    // Never publish hosted, test or export builds to the local update channel.
    async writeBundle({dir}){
      if(downloads&&!process.env.HUMANOIT_EDITOR_ORIGIN&&dir&&resolve(dir)===resolve('output/web')){
        if(await realpath(dir)!==resolve(dir))throw Error('Unexpected linked output directory.')
        await stageLocalCompanion(dir)
      }
    },
    async buildStart(){
      if(wasm){
        compileWasm()
        for(const [fileName,artifact] of wasmArtifacts){
          this.emitFile({type:'asset',fileName,source:await readFile(artifact)})
        }
      }
      if(downloads)await buildCli(asset=>this.emitFile(asset),process.env.HUMANOIT_EDITOR_ORIGIN)
      const root=await realpath('public')
      const manifest=await readFile(new URL('./web-assets.txt',import.meta.url),'utf8')
      for(const fileName of manifest.trim().split(/\r?\n/)){
        const file=resolve(root,fileName)
        if(fileName.startsWith('.')||relative(root,file).split(sep).join('/')!==fileName||await realpath(file)!==file)throw Error('Unexpected web asset '+fileName)
        this.emitFile({type:'asset',fileName,source:await readFile(file)})
      }
    }
  }
}
