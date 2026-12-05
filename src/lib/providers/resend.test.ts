import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { RESEND_ENV_VARS, missingResendEnv, resendEmail } from './resend'

// Fetch is mocked: no test here reaches Resend, and nothing is sent. The key
// is a made-up shape.
const fetchMock = vi.fn<typeof fetch>()

const ENV = { RESEND_API_KEY: 're_test_not_a_key', EMAIL_FROM: 'Nail Spa <reports@example.com>' }
const MESSAGE = { to: 'dev@example.com', subject: 'Report rep_1', text: 'Report: rep_1', idempotencyKey: 'report-email:rep_1' }

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
  for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('resendEmail.send (real, fetch mocked)', () => {
  it("POSTs one plain-text email as JSON to Resend's emails endpoint, with the key as a bearer and the ledger key as Idempotency-Key", async () => {
    fetchMock.mockResolvedValueOnce(json(200, { id: 'e-1' }))

    await expect(resendEmail.send(MESSAGE)).resolves.toEqual({ ok: true })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url)).toBe('https://api.resend.com/emails')
    expect(init?.method).toBe('POST')
    const headers = new Headers(init?.headers)
    expect(headers.get('authorization')).toBe('Bearer re_test_not_a_key')
    expect(headers.get('content-type')).toBe('application/json')
    expect(headers.get('idempotency-key')).toBe('report-email:rep_1')
    expect(JSON.parse(String(init?.body))).toEqual({
      from: 'Nail Spa <reports@example.com>',
      to: ['dev@example.com'],
      subject: 'Report rep_1',
      text: 'Report: rep_1',
    })
  })

  it('sends no Idempotency-Key header when there is no key', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { id: 'e-1' }))
    await resendEmail.send({ to: 'dev@example.com', subject: 's', text: 't' })
    expect(new Headers(fetchMock.mock.calls[0][1]?.headers).has('idempotency-key')).toBe(false)
  })

  it("a refusal is a failure named by Resend's error name", async () => {
    fetchMock.mockResolvedValueOnce(json(422, { statusCode: 422, name: 'validation_error', message: 'The from address is not verified.' }))
    await expect(resendEmail.send(MESSAGE)).resolves.toEqual({ ok: false, error: 'validation_error' })
  })

  it('an unexpected error body is reported by its status alone, so nothing of the request lands in a stored error', async () => {
    fetchMock.mockResolvedValueOnce(json(401, { name: 'Bearer re_test_not_a_key is invalid' }))
    const result = await resendEmail.send(MESSAGE)
    expect(result).toEqual({ ok: false, error: 'http_401' })

    fetchMock.mockResolvedValueOnce(new Response('<html>oops</html>', { status: 503 }))
    await expect(resendEmail.send(MESSAGE)).resolves.toEqual({ ok: false, error: 'http_503' })
  })

  it('never throws: a network error is a failure the caller records', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'))
    await expect(resendEmail.send(MESSAGE)).resolves.toEqual({ ok: false, error: 'network' })
  })

  it.each(RESEND_ENV_VARS)('is not_configured without %s, before any request', async (name) => {
    vi.stubEnv(name, ' ')
    await expect(resendEmail.send(MESSAGE)).resolves.toEqual({ ok: false, error: 'not_configured' })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('missingResendEnv', () => {
  it("matches the production build's list, which can't import it (scripts/vercel-build.mjs)", () => {
    const script = readFileSync(join(process.cwd(), 'scripts/vercel-build.mjs'), 'utf8')
    const listed = script.match(/const EMAIL_ENV = \[([^\]]*)\]/)?.[1]
    expect(listed?.match(/'[A-Z_]+'/g)?.map((s) => s.slice(1, -1))).toEqual([...RESEND_ENV_VARS])
  })

  it('names each missing variable', () => {
    expect(RESEND_ENV_VARS).toEqual(['RESEND_API_KEY', 'EMAIL_FROM'])
    expect(missingResendEnv(ENV)).toEqual([])
    expect(missingResendEnv({ EMAIL_FROM: ' ' })).toEqual(['RESEND_API_KEY', 'EMAIL_FROM'])
  })
})
