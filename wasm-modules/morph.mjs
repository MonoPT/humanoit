export function createMorphBlend(instance, length) {
  const { memory, morph_reserve, morph_apply } = instance.exports
  const offset = morph_reserve(length) >>> 0
  if (!offset) throw new RangeError('Could not allocate WebAssembly morph buffers.')
  const stride = length * Float32Array.BYTES_PER_ELEMENT
  const baseBuffer = new Float32Array(memory.buffer, offset, length)
  const deltaBuffer = new Float32Array(memory.buffer, offset + stride, length)
  const resultBuffer = new Float32Array(memory.buffer, offset + 2 * stride, length)

  return {
    setInputs(base, delta) {
      baseBuffer.set(base)
      deltaBuffer.set(delta)
    },
    apply(positions, scale) {
      morph_apply(scale)
      positions.set(resultBuffer)
    },
  }
}
