import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { fakeEmail } from './email'
import { clear, list } from '@/lib/outbox'

const fetchMock = vi.fn<typeof fetch>()

beforeEach(() => {
  clear()
  vi.stubGlobal('fetch', fetchMock)
  vi.spyOn(console, 'info').mockImplementation(() => {})
})
afterEach(() => {
  clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('fake email', () => {
  it('lands the email in the dev outbox as kind "email", to its address, with its key, and calls nobody', async () => {
    const result = await fakeEmail.send({
      to: 'dev@example.com',
      subject: 'Report rep_1',
      text: 'Report: rep_1\nMessage: msg_1',
      idempotencyKey: 'report-email:rep_1',
    })

    expect(result).toEqual({ ok: true })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(list()).toEqual([
      expect.objectContaining({
        kind: 'email',
        to: 'dev@example.com',
        body: 'Report rep_1\n\nReport: rep_1\nMessage: msg_1',
        key: 'report-email:rep_1',
      }),
    ])
  })
})
