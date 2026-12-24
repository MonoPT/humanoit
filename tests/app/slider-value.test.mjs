import test from 'node:test'
import assert from 'node:assert/strict'
import {resolveTypedSliderValue,sliderHardBounds} from '../../src/app/slider-value.js'

// Head scale: normal slider range 0.8-1.3, downstream supports 0.5-2.5.
const headScale={min:.8,max:1.3,hardMin:.5,hardMax:2.5}

test('typed value inside the range is not out of range',()=>{
  const r=resolveTypedSliderValue(1.2,headScale,{step:.01})
  assert.equal(r.outOfRange,false)
  assert.equal(r.limit,null)
  assert.equal(r.value,1.2)
})

test('confirmed out-of-range value is kept with step rounding',()=>{
  const r=resolveTypedSliderValue(2.004,headScale,{step:.01})
  assert.equal(r.outOfRange,true)
  assert.equal(r.limit,1.3)
  assert.equal(r.capped,false)
  assert.equal(r.value,2)
})

test('cancelled out-of-range value falls back to the slider limit',()=>{
  assert.equal(resolveTypedSliderValue(2,headScale,{step:.01}).limit,1.3)
  assert.equal(resolveTypedSliderValue(.6,headScale,{step:.01}).limit,.8)
})

test('hard cap stops typo-sized values',()=>{
  const high=resolveTypedSliderValue(20,headScale,{step:.01})
  assert.equal(high.capped,true)
  assert.equal(high.value,2.5)
  const low=resolveTypedSliderValue(.1,headScale,{step:.01})
  assert.equal(low.capped,true)
  assert.equal(low.value,.5)
})

test('default hard bound extends four spans past each limit',()=>{
  assert.deepEqual(sliderHardBounds({min:0,max:100}),{hardMin:0,hardMax:500})
  assert.deepEqual(sliderHardBounds({min:-100,max:100}),{hardMin:-900,hardMax:900})
  const r=resolveTypedSliderValue(5000,{min:0,max:100})
  assert.equal(r.capped,true)
  assert.equal(r.value,500)
})

test('non-finite typed values are rejected',()=>{
  assert.equal(resolveTypedSliderValue(Number.NaN,headScale),null)
  assert.equal(resolveTypedSliderValue(Number.POSITIVE_INFINITY,headScale),null)
})
