import { describe, expect, it } from 'vitest'
import { cn } from '@/lib/utils'
import { sameNotice } from '../../scripts/licenses.mjs'

describe('Vitest pilot', () => {
  it('resolves the @/lib alias and TypeScript modules', () => {
    const showHidden = false
    expect(cn('px-2 py-1', 'px-4', showHidden && 'hidden')).toBe('py-1 px-4')
  })

  it('compares license notices regardless of CRLF line endings', () => {
    expect(sameNotice('author\r\nterms\r\n', 'author\nterms\n')).toBe(true)
    expect(sameNotice('author\r\n', 'author\nterms\n')).toBe(false)
  })
})
