// Typed slider values may leave the slider's normal range after the user
// confirms (see issue #128), but a hard bound still catches typos such as an
// extra zero. By default the hard bound extends four slider spans past each
// limit, so a 0-100 slider caps at 500. A control can declare tighter
// hardMin/hardMax values when downstream code only supports a narrower
// exaggerated range (for example Head scale, which is capped at 2.5x).
export function sliderHardBounds(control){
  const {min,max}=control
  const span=max-min>0?max-min:Math.max(Math.abs(max),1)
  let hardMin=Number.isFinite(control.hardMin)?Math.min(control.hardMin,min):min-4*span
  let hardMax=Number.isFinite(control.hardMax)?Math.max(control.hardMax,max):max+4*span
  // A control that never goes below zero should not accept a negative
  // exaggerated value unless it explicitly declares a negative hardMin.
  if(min>=0&&!Number.isFinite(control.hardMin))hardMin=Math.max(0,hardMin)
  return {hardMin,hardMax}
}

const clamp=(v,min,max)=>Math.min(max,Math.max(min,v))
const round6=v=>Number(v.toFixed(6))

// Resolve a manually typed value. Returns null for non-finite input.
// `limit` is the normal slider limit on the side the user crossed (the value
// used when the confirmation is cancelled), `value` is the confirmed value
// after step rounding and the hard cap, and `capped` says the hard cap
// changed what the user typed.
export function resolveTypedSliderValue(v,control,{step=1,continuous=false}={}){
  if(!Number.isFinite(v))return null
  const {min,max}=control
  const {hardMin,hardMax}=sliderHardBounds(control)
  const limit=v<min?min:v>max?max:null
  const cappedValue=clamp(v,hardMin,hardMax)
  const stepped=continuous?cappedValue:round6(step*Math.round(cappedValue/step))
  return {
    value:clamp(stepped,hardMin,hardMax),
    limit,
    outOfRange:limit!==null,
    capped:cappedValue!==v,
    hardMin,
    hardMax
  }
}
