/**
 * The Notice ledger against the local Docker Postgres (`pnpm test:db`): the
 * unique index on `key`, not application code, is what makes a send happen
 * once, so it has to be proven against a real database under real
 * concurrency. Needs the seed's personas (`pnpm db:seed`).
 *
 * The database is shared with other work, so every key here carries a
 * per-run prefix and only those rows are removed; no user row is changed.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { config } from 'dotenv'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
config({ path: join(root, '.env.local'), quiet: true })
config({ path: join(root, '.env'), quiet: true })

// Imported after dotenv so the client reads the local DATABASE_URL.
const { prisma } = await import('@/lib/db')
const { assertLocalDatabase } = await import('@/lib/localDbGuard')
const notices = await import('@/lib/notices')
const { notify } = await import('@/lib/notify')
const outbox = await import('@/lib/outbox')

const RUN = `dbtest-${process.pid}-${Date.now()}`
const key = (name: string) => `${RUN}:${name}`
const RACERS = 12

beforeAll(async () => {
  assertLocalDatabase(process.env.DATABASE_URL)
  const kara = await prisma.user.findUnique({ where: { id: 'persona_l1' } })
  if (!kara?.phone) throw new Error('persona_l1 is missing: run `pnpm db:seed` first')
})
beforeEach(() => outbox.clear())
afterAll(async () => {
  await prisma.notice.deleteMany({ where: { key: { startsWith: RUN } } })
  await prisma.$disconnect()
})

describe('claim (Postgres)', () => {
  it(`exactly one of ${RACERS} concurrent claims wins a key`, async () => {
    const results = await Promise.all(Array.from({ length: RACERS }, () => notices.claim(key('race'), 'sms')))

    expect(results.filter(Boolean)).toHaveLength(1)
    expect(await prisma.notice.count({ where: { key: key('race') } })).toBe(1)
  })

  it('a failed key is taken back by exactly one concurrent retry, and not after 3 attempts', async () => {
    const first = await notices.claim(key('retry'), 'sms')
    await notices.markFailed(first!.id, 'boom')

    const retries = await Promise.all(Array.from({ length: RACERS }, () => notices.claim(key('retry'), 'sms')))
    expect(retries.filter(Boolean)).toHaveLength(1)

    await notices.markFailed(first!.id, 'boom again')
    expect(await notices.claim(key('retry'), 'sms')).not.toBeNull()
    await notices.markFailed(first!.id, 'third strike')

    const row = await prisma.notice.findUnique({ where: { key: key('retry') } })
    expect(row).toMatchObject({ status: 'failed', attempts: 3, lastError: 'third strike' })
    expect(await notices.claim(key('retry'), 'sms')).toBeNull()
    expect((await notices.retryable()).map((n) => n.key)).not.toContain(key('retry'))
  })

  it('after a partial delivery the re-claim owes only the undelivered channel', async () => {
    const first = await notices.claim(key('partial'), 'sms+push')
    await notices.markFailed(first!.id, 'sms: boom', 'sms')

    const retry = await notices.claim(key('partial'), 'sms+push')
    expect(retry).toMatchObject({ status: 'claimed', channel: 'sms', attempts: 1 })
  })

  it('a claimed (possibly sent) key is never taken back', async () => {
    await notices.claim(key('crashed'), 'sms')
    expect(await notices.claim(key('crashed'), 'sms')).toBeNull()
  })
})

describe('notify (Postgres + fake providers)', () => {
  it('the same notice is sent once: concurrent notify calls → one text, Notice "sent"', async () => {
    const data = { bookingId: 'bk_kara_tomorrow', date: '2026-12-04', startMinute: 600, serviceName: 'Gel manicure', priceCents: 4500 }

    const results = await Promise.all(
      Array.from({ length: RACERS }, () => notify('persona_l1', 'booking_confirmed', { key: key('booking-confirm:b1'), data }))
    )

    expect(results.filter((r) => r.status === 'sent')).toHaveLength(1)
    expect(results.filter((r) => r.status === 'skipped')).toHaveLength(RACERS - 1)
    const texts = outbox.list({ to: '+15555550101' })
    expect(texts).toHaveLength(1)
    expect(texts[0]).toMatchObject({ kind: 'sms', key: key('booking-confirm:b1') })
    expect(texts[0].body).toMatch(/^Nail Spa: you're booked for /)

    const row = await prisma.notice.findUnique({ where: { key: key('booking-confirm:b1') } })
    expect(row).toMatchObject({ status: 'sent', channel: 'sms', attempts: 1, lastError: null })
    expect(row?.sentAt).toBeInstanceOf(Date)
  })
})
