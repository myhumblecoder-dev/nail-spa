import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/notices', () => ({ claim: vi.fn(), markSent: vi.fn(), markFailed: vi.fn() }))
vi.mock('@/lib/providers', () => ({ getProviders: vi.fn() }))

import { claim, markFailed, markSent } from '@/lib/notices'
import { getProviders } from '@/lib/providers'
import { resendEmail, sendEmailOnce } from './email'

const send = vi.fn()
const MESSAGE = { to: 'dev@example.com', subject: 'Report rep_1', text: 'Report: rep_1' }
const row = (channel = 'email') => ({ id: 'n1', key: 'report-email:rep_1', channel, status: 'claimed', attempts: 0 })

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(getProviders).mockReturnValue({ email: { send } } as never)
  vi.mocked(claim).mockResolvedValue(row() as never)
  send.mockResolvedValue({ ok: true })
})

describe('sendEmailOnce: one email per key, through the Notice ledger (ADR 0055, ADR 0114)', () => {
  it('claims the key for the email channel, sends with the key as the idempotency key, and marks it sent', async () => {
    expect(await sendEmailOnce('report-email:rep_1', MESSAGE)).toEqual({ status: 'sent' })

    // Stored with the claim, so the tick can resend it as it was (ADR 0117).
    expect(claim).toHaveBeenCalledWith('report-email:rep_1', 'email', { kind: 'email', ...MESSAGE })
    expect(send).toHaveBeenCalledWith({ ...MESSAGE, idempotencyKey: 'report-email:rep_1' })
    expect(markSent).toHaveBeenCalledWith('n1')
    expect(markFailed).not.toHaveBeenCalled()
  })

  it('a key another run holds (sent, claimed or out of attempts) sends nothing', async () => {
    vi.mocked(claim).mockResolvedValue(null)
    expect(await sendEmailOnce('report-email:rep_1', MESSAGE)).toEqual({ status: 'skipped', reason: 'duplicate' })
    expect(send).not.toHaveBeenCalled()
  })

  it("a refused send is marked failed with the provider's short error, so the same key can retry it", async () => {
    send.mockResolvedValue({ ok: false, error: 'validation_error' })
    expect(await sendEmailOnce('report-email:rep_1', MESSAGE)).toEqual({ status: 'failed', error: 'validation_error' })
    expect(markFailed).toHaveBeenCalledWith(expect.objectContaining({ id: 'n1' }), 'email: validation_error')
    expect(markSent).not.toHaveBeenCalled()
  })

  it('a provider that throws is a failure in the ledger, not an exception', async () => {
    send.mockRejectedValue(new Error('boom'))
    expect(await sendEmailOnce('report-email:rep_1', MESSAGE)).toEqual({ status: 'failed', error: 'boom' })
    expect(markFailed).toHaveBeenCalledWith(expect.objectContaining({ id: 'n1' }), 'email: boom')
  })
})

describe('resendEmail: the tick resends a stored email under the same key (ADR 0117)', () => {
  const stored = { kind: 'email' as const, ...MESSAGE }

  it('sends the stored email with the key as the idempotency key and marks it sent, claiming nothing new', async () => {
    expect(await resendEmail(row() as never, stored)).toEqual({ status: 'sent' })

    expect(send).toHaveBeenCalledWith({ ...MESSAGE, idempotencyKey: 'report-email:rep_1' })
    expect(markSent).toHaveBeenCalledWith('n1')
    expect(claim).not.toHaveBeenCalled()
  })

  it('a refused resend is another failed attempt in the ledger', async () => {
    send.mockResolvedValue({ ok: false, error: 'timeout' })
    expect(await resendEmail(row() as never, stored)).toEqual({ status: 'failed', error: 'timeout' })
    expect(markFailed).toHaveBeenCalledWith(expect.objectContaining({ id: 'n1' }), 'email: timeout')
  })
})
