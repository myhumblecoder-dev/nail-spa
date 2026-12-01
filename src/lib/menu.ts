// Yoyo's menu, as she edits it (S9.4). Clients read the active part through
// calendar.activeServices and dto.serviceDto; this module is for owner routes.
//
// A booking copies name, duration and price when it is made (ADR 0046), so
// nothing here touches a booking: a price change or a deactivation leaves
// every existing visit, its reminder and its Venmo amount as they were.
// There is no delete: Booking.service is onDelete Restrict, and a service with
// history is switched off instead.

import type { Prisma, Settings } from '@prisma/client'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { lockSettings } from '@/lib/settings'

/** One menu item as Yoyo sees it: the client fields plus `active` and `sortOrder`. */
export const OWNER_SERVICE_SELECT = {
  id: true,
  name: true,
  priceCents: true,
  durationMinutes: true,
  active: true,
  sortOrder: true,
} satisfies Prisma.ServiceSelect

export type OwnerServiceDto = Prisma.ServiceGetPayload<{ select: typeof OWNER_SERVICE_SELECT }>

type Day = Pick<Settings, 'dayStartMinute' | 'dayEndMinute'>

const fields = {
  name: z.string().trim().min(1).max(60),
  // $0 is allowed (a free add-on); $10,000 is a typo guard, not a business rule.
  priceCents: z.number().int().min(0).max(1_000_000),
  // Quarter hours, like the studio hours, so every end time is round. Never 0:
  // a zero-length service would offer every slot and hold a whole day.
  durationMinutes: z.number().int().min(15).max(24 * 60).multipleOf(15),
  active: z.boolean(),
  sortOrder: z.number().int().min(0).max(10_000),
}

const NewService = z.strictObject({
  name: fields.name,
  priceCents: fields.priceCents,
  durationMinutes: fields.durationMinutes,
  active: fields.active.default(true),
  sortOrder: fields.sortOrder.optional(),
})

const ServicePatch = z.strictObject(fields).partial()

export type NewServiceData = z.infer<typeof NewService>
export type ServicePatchData = z.infer<typeof ServicePatch>

type Check<T> = { ok: true; data: T } | { ok: false; message: string }

const INVALID = 'Check the name, price and length, then try again.'

// An active service must fit between opening and closing, or it would have no
// start time at all (the same rule settings.validateSettingsPatch keeps from
// the other side).
function fitsDay(durationMinutes: number, day: Day): boolean {
  return durationMinutes <= day.dayEndMinute - day.dayStartMinute
}

const tooLong = (day: Day): { ok: false; message: string } => ({
  ok: false,
  message: `An active service has to fit between opening and closing (${day.dayEndMinute - day.dayStartMinute} minutes).`,
})

export function validateNewService(body: unknown, day: Day): Check<NewServiceData> {
  const parsed = NewService.safeParse(body)
  if (!parsed.success) return { ok: false, message: INVALID }
  const data = parsed.data
  if (data.sortOrder === undefined) delete data.sortOrder
  if (data.active && !fitsDay(data.durationMinutes, day)) return tooLong(day)
  return { ok: true, data }
}

/** Checks the edit against the service as it will be after it, so switching on a too-long service is refused too. */
export function validateServicePatch(
  body: unknown,
  current: Pick<OwnerServiceDto, 'durationMinutes' | 'active'>,
  day: Day,
): Check<ServicePatchData> {
  const parsed = ServicePatch.safeParse(body)
  if (!parsed.success) return { ok: false, message: INVALID }
  if (Object.keys(parsed.data).length === 0) return { ok: false, message: 'Nothing to save.' }
  const active = parsed.data.active ?? current.active
  const durationMinutes = parsed.data.durationMinutes ?? current.durationMinutes
  if (active && !fitsDay(durationMinutes, day)) return tooLong(day)
  return { ok: true, data: parsed.data }
}

export type MenuResult =
  | { ok: true; service: OwnerServiceDto }
  | { ok: false; status: 400 | 404; error: 'invalid_service' | 'not_found'; message: string }

const invalid = (message: string): MenuResult => ({ ok: false, status: 400, error: 'invalid_service', message })

/** The whole menu, inactive items too, in the order clients see it. */
export function listMenu(): Promise<OwnerServiceDto[]> {
  return prisma.service.findMany({ orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: OWNER_SERVICE_SELECT })
}

// Menu writes take the Settings lock first (settings.lockSettings), the same
// lock a settings PATCH takes, so the hours a service is checked against
// cannot shrink before it is saved, and two menu edits run one at a time.

/** Adds a service; without a sortOrder it goes to the end of the menu. */
export function createService(body: unknown): Promise<MenuResult> {
  return prisma.$transaction(async (tx): Promise<MenuResult> => {
    const checked = validateNewService(body, await lockSettings(tx))
    if (!checked.ok) return invalid(checked.message)

    let { sortOrder } = checked.data
    if (sortOrder === undefined) {
      const { _max } = await tx.service.aggregate({ _max: { sortOrder: true } })
      sortOrder = _max.sortOrder === null ? 0 : _max.sortOrder + 1
    }
    const service = await tx.service.create({ data: { ...checked.data, sortOrder }, select: OWNER_SERVICE_SELECT })
    return { ok: true, service }
  })
}

/** Edits a service. Bookings already made keep their snapshot (ADR 0046). */
export function updateService(id: string, body: unknown): Promise<MenuResult> {
  return prisma.$transaction(async (tx): Promise<MenuResult> => {
    const settings = await lockSettings(tx)
    const current = await tx.service.findUnique({ where: { id }, select: OWNER_SERVICE_SELECT })
    if (!current) return { ok: false, status: 404, error: 'not_found', message: "We couldn't find that service." }

    const checked = validateServicePatch(body, current, settings)
    if (!checked.ok) return invalid(checked.message)
    const service = await tx.service.update({ where: { id }, data: checked.data, select: OWNER_SERVICE_SELECT })
    return { ok: true, service }
  })
}
