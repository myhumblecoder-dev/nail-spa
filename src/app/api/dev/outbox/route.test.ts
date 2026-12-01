import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { GET, DELETE } from './route'
import { fakeSms } from '@/lib/providers/fake/sms'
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
  it('lists a fake text for its recipient with kind "sms"', async () => {
    await fakeSms.sendText('+15555550101', 'Nail Spa: hello', 'test:1')
    await fakeSms.sendText('+15555550102', 'Nail Spa: someone else', 'test:2')

    const res = await get('?to=%2B15555550101')

    expect(res.status).toBe(200)
    const { entries } = await res.json()
    expect(entries).toEqual([
      expect.objectContaining({ kind: 'sms', to: '+15555550101', body: 'Nail Spa: hello', key: 'test:1' }),
    ])
  })

  it('reads an unencoded "+" (which a query string turns into a space) as the phone number', async () => {
    await fakeSms.sendText('+15555550101', 'Nail Spa: hello', 'test:1')

    const { entries } = await (await get('?to=+15555550101')).json()

    expect(entries).toHaveLength(1)
  })

  it('lists everything, newest first, without ?to', async () => {
    record({ kind: 'sms', to: '+15555550101', body: 'one' })
    record({ kind: 'verify', to: '+15555550102', body: 'two' })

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
    record({ kind: 'sms', to: '+15555550101', body: 'x' })

    const res = await del()

    expect(res.status).toBe(204)
    expect(list()).toEqual([])
  })

  it('is 404 in production and leaves the outbox alone', async () => {
    record({ kind: 'sms', to: '+15555550101', body: 'x' })
    vi.stubEnv('NODE_ENV', 'production')

    expect((await del()).status).toBe(404)
    expect(list()).toHaveLength(1)
  })
})
