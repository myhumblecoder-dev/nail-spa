import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { POST, DELETE } from './route'
import { authenticate } from '@/lib/apiAuth'
import { registerDeviceToken, unregisterDeviceToken } from '@/lib/devices'

vi.mock('@/lib/db', () => ({ prisma: {} }))
vi.mock('@/lib/apiAuth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/apiAuth')>()),
  authenticate: vi.fn(),
}))
// isApnsEnv and APNS_ENVS stay real: they are the request schema.
vi.mock('@/lib/devices', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/devices')>()),
  registerDeviceToken: vi.fn(),
  unregisterDeviceToken: vi.fn(),
}))

const mockAuth = vi.mocked(authenticate)
const mockRegister = vi.mocked(registerDeviceToken)
const mockUnregister = vi.mocked(unregisterDeviceToken)

const APP_URL = 'http://localhost:3000'
const TOKEN = 'a1b2c3d4'.repeat(8)
const kara = { id: 'persona_kara', status: 'ACTIVE' }

function call(handler: typeof POST, method: string, body: unknown, headers: Record<string, string> = {}) {
  return handler(
    new Request(`${APP_URL}/api/v1/devices`, {
      method,
      headers: { authorization: 'Bearer t', 'content-type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })
  )
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('APP_URL', APP_URL)
  mockAuth.mockResolvedValue({ user: kara, via: 'bearer' } as never)
  mockRegister.mockResolvedValue({ id: 'd1' } as never)
  mockUnregister.mockResolvedValue(1)
})
afterEach(() => vi.unstubAllEnvs())

describe('POST /api/v1/devices', () => {
  it('registers a sandbox token for the caller and answers {ok: true}', async () => {
    const res = await call(POST, 'POST', { token: TOKEN, apnsEnv: 'sandbox' })

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({ ok: true })
    expect(mockRegister).toHaveBeenCalledWith('persona_kara', TOKEN, 'sandbox')
  })

  it('binds the token to the caller, never to a user named in the body', async () => {
    // The body choosing the owner would let anyone redirect another account's
    // notifications to their own phone.
    await call(POST, 'POST', { token: TOKEN, apnsEnv: 'production', userId: 'persona_owner' })

    expect(mockRegister).toHaveBeenCalledWith('persona_kara', TOKEN, 'production')
  })

  it('stores the token in lower case, so one device is one row whichever way the app formats it', async () => {
    await call(POST, 'POST', { token: TOKEN.toUpperCase(), apnsEnv: 'production' })

    expect(mockRegister).toHaveBeenCalledWith('persona_kara', TOKEN, 'production')
  })

  it.each([
    ['no token', { apnsEnv: 'sandbox' }],
    ['a token that is not hex', { token: 'not-a-token', apnsEnv: 'sandbox' }],
    ['a short token', { token: 'abc', apnsEnv: 'sandbox' }],
    ['an over-long token', { token: 'a'.repeat(201), apnsEnv: 'sandbox' }],
    ['no apnsEnv', { token: TOKEN }],
    ['an unknown apnsEnv', { token: TOKEN, apnsEnv: 'development' }],
    ['a body that is not JSON', 'nope'],
  ])('is 400 invalid_device for %s, and registers nothing', async (_label, body) => {
    const res = await call(POST, 'POST', body)

    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toMatchObject({ error: 'invalid_device' })
    expect(mockRegister).not.toHaveBeenCalled()
  })

  // #180: the app is iPhone-only and there are no phone numbers (ADR 0110),
  // so the words say iPhone, as every other page and line does.
  it('says the iPhone, not "this phone", in its message', async () => {
    const res = await call(POST, 'POST', { apnsEnv: 'sandbox' })
    await expect(res.json()).resolves.toEqual({
      error: 'invalid_device',
      message: 'Notifications could not be set up on this iPhone.',
    })
  })

  it('is 401 signed_out without a session, and registers nothing', async () => {
    mockAuth.mockResolvedValue(null)

    const res = await call(POST, 'POST', { token: TOKEN, apnsEnv: 'sandbox' })

    expect(res.status).toBe(401)
    expect(mockRegister).not.toHaveBeenCalled()
  })

  it('is 401 signed_out when the account was deleted mid-request (nothing registered)', async () => {
    mockRegister.mockResolvedValue(null)

    const res = await call(POST, 'POST', { token: TOKEN, apnsEnv: 'sandbox' })

    expect(res.status).toBe(401)
    await expect(res.json()).resolves.toEqual({ error: 'signed_out' })
  })

  it('refuses a removed member: their devices were deleted and must stay so (ADR 0074)', async () => {
    mockAuth.mockResolvedValue({ user: { ...kara, status: 'REMOVED' }, via: 'bearer' } as never)

    const res = await call(POST, 'POST', { token: TOKEN, apnsEnv: 'sandbox' })

    expect(res.status).toBe(403)
    expect(mockRegister).not.toHaveBeenCalled()
  })

  it('refuses a cookie registration from another site (ADR 0029)', async () => {
    mockAuth.mockResolvedValue({ user: kara, via: 'cookie' } as never)

    const res = await POST(
      new Request(`${APP_URL}/api/v1/devices`, {
        method: 'POST',
        headers: { cookie: 'ns_session=c', origin: 'https://evil.example' },
        body: JSON.stringify({ token: TOKEN, apnsEnv: 'sandbox' }),
      })
    )

    expect(res.status).toBe(403)
    expect(mockRegister).not.toHaveBeenCalled()
  })
})

describe('DELETE /api/v1/devices', () => {
  it('deletes the caller\'s token and answers {ok: true}', async () => {
    const res = await call(DELETE, 'DELETE', { token: TOKEN })

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({ ok: true })
    expect(mockUnregister).toHaveBeenCalledWith('persona_kara', TOKEN)
  })

  it('answers the same {ok: true} when nothing was deleted, so turning it off twice is not an error', async () => {
    mockUnregister.mockResolvedValue(0)

    const res = await call(DELETE, 'DELETE', { token: TOKEN.toUpperCase() })

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({ ok: true })
    expect(mockUnregister).toHaveBeenCalledWith('persona_kara', TOKEN)
  })

  it('is 400 invalid_device without a usable token', async () => {
    const res = await call(DELETE, 'DELETE', { token: 'zz' })

    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toMatchObject({ error: 'invalid_device' })
    expect(mockUnregister).not.toHaveBeenCalled()
  })

  it('is 401 signed_out without a session', async () => {
    mockAuth.mockResolvedValue(null)

    const res = await call(DELETE, 'DELETE', { token: TOKEN })

    expect(res.status).toBe(401)
    expect(mockUnregister).not.toHaveBeenCalled()
  })
})
