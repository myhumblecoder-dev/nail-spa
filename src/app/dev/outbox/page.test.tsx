import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'

vi.mock('next/server', () => ({ connection: vi.fn(async () => {}) }))
vi.mock('next/navigation', () => ({
  notFound: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND')
  }),
  useRouter: () => ({ refresh: vi.fn() }),
}))

import OutboxPage from './page'
import { clear, record } from '@/lib/outbox'

beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'development')
  vi.stubEnv('DEV_AUTH', '1')
  clear()
})
afterEach(() => {
  clear()
  vi.unstubAllEnvs()
})

describe('/dev/outbox', () => {
  it('shows each entry in a table', async () => {
    record({ kind: 'push', to: 'dev-kara-device', body: 'Nail Spa: hello', route: '/messages', key: 'test:1' })

    render(await OutboxPage())

    expect(screen.getByText('Nail Spa: hello')).toBeInTheDocument()
    expect(screen.getByText('dev-kara-device')).toBeInTheDocument()
    expect(screen.getByText('test:1')).toBeInTheDocument()
  })

  it('is not found in production even with DEV_AUTH=1', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    await expect(OutboxPage()).rejects.toThrow('NEXT_NOT_FOUND')
  })

  it('is not found without DEV_AUTH=1', async () => {
    vi.stubEnv('DEV_AUTH', '')
    await expect(OutboxPage()).rejects.toThrow('NEXT_NOT_FOUND')
  })
})
