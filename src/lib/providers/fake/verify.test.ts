import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { fakeVerify } from './verify'
import { clear, list } from '@/lib/outbox'

beforeEach(() => {
  clear()
  vi.spyOn(console, 'info').mockImplementation(() => {})
})
afterEach(() => {
  clear()
  vi.restoreAllMocks()
})

describe('fake verify', () => {
  it('approves 000000 and nothing else', async () => {
    await expect(fakeVerify.checkVerification('+15555550104', '000000')).resolves.toEqual({ approved: true })
    await expect(fakeVerify.checkVerification('+15555550104', '123456')).resolves.toEqual({ approved: false })
    await expect(fakeVerify.checkVerification('+15555550104', '')).resolves.toEqual({ approved: false })
  })

  it('approves 000000 without a prior start, so personas and scripts need no setup', async () => {
    await expect(fakeVerify.checkVerification('+15555550199', '000000')).resolves.toEqual({ approved: true })
  })

  it('puts the code in the outbox on start', async () => {
    await expect(fakeVerify.startVerification('+15555550104')).resolves.toEqual({ ok: true })

    const [entry] = list({ to: '+15555550104' })
    expect(entry).toMatchObject({ kind: 'verify', to: '+15555550104' })
    expect(entry.body).toContain('000000')
  })
})
