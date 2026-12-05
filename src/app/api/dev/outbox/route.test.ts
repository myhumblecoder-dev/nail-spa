import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { GET, DELETE } from './route'
import { fakePush } from '@/lib/providers/fake/push'
import { clear, list, record } from '@/lib/outbox'

const get = (query = '') => GET(new Request(`http://localhost:3000/api/dev/outbox${query}`))
const del = () => DELETE(new Request('http://localhost:3000/api/dev/outbox', { method: 'DELETE' }))

beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'development')
  vi.stubEnv('DEV_AUTH', '1')
  vi.spyOn(console, 'info').mockImplementation(() => {})
  clear()
})

afterEach(() => {
  clear()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('GET /api/dev/outbox', () => {
  it('lists a fake push for its device with kind "push"', async () => {
    const message = { title: 'Nail Spa', body: 'hello', route: '/messages' }
    await fakePush.sendPush({ token: 'dev-kara-device', apnsEnv: 'sandbox' }, message)
    await fakePush.sendPush({ token: 'dev-owner-device', apnsEnv: 'sandbox' }, message)

    const res = await get('?to=dev-kara-device')

    expect(res.status).toBe(200)
    const { entries } = await res.json()
    expect(entries).toEqual([
      expect.objectContaining({ kind: 'push', to: 'dev-kara-device', body: 'Nail Spa: hello', route: '/messages' }),
    ])
  })

  it('lists everything, newest first, without ?to', async () => {
    record({ kind: 'push', to: 'tok-a', body: 'one' })
    record({ kind: 'revoke', to: 'appleid.apple.com', body: 'two' })

    const { entries } = await (await get()).json()

    expect(entries.map((e: { body: string }) => e.body)).toEqual(['two', 'one'])
  })

  it('is 404 in production even with DEV_AUTH=1', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    expect((await get()).status).toBe(404)
  })

  it('is 404 in development without DEV_AUTH=1', async () => {
    vi.stubEnv('DEV_AUTH', '')
    expect((await get()).status).toBe(404)
  })
})

describe('DELETE /api/dev/outbox', () => {
  it('clears the outbox', async () => {
    record({ kind: 'push', to: 'tok', body: 'x' })

    const res = await del()

    expect(res.status).toBe(204)
    expect(list()).toEqual([])
  })

  it('is 404 in production and leaves the outbox alone', async () => {
    record({ kind: 'push', to: 'tok', body: 'x' })
    vi.stubEnv('NODE_ENV', 'production')

    expect((await del()).status).toBe(404)
    expect(list()).toHaveLength(1)
  })
})
