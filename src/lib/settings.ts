import { Prisma, type Settings } from '@prisma/client'
import { cache } from 'react'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { DEFAULT_STUDIO_NAME } from '@/lib/siteMetadata'

export type { Settings }

// What a missing row 1 is created with: the schema defaults, except the studio
// name. The schema's @default("Nail Spa") is the old working name and stays
// only to avoid a schema edit (those need the owner's OK); the public name is
// set here instead. Only ever the create data: an existing row is never
// overwritten (update stays {}), so a name Yoyo chose is kept.
const SETTINGS_CREATE = { id: 1, studioName: DEFAULT_STUDIO_NAME } satisfies Prisma.SettingsCreateInput

// The studio has one settings row, id 1. A fresh database (or one the seed
// hasn't touched) gets it with SETTINGS_CREATE on first read, so no route
// has to handle "no settings". Prisma's upsert is not atomic here: 20
// concurrent first reads of an empty table gave two P2002s on id 1. The
// loser's P2002 means the row now exists, so it reads that one.
//
// The row holds owner-only fields (secretPhrase, address): never return it to
// a client; map what a client may see through dto.ts. The address reaches a
// client only from GET /api/v1/bookings/[id]/address, inside the address
// window (ADR 0110).
export async function getSettings(): Promise<Settings> {
  try {
    return await prisma.settings.upsert({ where: { id: 1 }, create: SETTINGS_CREATE, update: {} })
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error
    return prisma.settings.findUniqueOrThrow({ where: { id: 1 } })
  }
}

/**
 * getSettings, read at most once per server request: the root layout's
 * metadata and the page it wraps share one query. Use this from server
 * components; route handlers and jobs keep getSettings (outside a request
 * React's cache() doesn't memoise).
 */
export const getSettingsCached = cache(getSettings)

// ---- Owner edits (S9.4) -------------------------------------------------------

/** Start times every 15, 30 or 60 minutes (ADR 0005). */
export const SLOT_STEPS = [15, 30, 60] as const
const DAY_MINUTES = 24 * 60

// Hours sit on the quarter hour, like service lengths, so every start a
// client sees is a round time.
const minuteOfDay = z.number().int().min(0).max(DAY_MINUTES).multipleOf(15)
const intIn = (min: number, max: number) => z.number().int().min(min).max(max)
const name = (max: number) => z.string().trim().min(1).max(max)
// Optional text Yoyo can clear: an empty string or null both clear it.
const clearable = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((s) => (s ? s : null))

// Every field Yoyo may edit, and nothing else: a body naming termsVersion,
// id or anything unknown is refused rather than half-applied (strict).
// timezone is fixed in v1, so it is accepted only unchanged (checked below).
const SettingsPatch = z
  .strictObject({
    studioName: name(60),
    ownerName: name(40),
    timezone: z.string(),
    secretPhrase: z.string().trim().min(3).max(60),
    dayStartMinute: minuteOfDay,
    dayEndMinute: minuteOfDay,
    slotStepMinutes: z.union(SLOT_STEPS.map((n) => z.literal(n))),
    bookingWindowDays: intIn(1, 90),
    maxUpcoming: intIn(1, 3),
    noShowLimit: intIn(1, 5),
    inviteTtlDays: intIn(1, 30),
    requestTimeoutHours: intIn(1, 168),
    // Never blank (owner ruling): members would be asked to accept nothing.
    studioTerms: z.string().trim().min(1).max(20_000),
    // Venmo usernames: 5–30 letters, digits, hyphens and underscores. People
    // type the @, so it is dropped. Blank or null clears it.
    venmoHandle: z
      .string()
      .trim()
      .transform((s) => s.replace(/^@/, '') || null)
      .pipe(z.string().regex(/^[A-Za-z0-9_-]{5,30}$/).nullable())
      .nullable(),
    address: clearable(200),
    addressNote: clearable(500),
  })
  .partial()

export type SettingsWrite = Omit<z.infer<typeof SettingsPatch>, 'timezone'> & {
  termsVersion?: { increment: 1 }
}

export type SettingsCheck = { ok: true; data: SettingsWrite } | { ok: false; message: string }

