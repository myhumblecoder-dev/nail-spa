import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest'
import { generateKeyPairSync } from 'node:crypto'
import { connect, createServer, type Http2Server, type IncomingHttpHeaders } from 'node:http2'
import type { AddressInfo } from 'node:net'
import { apnsPush, createApnsPush } from './apns'
import { resetPushTokenCache } from '@/lib/push'

// The real APNs provider, end to end over HTTP/2, against a local cleartext
// server: `connect` records which APNs host was chosen and dials the local
// one instead. Nothing here reaches Apple. The key is generated per run.

const TOKEN = 'a1b2c3d4'.repeat(8)
const NOW = Date.UTC(2026, 11, 5, 12, 0, 0)
const message = { title: 'Booked', body: 'Tue 1 Dec, 10:00', route: '/bookings/bk1' }

let privateKeyPem = ''
beforeAll(() => {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
})

const ENV = () => ({
  APNS_KEY_ID: 'ABC1234567',
  APNS_TEAM_ID: 'S84D3BXRYL',
  // As Vercel holds it: one line, newlines escaped.
  APNS_PRIVATE_KEY: privateKeyPem.replace(/\n/g, '\\n'),
  APNS_BUNDLE_ID: 'dev.myhumblecoder.nailspa',
})

let server: Http2Server
let origin: string
let seen: { headers: IncomingHttpHeaders; body: string }[]
let answer: { status: number; body?: string; hang?: boolean }
let authorities: string[]

