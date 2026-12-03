import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { twilioVerify } from './twilioVerify'
import { TWILIO_ENV } from './twilio'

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

function sent() {
  expect(fetchMock).toHaveBeenCalledTimes(1)
  const [url, init] = fetchMock.mock.calls[0]
  const headers = new Headers(init?.headers)
  return { url: String(url), init: init!, headers, params: new URLSearchParams(String(init?.body)) }
}

it('needs exactly the four variables scripts/vercel-build.mjs checks (and its test lists)', () => {
  expect([...TWILIO_ENV]).toEqual(Object.keys(ENV))
})

describe('twilioVerify.startVerification', () => {
  it('asks the Verify service named by TWILIO_VERIFY_SERVICE_SID to text a code', async () => {
    fetchMock.mockResolvedValue(json(201, { sid: 'VE1', status: 'pending' }))

    await expect(twilioVerify.startVerification('+15005550006')).resolves.toEqual({ ok: true })

    const { url, init, headers, params } = sent()
    expect(url).toBe(`https://verify.twilio.com/v2/Services/${ENV.TWILIO_VERIFY_SERVICE_SID}/Verifications`)
    expect(init.method).toBe('POST')
    expect(headers.get('authorization')).toBe(
      `Basic ${Buffer.from(`${ENV.TWILIO_ACCOUNT_SID}:${ENV.TWILIO_AUTH_TOKEN}`).toString('base64')}`
    )
    expect(headers.get('content-type')).toBe('application/x-www-form-urlencoded')
    expect(Object.fromEntries(params)).toEqual({ To: '+15005550006', Channel: 'sms' })
  })

  it.each([
    [21211, 'bad_number'],
    [60200, 'bad_number'],
    [21614, 'bad_number'],
    [60205, 'bad_number'],
    [60203, 'too_many_codes'],
  ])('maps Twilio %i to %s without throwing (the route answers every number alike)', async (code, error) => {
    fetchMock.mockResolvedValue(twilioError(400, code))
    await expect(twilioVerify.startVerification('+15005550001')).resolves.toEqual({ ok: false, error })
  })

  it('an unknown refusal names only the code, never Twilio\'s message (it can carry the number)', async () => {
    fetchMock.mockResolvedValue(twilioError(400, 60410))
    const result = await twilioVerify.startVerification('+15005550006')
    expect(result).toEqual({ ok: false, error: 'twilio_60410' })
  })

  it('throws on a credentials problem or an outage: that is config, not the number', async () => {
    fetchMock.mockResolvedValueOnce(twilioError(401, 20003))
    await expect(twilioVerify.startVerification('+15005550006')).rejects.toThrow(/Twilio 401 \(20003\)/)
    fetchMock.mockResolvedValueOnce(new Response('upstream', { status: 503 }))
    await expect(twilioVerify.startVerification('+15005550006')).rejects.toThrow(/Twilio 503/)
  })

  it.each([
    [403, 60605],
    [403, 60410],
  ])('a %i refusal (%i: Geo permission, Fraud Guard) is mapped, not thrown, so the route still answers sent', async (status, code) => {
    fetchMock.mockResolvedValue(twilioError(status, code))
    await expect(twilioVerify.startVerification('+15005550006')).resolves.toEqual({ ok: false, error: `twilio_${code}` })
  })

  it('a 403 with the credentials code 20003 throws', async () => {
    fetchMock.mockResolvedValue(twilioError(403, 20003))
    await expect(twilioVerify.startVerification('+15005550006')).rejects.toThrow(/Twilio 403 \(20003\)/)
  })

  it('20404 on start can only mean TWILIO_VERIFY_SERVICE_SID is wrong: throws rather than refusing quietly', async () => {
    fetchMock.mockResolvedValue(twilioError(404, 20404))
    await expect(twilioVerify.startVerification('+15005550006')).rejects.toThrow(/TWILIO_VERIFY_SERVICE_SID/)
  })

  it('refuses to send without its env, before any request', async () => {
    vi.stubEnv('TWILIO_VERIFY_SERVICE_SID', '')
    await expect(twilioVerify.startVerification('+15005550006')).rejects.toThrow(/TWILIO_VERIFY_SERVICE_SID/)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('twilioVerify.checkVerification', () => {
  it('checks the code with the Verify service', async () => {
    fetchMock.mockResolvedValue(json(200, { status: 'approved', valid: true }))

    await expect(twilioVerify.checkVerification('+15005550006', '123456')).resolves.toEqual({ approved: true })

    const { url, params } = sent()
    expect(url).toBe(`https://verify.twilio.com/v2/Services/${ENV.TWILIO_VERIFY_SERVICE_SID}/VerificationCheck`)
    expect(Object.fromEntries(params)).toEqual({ To: '+15005550006', Code: '123456' })
  })

  it('a wrong code is pending: not approved', async () => {
    fetchMock.mockResolvedValue(json(200, { status: 'pending', valid: false }))
    await expect(twilioVerify.checkVerification('+15005550006', '111111')).resolves.toEqual({ approved: false })
  })

  it('20404 (no live verification: expired or used) → expired, so the route answers code_expired', async () => {
    fetchMock.mockResolvedValue(twilioError(404, 20404))
    await expect(twilioVerify.checkVerification('+15005550006', '123456')).resolves.toEqual({
      approved: false,
      expired: true,
    })
  })

  it('60202 (max check attempts) → tooManyAttempts, so the route answers too_many_codes', async () => {
    fetchMock.mockResolvedValue(twilioError(429, 60202))
    await expect(twilioVerify.checkVerification('+15005550006', '123456')).resolves.toEqual({
      approved: false,
      tooManyAttempts: true,
    })
  })

  it('20429 (Twilio rate limit) → tooManyAttempts, not a wrong code', async () => {
    fetchMock.mockResolvedValue(twilioError(429, 20429))
    await expect(twilioVerify.checkVerification('+15005550006', '123456')).resolves.toEqual({
      approved: false,
      tooManyAttempts: true,
    })
  })

  it('another refusal is not approved and names only the code', async () => {
    fetchMock.mockResolvedValue(twilioError(400, 60200))
    await expect(twilioVerify.checkVerification('+15005550006', '12')).resolves.toEqual({
      approved: false,
      error: 'twilio_60200',
    })
  })

  it('throws on an outage rather than calling it a wrong code', async () => {
    fetchMock.mockResolvedValue(new Response('upstream', { status: 500 }))
    await expect(twilioVerify.checkVerification('+15005550006', '123456')).rejects.toThrow(/Twilio 500/)
  })
})
