import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/notify', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/notify')>()),
  notify: vi.fn(),
}))

import { POST } from './route'
import { notify } from '@/lib/notify'

const post = (body: unknown) =>
  POST(
    new Request('http://localhost:3000/api/dev/notify', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })
  )

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.stubEnv('NODE_ENV', 'development')
  vi.stubEnv('DEV_AUTH', '1')
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('POST /api/dev/notify', () => {
  it('runs the real notify() in the server and answers its result', async () => {
    vi.mocked(notify).mockResolvedValue({ status: 'sent', channels: ['push'] })

    const res = await post({ to: 'persona_l1', event: 'message_from_owner', key: 't1', data: { text: 'Hi' } })

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({ status: 'sent', channels: ['push'] })
    expect(notify).toHaveBeenCalledWith('persona_l1', 'message_from_owner', { key: 't1', data: { text: 'Hi' } })
  })

  it('accepts a phone recipient', async () => {
    vi.mocked(notify).mockResolvedValue({ status: 'sent', channels: ['sms'] })

    await post({
      to: { phone: '+15555550104' },
      event: 'invite',
      key: 'i1',
      data: { inviterName: 'Kara', expiresOn: '2026-12-09', code: 'X' },
    })

    expect(notify).toHaveBeenCalledWith({ phone: '+15555550104' }, 'invite', expect.anything())
  })

  it.each([
    ['an unknown event', { to: 'persona_l1', event: 'nope', key: 'k', data: {} }],
    ['an inherited property as event', { to: 'persona_l1', event: 'toString', key: 'k', data: {} }],
    ['no key', { to: 'persona_l1', event: 'request_approved', data: {} }],
    ['an empty key', { to: 'persona_l1', event: 'request_approved', key: '', data: {} }],
    ['not JSON', 'not json'],
  ])('400 for %s', async (_name, body) => {
    const res = await post(body)

    expect(res.status).toBe(400)
    expect(notify).not.toHaveBeenCalled()
  })

  it('400 with the reason when the data does not fit the event', async () => {
    vi.mocked(notify).mockRejectedValue(new TypeError("Cannot read properties of undefined (reading 'trim')"))

    const res = await post({ to: 'persona_l1', event: 'message_from_owner', key: 'k', data: {} })

    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toMatchObject({ error: 'notify_failed' })
  })

  it('404 outside local dev', async () => {
    vi.stubEnv('DEV_AUTH', '')

    const res = await post({ to: 'persona_l1', event: 'request_approved', key: 'k', data: {} })

    expect(res.status).toBe(404)
    expect(notify).not.toHaveBeenCalled()
  })
})
