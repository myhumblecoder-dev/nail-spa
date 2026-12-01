/**
 * Owner settings and menu writes against the local Docker Postgres
 * (`pnpm test:db`). Each write checks Settings against the menu (or the menu
 * against Settings) and only the row lock on Settings makes that check hold
 * under concurrency, so it has to be proven against a real database.
 *
 * The database is shared with other test files, so the Settings row is saved
 * first and put back afterwards, and only services this run creates are
 * removed.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { config } from 'dotenv'
import type { Settings } from '@prisma/client'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
config({ path: join(root, '.env.local'), quiet: true })
config({ path: join(root, '.env'), quiet: true })

// Imported after dotenv so the client reads the local DATABASE_URL.
const { prisma } = await import('@/lib/db')
const { assertLocalDatabase } = await import('@/lib/localDbGuard')
const { getSettings, updateSettings } = await import('@/lib/settings')
const { createService, updateService } = await import('@/lib/menu')

const RUN = `dbtest-settings-${process.pid}-${Date.now()}`
const ROUNDS = 8
let saved: Settings

async function longestActive() {
  const { _max } = await prisma.service.aggregate({ where: { active: true }, _max: { durationMinutes: true } })
  return _max.durationMinutes ?? 0
}

async function assertEveryActiveServiceFits() {
  const s = await prisma.settings.findUniqueOrThrow({ where: { id: 1 } })
  expect(await longestActive()).toBeLessThanOrEqual(s.dayEndMinute - s.dayStartMinute)
}

beforeAll(async () => {
  assertLocalDatabase(process.env.DATABASE_URL)
  saved = await getSettings()
})

afterAll(async () => {
  await prisma.service.deleteMany({ where: { name: { startsWith: RUN } } })
  const rest: Partial<Settings> = { ...saved }
  delete rest.id
  delete rest.updatedAt
  await prisma.settings.update({ where: { id: 1 }, data: rest })
  await prisma.$disconnect()
})

beforeEach(async () => {
  await prisma.service.deleteMany({ where: { name: { startsWith: RUN } } })
  await prisma.settings.update({ where: { id: 1 }, data: { dayStartMinute: 540, dayEndMinute: 840 } })
})

describe('settings and menu writes under the Settings lock (Postgres)', () => {
  it('a shorter day and a longer service racing never both win', async () => {
    const longest = await longestActive()
    for (let round = 0; round < ROUNDS; round++) {
      await prisma.service.deleteMany({ where: { name: { startsWith: RUN } } })
      await prisma.settings.update({ where: { id: 1 }, data: { dayStartMinute: 540, dayEndMinute: 840 } })

      // Each is fine alone: the day still fits today's menu, and the service fits today's day.
      const [hours, service] = await Promise.all([
        updateSettings({ dayEndMinute: 540 + longest }),
        createService({ name: `${RUN}-long`, priceCents: 1, durationMinutes: longest + 30 }),
      ])
      expect([hours.ok, service.ok].filter(Boolean)).toHaveLength(1)
      await assertEveryActiveServiceFits()
    }
  })

  it('reactivating a long service while the day shrinks never leaves it unfittable', async () => {
    const longest = await longestActive()
    for (let round = 0; round < ROUNDS; round++) {
      await prisma.service.deleteMany({ where: { name: { startsWith: RUN } } })
      await prisma.settings.update({ where: { id: 1 }, data: { dayStartMinute: 540, dayEndMinute: 840 } })
      const off = await prisma.service.create({
        data: { name: `${RUN}-off`, priceCents: 1, durationMinutes: longest + 30, active: false },
      })

      const [hours, service] = await Promise.all([
        updateSettings({ dayEndMinute: 540 + longest }),
        updateService(off.id, { active: true }),
      ])
      expect([hours.ok, service.ok].filter(Boolean)).toHaveLength(1)
      await assertEveryActiveServiceFits()
    }
  })

  it('concurrent PATCHes of the same new terms bump termsVersion once', async () => {
    await prisma.settings.update({ where: { id: 1 }, data: { studioTerms: `${RUN} old terms` } })
    const before = (await getSettings()).termsVersion

    const results = await Promise.all(
      Array.from({ length: ROUNDS }, () => updateSettings({ studioTerms: `${RUN} new terms` })),
    )
    expect(results.every((r) => r.ok)).toBe(true)
    expect((await getSettings()).termsVersion).toBe(before + 1)
  })

  it('a later PATCH carrying the old text bumps again: no revert without a re-accept', async () => {
    await prisma.settings.update({ where: { id: 1 }, data: { studioTerms: `${RUN} A` } })
    const before = (await getSettings()).termsVersion

    await Promise.all([updateSettings({ studioTerms: `${RUN} B` }), updateSettings({ studioTerms: `${RUN} A` })])
    const after = await getSettings()
    // Whichever order they ran in, every change of text bumped the version.
    if (after.studioTerms === `${RUN} A`) expect(after.termsVersion).toBe(before + 2)
    else expect(after.termsVersion).toBe(before + 1)
  })
})
