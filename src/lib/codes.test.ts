import { describe, it, expect } from 'vitest'
import { createHash } from 'node:crypto'
import { newCode, hashCode } from './codes'

describe('newCode', () => {
  it('is 128 random bits as unpadded base64url (22 characters)', () => {
    const code = newCode()
    expect(code).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(Buffer.from(code, 'base64url')).toHaveLength(16)
  })

  it('does not repeat', () => {
    const codes = new Set(Array.from({ length: 1000 }, () => newCode()))
    expect(codes.size).toBe(1000)
  })
})

describe('hashCode', () => {
  it('is the sha256 hex of the code, so only the hash is ever stored', () => {
    const want = createHash('sha256').update('DEVINVITE0000000000000', 'utf8').digest('hex')
    expect(hashCode('DEVINVITE0000000000000')).toBe(want)
    expect(hashCode('DEVINVITE0000000000000')).toMatch(/^[0-9a-f]{64}$/)
  })

  it('is case-sensitive, as base64url codes are', () => {
    expect(hashCode('abc')).not.toBe(hashCode('ABC'))
  })
})
