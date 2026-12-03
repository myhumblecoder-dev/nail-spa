import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { twilioSms } from './twilioSms'

// Fetch is mocked: no test here reaches Twilio. The SIDs and token are
// made-up shapes, not credentials.
const fetchMock = vi.fn<typeof fetch>()

const ENV = {
  TWILIO_ACCOUNT_SID: 'AC00000000000000000000000000000000',
  TWILIO_AUTH_TOKEN: 'not-a-real-token',
  TWILIO_VERIFY_SERVICE_SID: 'VA00000000000000000000000000000000',
  TWILIO_MESSAGING_SERVICE_SID: 'MG00000000000000000000000000000000',
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const twilioError = (status: number, code: number) =>
  json(status, { code, message: `error ${code} about +15005550006`, more_info: `https://www.twilio.com/docs/errors/${code}`, status })

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
  for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('twilioSms.sendText', () => {
  it('sends through the Messaging Service, never a bare From number', async () => {
    fetchMock.mockResolvedValue(json(201, { sid: 'SM1', status: 'accepted' }))

    await expect(twilioSms.sendText('+15005550006', 'Nail Spa: hi', 'booking-confirm:b1')).resolves.toEqual({ ok: true })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url)).toBe(`https://api.twilio.com/2010-04-01/Accounts/${ENV.TWILIO_ACCOUNT_SID}/Messages.json`)
    expect(init?.method).toBe('POST')
    expect(new Headers(init?.headers).get('authorization')).toBe(
      `Basic ${Buffer.from(`${ENV.TWILIO_ACCOUNT_SID}:${ENV.TWILIO_AUTH_TOKEN}`).toString('base64')}`
    )
    expect(Object.fromEntries(new URLSearchParams(String(init?.body)))).toEqual({
      To: '+15005550006',
      MessagingServiceSid: ENV.TWILIO_MESSAGING_SERVICE_SID,
      Body: 'Nail Spa: hi',
    })
  })

  it('21610 (the number replied STOP) → optedOut, so notify records smsOptedOutAt', async () => {
    fetchMock.mockResolvedValue(twilioError(400, 21610))
    await expect(twilioSms.sendText('+15005550009', 'Nail Spa: hi', 'k')).resolves.toEqual({
      ok: false,
      optedOut: true,
      error: 'opted_out',
    })
  })

  it.each([21211, 21614])('%i → bad_number', async (code) => {
    fetchMock.mockResolvedValue(twilioError(400, code))
    await expect(twilioSms.sendText('+15005550001', 'Nail Spa: hi', 'k')).resolves.toEqual({ ok: false, error: 'bad_number' })
  })

  it("another refusal names only the code, never Twilio's message (it can carry the number)", async () => {
    fetchMock.mockResolvedValue(twilioError(400, 30007))
    await expect(twilioSms.sendText('+15005550006', 'Nail Spa: hi', 'k')).resolves.toEqual({ ok: false, error: 'twilio_30007' })
  })

  it('a 403 that is not about credentials is a refusal mapped by code', async () => {
    fetchMock.mockResolvedValue(twilioError(403, 21408))
    await expect(twilioSms.sendText('+15005550006', 'Nail Spa: hi', 'k')).resolves.toEqual({ ok: false, error: 'twilio_21408' })
  })

  it('throws on an outage; notify records it as a failed send', async () => {
    fetchMock.mockResolvedValue(new Response('upstream', { status: 502 }))
    await expect(twilioSms.sendText('+15005550006', 'Nail Spa: hi', 'k')).rejects.toThrow(/Twilio 502/)
  })

  it('refuses to send without its env, before any request', async () => {
    vi.stubEnv('TWILIO_MESSAGING_SERVICE_SID', '')
    await expect(twilioSms.sendText('+15005550006', 'Nail Spa: hi', 'k')).rejects.toThrow(/TWILIO_MESSAGING_SERVICE_SID/)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