/**
 * Checks Yoyo's edit against the current row and the active menu's durations,
 * and returns what to write. Pure.
 *
 * - Opening must be before closing, and the day at least as long as the
 *   longest active service: a shorter day would leave that service with no
 *   start time at all, which the calendar shows as every day closed.
 * - New studio terms bump termsVersion in the same write, so every member,
 *   Yoyo included, re-accepts (ADR 0034). Saving the same text again does not.
 * - Existing bookings are never touched here (ADR 0085): a visit booked under
 *   the old hours, step or window stays as it is.
 */
export function validateSettingsPatch(
  body: unknown,
  current: Settings,
  activeDurations: readonly number[],
): SettingsCheck {
  const parsed = SettingsPatch.safeParse(body)
  if (!parsed.success) return { ok: false, message: 'One of those settings is out of range. Check it and try again.' }
  const { timezone, ...data } = parsed.data
  if (Object.keys(parsed.data).length === 0) return { ok: false, message: 'Nothing to save.' }
  if (timezone !== undefined && timezone !== current.timezone) {
    return { ok: false, message: "The studio's time zone can't be changed yet." }
  }

  const start = data.dayStartMinute ?? current.dayStartMinute
  const end = data.dayEndMinute ?? current.dayEndMinute
  if (start >= end) return { ok: false, message: 'Opening time has to be before closing time.' }
  const longest = Math.max(0, ...activeDurations)
  if (end - start < longest) {
    return { ok: false, message: `The day has to fit your longest service (${longest} minutes) between opening and closing.` }
  }

  const write: SettingsWrite = { ...data }
  if (data.studioTerms !== undefined && data.studioTerms !== current.studioTerms) write.termsVersion = { increment: 1 }
  return { ok: true, data: write }
}

export type OwnerSettingsDto = Omit<Settings, 'id' | 'updatedAt'> & { updatedAt: string }

/**
 * `GET/PATCH /api/v1/owner/settings`: the only response that carries the
 * phrase, and the only one with the address outside a client's address
 * window (ADR 0003, 0110). Named field by field, so a column
 * added later is not shown until someone decides it should be.
 */
export function ownerSettingsDto(s: Settings): OwnerSettingsDto {
  return {
    studioName: s.studioName,
    ownerName: s.ownerName,
    timezone: s.timezone,
    secretPhrase: s.secretPhrase,
    dayStartMinute: s.dayStartMinute,
    dayEndMinute: s.dayEndMinute,
    slotStepMinutes: s.slotStepMinutes,
    bookingWindowDays: s.bookingWindowDays,
    maxUpcoming: s.maxUpcoming,
    noShowLimit: s.noShowLimit,
    inviteTtlDays: s.inviteTtlDays,
    requestTimeoutHours: s.requestTimeoutHours,
    termsVersion: s.termsVersion,
    studioTerms: s.studioTerms,
    venmoHandle: s.venmoHandle,
    address: s.address,
    addressNote: s.addressNote,
    updatedAt: s.updatedAt.toISOString(),
  }
}

/**
 * Inside a transaction: makes sure row 1 exists, takes its row lock, and
 * reads it under the lock. Every owner write that checks Settings against the
 * menu (or the menu against Settings) starts here, so a settings PATCH and a
 * menu edit run one after the other: neither can pass its check against a
 * value the other is about to change (ADR 0085). Plain reads are not blocked.
 */
export async function lockSettings(tx: Prisma.TransactionClient): Promise<Settings> {
  await tx.settings.upsert({ where: { id: 1 }, create: SETTINGS_CREATE, update: {} })
  await tx.$queryRaw`SELECT "id" FROM "Settings" WHERE "id" = 1 FOR UPDATE`
  return tx.settings.findUniqueOrThrow({ where: { id: 1 } })
}

/**
 * Reads, checks and writes Yoyo's settings edit in one transaction under the
 * Settings lock. The terms are compared with the locked row, so concurrent
 * PATCHes of the same new text bump termsVersion once, and a PATCH carrying
 * older text is a change (and a bump), never a silent revert. The saved row
 * is owner-only.
 */
export function updateSettings(body: unknown): Promise<{ ok: true; settings: Settings } | { ok: false; message: string }> {
  return prisma.$transaction(async (tx) => {
    const current = await lockSettings(tx)
    const active = await tx.service.findMany({ where: { active: true }, select: { durationMinutes: true } })
    const checked = validateSettingsPatch(body, current, active.map((s) => s.durationMinutes))
    if (!checked.ok) return checked
    const settings = await tx.settings.update({ where: { id: 1 }, data: checked.data })
    return { ok: true as const, settings }
  })
}
