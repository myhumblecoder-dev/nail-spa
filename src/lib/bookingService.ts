// A client booking, moving and cancelling their own visit (architecture §5.2).
//
// Each write runs in one interactive transaction that first locks the client's
// User row (SELECT … FOR UPDATE), so two requests from the same client run one
// after the other and per-client rules (maxUpcoming, paused) can't be raced by
// a double tap (ADR 0005). One-client-per-day is not this lock's job: two
// clients don't share a lock, and the unique dayHold index decides between
// them; its P2002 becomes 409 day_taken (ADR 0045).
//
// status and dayHold are only ever written as booking.holdState() gives them.
// Texts and pushes go out after the commit, never inside the transaction: a
// rolled-back booking must not have been announced, and a slow provider must
// not hold the client's lock.

import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { now } from '@/lib/clock'
import { getSettings, type Settings } from '@/lib/settings'
import { studioDateAndMinute } from '@/lib/studioTime'
import { canBook, canClientChange, formatTime, holdState, type BookingRefusal } from '@/lib/booking'
import { BOOKING_SELECT, bookingDto, type BookingDto, type BookingRow } from '@/lib/dto'
import { notify, notifyOwner } from '@/lib/notify'
import { noticeKey } from '@/lib/notices'
import type { MemberStatus } from '@/lib/membership'

export type BookingInput = { serviceId: string; date: string; startMinute: number }
export type BookingChange = Partial<BookingInput>

export type Refused = { ok: false; status: 400 | 403 | 404 | 409; error: string; message: string }
export type Booked = { ok: true; booking: BookingDto }

type Tx = Prisma.TransactionClient
type Client = { id: string; name: string | null; status: MemberStatus; bookingPaused: boolean; isDemo: boolean }
type Clock = { today: string; minute: number }

// ---- Refusals (ux-design §6.3) ----------------------------------------------

const refuse = (status: Refused['status'], error: string, message: string): Refused => ({ ok: false, status, error, message })

const lostRace = () => refuse(409, 'day_taken', 'Someone just booked that day. Pick another?')
const notFound = () => refuse(404, 'not_found', "We couldn't find that visit.")
const serviceUnavailable = () =>
  refuse(400, 'service_unavailable', "That service isn't on the menu any more. Pick another?")

function refusal(
  reason: BookingRefusal,
  v: { settings: Pick<Settings, 'ownerName'>; closed: boolean; startMinute: number },
): Refused {
  const owner = v.settings.ownerName
  switch (reason) {
    case 'paused':
      return refuse(403, 'booking_paused', `Booking is paused on your account. Message ${owner} and she'll sort it out.`)
    case 'has_upcoming':
      return refuse(409, 'max_upcoming', 'You can have one visit booked at a time. Change your current one instead?')
    case 'day_unavailable':
      // Closed first: Yoyo's day off is the reason a client can act on, and it says nothing about anyone.
      return v.closed ? refuse(409, 'day_closed', `${owner}'s closed that day.`) : refuse(409, 'day_taken', "That day's taken.")
    case 'too_long':
      return refuse(400, 'too_long_for_start', `Too long for a ${formatTime(v.startMinute)} start — try an earlier time.`)
    case 'outside_window':
      return refuse(400, 'outside_window', "That day or time isn't open for booking. Pick another?")
    case 'not_active':
      return refuse(403, 'forbidden', `Booking isn't available on your account. Message ${owner} if that's wrong.`)
  }
}

function notChangeable(booking: { date: string }, today: string, owner: string): Refused {
  return booking.date === today
    ? refuse(409, 'same_day_change', `Your visit is today, so please message ${owner} to change it.`)
    : refuse(409, 'not_changeable', "This visit can't be changed any more.")
}

// ---- Plumbing ------------------------------------------------------------------

function isDayHoldConflict(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') return false
  // Prisma reports the fields (['dayHold']) or the index name (Booking_dayHold_key).
  return JSON.stringify(error.meta?.target ?? '').includes('dayHold')
}

function clockFor(settings: Settings): Clock {
  const at = studioDateAndMinute(now(), settings.timezone)
  return { today: at.date, minute: at.minute }
}

