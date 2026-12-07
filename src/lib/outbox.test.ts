import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { record, list, clear, OUTBOX_LIMIT } from './outbox'
import { setNow, resetNow } from './clock'

beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'development')
  vi.stubEnv('DEV_AUTH', '1')
  vi.stubEnv('DEV_NOW', '')
  resetNow()
  clear()
})

afterEach(() => {
  clear()
  resetNow()
  vi.unstubAllEnvs()
})

describe('outbox', () => {
  it('records an entry stamped with the clock and lists it', () => {
    setNow(new Date('2026-12-01T22:05:00Z'))

    record({ kind: 'push', to: 'dev-kara-device', body: 'Nail Spa: hello', route: '/messages', key: 'test:1' })

    expect(list()).toEqual([
      {
        at: '2026-12-01T22:05:00.000Z',
        kind: 'push',
        to: 'dev-kara-device',
        body: 'Nail Spa: hello',
        route: '/messages',
        key: 'test:1',
      },
    ])
  })

  it('lists newest first and filters by recipient', () => {
    record({ kind: 'push', to: 'tok-a', body: 'first', route: '/messages' })
    record({ kind: 'revoke', to: 'appleid.apple.com', body: 'revoked' })
    record({ kind: 'push', to: 'tok-b', body: 'Hi: there', route: '/messages' })
    record({ kind: 'push', to: 'tok-a', body: 'second', route: '/messages' })

    expect(list().map((e) => e.body)).toEqual(['second', 'Hi: there', 'revoked', 'first'])
    expect(list({ to: 'tok-a' }).map((e) => e.body)).toEqual(['second', 'first'])
    expect(list({ to: 'tok-z' })).toEqual([])
  })

  it('keeps only the last 500 entries', () => {
    expect(OUTBOX_LIMIT).toBe(500)
    for (let i = 0; i < OUTBOX_LIMIT + 3; i++) record({ kind: 'push', to: 'tok', body: `m${i}` })

    const entries = list()
    expect(entries).toHaveLength(OUTBOX_LIMIT)
    expect(entries[0].body).toBe(`m${OUTBOX_LIMIT + 2}`)
    expect(entries.at(-1)!.body).toBe('m3')
  })

  it('lives on globalThis so a hot reload of the module keeps it', async () => {
    record({ kind: 'push', to: 'tok', body: 'survives' })
    vi.resetModules()

    const reloaded = await import('./outbox')

    expect(reloaded.list().map((e) => e.body)).toEqual(['survives'])
  })

  it('clear empties it', () => {
    record({ kind: 'push', to: 'tok', body: 'x' })
    clear()
    expect(list()).toEqual([])
  })

  it('hands out copies, so a caller cannot rewrite history', () => {
    record({ kind: 'push', to: 'tok', body: 'original' })
    list()[0].body = 'changed'
    expect(list()[0].body).toBe('original')
  })
})