beforeEach(async () => {
  resetPushTokenCache()
  seen = []
  authorities = []
  answer = { status: 200 }
  server = createServer()
  server.on('stream', (stream, headers) => {
    let body = ''
    stream.setEncoding('utf8')
    stream.on('data', (c) => (body += c))
    stream.on('end', () => {
      seen.push({ headers, body })
      if (answer.hang) return
      stream.respond({ ':status': answer.status })
      stream.end(answer.body ?? '')
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterEach(async () => {
  await new Promise((r) => server.close(r))
})

function provider(overrides: Partial<Parameters<typeof createApnsPush>[0]> = {}) {
  return createApnsPush({
    env: ENV(),
    now: () => NOW,
    connect: (authority) => {
      authorities.push(authority)
      return connect(origin)
    },
    ...overrides,
  })
}

describe('apnsPush (real)', () => {
  it('sends aps.alert with a top-level route, to the sandbox host for a sandbox token', async () => {
    await expect(provider().sendPush({ token: TOKEN, apnsEnv: 'sandbox' }, message)).resolves.toEqual({
      ok: true,
      unregistered: false,
    })

    expect(authorities).toEqual(['https://api.sandbox.push.apple.com'])
    expect(seen).toHaveLength(1)
    expect(seen[0].headers).toMatchObject({
      ':method': 'POST',
      ':path': `/3/device/${TOKEN}`,
      'apns-topic': 'dev.myhumblecoder.nailspa',
      'apns-push-type': 'alert',
    })
    expect(String(seen[0].headers.authorization)).toMatch(/^bearer [\w-]+\.[\w-]+\.[\w-]+$/)
    expect(JSON.parse(seen[0].body)).toEqual({
      aps: { alert: { title: 'Booked', body: 'Tue 1 Dec, 10:00' }, sound: 'default' },
      route: '/bookings/bk1',
    })
  })

  it('sends a production token to the production host', async () => {
    await provider().sendPush({ token: TOKEN, apnsEnv: 'production' }, message)

    expect(authorities).toEqual(['https://api.push.apple.com'])
  })

  it('passes threadId in aps and collapseId as the apns-collapse-id header', async () => {
    await provider().sendPush(
      { token: TOKEN, apnsEnv: 'sandbox' },
      { ...message, threadId: 'request', collapseId: 'card:r1' }
    )

    expect(JSON.parse(seen[0].body).aps['thread-id']).toBe('request')
    expect(seen[0].headers['apns-collapse-id']).toBe('card:r1')
  })

  it('reuses one provider token across sends', async () => {
    const p = provider()
    await p.sendPush({ token: TOKEN, apnsEnv: 'sandbox' }, message)
    await p.sendPush({ token: TOKEN, apnsEnv: 'production' }, message)

    expect(seen[0].headers.authorization).toBe(seen[1].headers.authorization)
  })

  it('410 Unregistered is unregistered, so notify() deletes the DeviceToken row', async () => {
    answer = { status: 410, body: JSON.stringify({ reason: 'Unregistered', timestamp: 1 }) }

    await expect(provider().sendPush({ token: TOKEN, apnsEnv: 'sandbox' }, message)).resolves.toEqual({
      ok: false,
      unregistered: true,
      error: 'Unregistered',
    })
  })

  it("any other refusal is a failure named by Apple's reason, or by its status", async () => {
    answer = { status: 400, body: JSON.stringify({ reason: 'BadDeviceToken' }) }
    await expect(provider().sendPush({ token: TOKEN, apnsEnv: 'sandbox' }, message)).resolves.toEqual({
      ok: false,
      unregistered: false,
      error: 'BadDeviceToken',
    })

    answer = { status: 500, body: '<html>oops</html>' }
    await expect(provider().sendPush({ token: TOKEN, apnsEnv: 'sandbox' }, message)).resolves.toEqual({
      ok: false,
      unregistered: false,
      error: '500',
    })
  })

  it('never puts the device token in the error', async () => {
    answer = { status: 400, body: JSON.stringify({ reason: `Bad ${TOKEN}` }) }

    const result = await provider().sendPush({ token: TOKEN, apnsEnv: 'sandbox' }, message)
    expect(result.error).toBe('400')
  })

  it('is not_configured without its variables, before any connection', async () => {
    for (const name of Object.keys(ENV())) {
      const result = await provider({ env: { ...ENV(), [name]: '' } }).sendPush({ token: TOKEN, apnsEnv: 'sandbox' }, message)
      expect(result).toEqual({ ok: false, unregistered: false, error: 'not_configured' })
    }
    expect(authorities).toEqual([])
  })

  it('is key_invalid for a key that does not parse, before any connection', async () => {
    const result = await provider({ env: { ...ENV(), APNS_PRIVATE_KEY: 'not a key' } }).sendPush(
      { token: TOKEN, apnsEnv: 'sandbox' },
      message
    )

    expect(result).toEqual({ ok: false, unregistered: false, error: 'key_invalid' })
    expect(authorities).toEqual([])
  })

  it('never throws: a hung send is a timeout and a refused connection is a network failure', async () => {
    answer = { status: 200, hang: true }
    await expect(
      provider({ timeoutMs: 50 }).sendPush({ token: TOKEN, apnsEnv: 'sandbox' }, message)
    ).resolves.toEqual({ ok: false, unregistered: false, error: 'timeout' })

    await expect(
      provider({ connect: () => connect('http://127.0.0.1:1') }).sendPush({ token: TOKEN, apnsEnv: 'sandbox' }, message)
    ).resolves.toEqual({ ok: false, unregistered: false, error: 'network' })
  })

  // A graceful close waits for open streams and the peer's goodbye; a send
  // that timed out or hit a socket error has neither coming, so the session is
  // torn down at once instead of lingering in a serverless function.
  describe('how the HTTP/2 session ends', () => {
    function watched(target: string) {
      const sessions: { close: ReturnType<typeof vi.fn>; destroy: ReturnType<typeof vi.fn> }[] = []
      const p = provider({
        timeoutMs: 50,
        connect: () => {
          const session = connect(target)
          // Ignored like the provider ignores it; only the calls are watched.
          session.on('error', () => {})
          const close = vi.spyOn(session, 'close')
          const destroy = vi.spyOn(session, 'destroy')
          sessions.push({ close, destroy } as never)
          return session
        },
      })
      return { p, sessions }
    }

    it('a timeout destroys the session rather than closing it gracefully', async () => {
      answer = { status: 200, hang: true }
      const { p, sessions } = watched(origin)
      await expect(p.sendPush({ token: TOKEN, apnsEnv: 'sandbox' }, message)).resolves.toMatchObject({ error: 'timeout' })
      expect(sessions).toHaveLength(1)
      expect(sessions[0].destroy).toHaveBeenCalled()
      expect(sessions[0].close).not.toHaveBeenCalled()
    })

    it('a network error destroys the session rather than closing it gracefully', async () => {
      const { p, sessions } = watched('http://127.0.0.1:1')
      await expect(p.sendPush({ token: TOKEN, apnsEnv: 'sandbox' }, message)).resolves.toMatchObject({ error: 'network' })
      expect(sessions).toHaveLength(1)
      expect(sessions[0].destroy).toHaveBeenCalled()
      expect(sessions[0].close).not.toHaveBeenCalled()
    })

    it('an answered send, accepted or refused, still closes gracefully', async () => {
      for (const status of [200, 410]) {
        answer = { status, body: status === 410 ? '{"reason":"Unregistered"}' : '' }
        const { p, sessions } = watched(origin)
        await p.sendPush({ token: TOKEN, apnsEnv: 'sandbox' }, message)
        expect(sessions[0].close).toHaveBeenCalled()
        expect(sessions[0].destroy).not.toHaveBeenCalled()
      }
    })
  })

  it('the default provider reads process.env, so without variables it answers not_configured', async () => {
    for (const name of Object.keys(ENV())) vi.stubEnv(name, '')
    try {
      await expect(apnsPush.sendPush({ token: TOKEN, apnsEnv: 'production' }, message)).resolves.toEqual({
        ok: false,
        unregistered: false,
        error: 'not_configured',
      })
    } finally {
      vi.unstubAllEnvs()
    }
  })
})
