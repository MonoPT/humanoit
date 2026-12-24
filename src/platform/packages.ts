import {setPackageInventory} from './pack-reader.js'
import {inventory,packageBase,type GroupId,type PackageInventoryGroup} from '../../services/package-catalog.mjs'
import {web} from './host.js'
import {currentCompanion,localFetch} from './companion.js'

export interface PackageStatus {
  groups: Record<GroupId, PackageInventoryGroup>
  native?: boolean
  installed?: unknown
}

let mounted:PackageStatus|undefined
export function mountPackages(present:Iterable<string>,native?:boolean):void{
  setPackageInventory(present)
  mounted={groups:inventory(present),native}
}
// Only skip a read when this workspace knows that exact file is absent.
// The local server and standalone workers may have no mounted inventory.
export const missingPackageFile=(group:GroupId,key:string):boolean=>mounted?.groups[group]?.missing.includes(key)??false
export const nativePack=():boolean=>!!mounted?.native
export async function packageStatus(signal?:AbortSignal):Promise<PackageStatus|undefined>{
  const companion=currentCompanion()
  if(web&&!companion?.connected)return mounted
  if(web&&companion&&!companion.enabled('packages'))await companion.checkNative(signal??new AbortController().signal,['packages'])
  const response=await localFetch('packages',packageBase,{signal,cache:'no-store'},{interactive:false})
  if(!response.ok||!response.headers.get('content-type')?.includes('application/json'))
    throw Error('Update the local service and check again.')
  const {present,installed}=await response.json() as {present:Iterable<string>,installed?:unknown}
  return {groups:mounted&&!mounted.native?mounted.groups:inventory(present),installed}
}