/** Runs `fn` holding the client's row lock; a lost dayHold race comes back as day_taken. */
async function asClient<T>(clientId: string, fn: (tx: Tx, client: Client) => Promise<T>): Promise<T | Refused> {
  try {
    return await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${clientId} FOR UPDATE`
      // Read after the lock, so a pause set a moment ago is seen.
      const client = await tx.user.findUniqueOrThrow({
        where: { id: clientId },
        select: { id: true, name: true, status: true, bookingPaused: true, isDemo: true },
      })
      return fn(tx, client)
    })
  } catch (error) {
    if (isDayHoldConflict(error)) return lostRace()
    throw error
  }
}

/** The rule inputs for one date, read as stored: canBook does the excluding itself. */
async function dayFacts(tx: Tx, clientId: string, date: string, today: string) {
  const [upcomingCount, closed, held] = await Promise.all([
    tx.booking.count({ where: { clientId, status: 'BOOKED', date: { gte: today } } }),
    tx.closedDay.findUnique({ where: { date } }),
    tx.booking.findUnique({ where: { dayHold: date }, select: { id: true } }),
  ])
  return {
    upcomingCount,
    closed: closed !== null,
    closedDays: new Set(closed ? [date] : []),
    heldDays: new Set(held ? [date] : []),
  }
}

function check(
  client: Client,
  settings: Settings,
  today: string,
  facts: Awaited<ReturnType<typeof dayFacts>>,
  visit: { date: string; startMinute: number; durationMinutes: number },
  moving?: { date: string },
): Refused | null {
  const verdict = canBook(
    { status: client.status, bookingPaused: client.bookingPaused, upcomingCount: facts.upcomingCount },
    {
      today,
      windowDays: settings.bookingWindowDays,
      closedDays: facts.closedDays,
      heldDays: facts.heldDays,
      maxUpcoming: settings.maxUpcoming,
      dayStartMinute: settings.dayStartMinute,
      dayEndMinute: settings.dayEndMinute,
      stepMinutes: settings.slotStepMinutes,
      ...visit,
      moving,
    },
  )
  return verdict.ok ? null : refusal(verdict.reason, { settings, closed: facts.closed, startMinute: visit.startMinute })
}

async function activeService(tx: Tx, serviceId: string) {
  const service = await tx.service.findUnique({ where: { id: serviceId } })
  return service?.active ? service : null
}

/**
 * Sends after the commit. The booking stands whatever happens here: a failed
 * send is in the Notice ledger (ADR 0075), and a throw (a bug) is logged rather
 * than turning a made booking into a 500 the client would retry.
 */
async function announce(sends: (() => Promise<unknown>)[]): Promise<void> {
  const results = await Promise.allSettled(sends.map((send) => send()))
  for (const result of results) {
    if (result.status === 'rejected') console.error('booking notice failed', result.reason)
  }
}

const clientName = (client: Client) => client.name ?? 'A client'

// ---- The three writes ------------------------------------------------------------

export async function createBooking(clientId: string, input: BookingInput): Promise<Booked | Refused> {
  const settings = await getSettings()
  const clock = clockFor(settings)

  const result = await asClient(clientId, async (tx, client) => {
    const service = await activeService(tx, input.serviceId)
    if (!service) return serviceUnavailable()

    const facts = await dayFacts(tx, client.id, input.date, clock.today)
    const refused = check(client, settings, clock.today, facts, { ...input, durationMinutes: service.durationMinutes })
    if (refused) return refused

    const booking = await tx.booking.create({
      data: {
        clientId: client.id,
        serviceId: service.id,
        date: input.date,
        startMinute: input.startMinute,
        // Snapshots, so a later menu edit never rewrites this visit (ADR 0046).
        serviceName: service.name,
        durationMinutes: service.durationMinutes,
        priceCents: service.priceCents,
        ...holdState('BOOKED', input.date, { demo: client.isDemo }),
      },
      select: BOOKING_SELECT,
    })
    return { client, booking }
  })
  if ('ok' in result) return result

  const { client, booking } = result
  // A booking for tomorrow made after 17:00 gets its reminder from the next
  // cron tick, which sends every due reminder not yet sent (architecture §6.2).
  await announce([
    () =>
      notify(client.id, 'booking_confirmed', {
        key: noticeKey.bookingConfirm(booking.id),
        data: {
          bookingId: booking.id,
          date: booking.date,
          startMinute: booking.startMinute,
          serviceName: booking.serviceName,
          priceCents: booking.priceCents,
        },
      }),
    () =>
      notifyOwner('owner_new_booking', {
        key: noticeKey.ownerNewBooking(booking.id),
        data: {
          clientId: client.id,
          clientName: clientName(client),
          date: booking.date,
          startMinute: booking.startMinute,
          serviceName: booking.serviceName,
        },
      }),
  ])
  return { ok: true, booking: bookingDto(booking, clock) }
}

/**
 * Moves a visit to another day, time or service. The old day stays held until
 * the update commits: a refusal or a lost race leaves the booking as it was.
 */
export async function changeBooking(
  clientId: string,
  bookingId: string,
  change: BookingChange,
): Promise<Booked | Refused> {
  const settings = await getSettings()
  const clock = clockFor(settings)

  const result = await asClient(clientId, async (tx, client) => {
    const current = await tx.booking.findFirst({ where: { id: bookingId, clientId: client.id } })
    if (!current) return notFound()
    if (!canClientChange(current, clock.today)) return notChangeable(current, clock.today, settings.ownerName)

    const date = change.date ?? current.date
    const startMinute = change.startMinute ?? current.startMinute
    const newService = change.serviceId !== undefined && change.serviceId !== current.serviceId
    if (!newService && date === current.date && startMinute === current.startMinute) {
      return { client, booking: current as BookingRow, changed: false as const }
    }

    const service = newService ? await activeService(tx, change.serviceId!) : null
    if (newService && !service) return serviceUnavailable()
    const durationMinutes = service?.durationMinutes ?? current.durationMinutes

    const facts = await dayFacts(tx, client.id, date, clock.today)
    const refused = check(client, settings, clock.today, facts, { date, startMinute, durationMinutes }, { date: current.date })
    if (refused) return refused

    const booking = await tx.booking.update({
      where: { id: current.id },
      data: {
        date,
        startMinute,
        ...(service
          ? {
              serviceId: service.id,
              serviceName: service.name,
              durationMinutes: service.durationMinutes,
              priceCents: service.priceCents,
            }
          : {}),
        ...holdState('BOOKED', date, { demo: client.isDemo }),
        changeCount: { increment: 1 },
      },
      select: { ...BOOKING_SELECT, changeCount: true },
    })
    return { client, booking, changed: true as const }
  })
  if ('ok' in result) return result

  const { client, booking } = result
  if (result.changed) {
    const n = result.booking.changeCount
    await announce([
      () =>
        notify(client.id, 'booking_changed', {
          key: noticeKey.bookingChange(booking.id, n),
          data: { date: booking.date, startMinute: booking.startMinute },
        }),
      () =>
        notifyOwner('owner_booking_moved', {
          key: noticeKey.ownerBookingMoved(booking.id, n),
          data: { clientId: client.id, clientName: clientName(client), date: booking.date, startMinute: booking.startMinute },
        }),
    ])
  }
  return { ok: true, booking: bookingDto(booking, clock) }
}

/** Cancels by CLIENT and frees the day. Allowed while paused: it only gives a day back. */
export async function cancelBooking(clientId: string, bookingId: string): Promise<Booked | Refused> {
  const settings = await getSettings()
  const clock = clockFor(settings)

  const result = await asClient(clientId, async (tx, client) => {
    const current = await tx.booking.findFirst({ where: { id: bookingId, clientId: client.id } })
    if (!current) return notFound()
    if (!canClientChange(current, clock.today)) return notChangeable(current, clock.today, settings.ownerName)

    const booking = await tx.booking.update({
      where: { id: current.id },
      data: {
        ...holdState('CANCELLED', current.date, { demo: client.isDemo }),
        cancelledBy: 'CLIENT',
        cancelledAt: now(),
      },
      select: BOOKING_SELECT,
    })
    return { client, booking }
  })
  if ('ok' in result) return result

  const { client, booking } = result
  await announce([
    () =>
      notify(client.id, 'booking_cancelled_by_client', {
        key: noticeKey.bookingCancel(booking.id),
        data: { date: booking.date },
      }),
    () =>
      notifyOwner('owner_booking_cancelled', {
        key: noticeKey.ownerBookingCancelled(booking.id),
        data: { clientId: client.id, clientName: clientName(client), date: booking.date },
      }),
  ])
  return { ok: true, booking: bookingDto(booking, clock) }
}

// ---- Reading -----------------------------------------------------------------------

/** How many past visits `GET /bookings` returns; the history screen needs no more. */
const PAST_LIMIT = 50

/**
 * The caller's bookings: `upcoming` is every BOOKED visit from today on,
 * soonest first; `past` is everything else (done, cancelled, missed), latest
 * first.
 */
export async function listBookings(clientId: string): Promise<{ upcoming: BookingDto[]; past: BookingDto[] }> {
  const settings = await getSettings()
  const clock = clockFor(settings)
  const rows = await prisma.booking.findMany({
    where: { clientId },
    orderBy: [{ date: 'desc' }, { startMinute: 'desc' }],
    select: BOOKING_SELECT,
  })

  const isUpcoming = (b: BookingRow) => b.status === 'BOOKED' && b.date >= clock.today
  const byDate = (a: BookingRow, b: BookingRow) => a.date.localeCompare(b.date) || a.startMinute - b.startMinute
  const upcoming = rows.filter(isUpcoming).sort(byDate)
  const past = rows
    .filter((b) => !isUpcoming(b))
    .sort((a, b) => byDate(b, a))
    .slice(0, PAST_LIMIT)
  const dto = (b: BookingRow) => bookingDto(b, clock)
  return { upcoming: upcoming.map(dto), past: past.map(dto) }
}
