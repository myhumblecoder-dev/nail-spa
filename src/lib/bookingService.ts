// A client booking, moving and cancelling their own visit (architecture §5.2).
//
// Each write runs in one interactive transaction that first locks the client's
// User row (SELECT … FOR NO KEY UPDATE), so two requests from the same client
// run one after the other and per-client rules (maxUpcoming, paused) can't be
// raced by a double tap (ADR 0005). NO KEY UPDATE rather than UPDATE: the row's
// id never changes, and the weaker lock doesn't block the KEY SHARE locks that
// inserting a Booking or Notice for this client takes. One-client-per-day is
// not this lock's job: two clients don't share a lock, and the unique dayHold
// index decides between them; its P2002 becomes 409 day_taken (ADR 0045).
//
// A write that reads a day's closed/held state then also takes a per-day
// advisory lock (lockDay), the same one Yoyo's close-a-day takes, so a booking
// and a closing of the same day can't both pass their check (ADR 0083).
//
// Yoyo's booking actions (ownerUpdateBooking) take the same client lock, so a
// no-show that pauses a client and that client's own booking never interleave.
//
// status and dayHold are only ever written as booking.holdState() gives them
// (or, for an undone no-show only, booking.undoneNoShowState()).
// Notices go out after the commit, never inside the transaction: a
// rolled-back booking must not have been announced, and a slow provider must
// not hold the client's lock.

import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { now } from '@/lib/clock'
import { getSettings, type Settings } from '@/lib/settings'
import { studioDateAndMinute } from '@/lib/studioTime'
import { hasAddress } from '@/lib/addressWindow'
import {
  applyNoShow,
  canBook,
  cancelledOnRemoval,
  canClientChange,
  formatTime,
  holdState,
  missCountsSinceClear,
  ownerTransition,
  type BookingRefusal,
  type OwnerAction,
  undoNoShow,
  undoneNoShowState,
} from '@/lib/booking'
import {
  BOOKING_SELECT,
  OWNER_BOOKING_SELECT,
  bookingDto,
  ownerBookingDto,
  type BookingDto,
  type BookingRow,
  type OwnerBookingDto,
} from '@/lib/dto'
import { notify, notifyOwner } from '@/lib/notify'
import { noticeKey } from '@/lib/notices'
import { reminderDueNow, sendReminder } from '@/lib/jobs/reminders'
import type { MemberStatus } from '@/lib/membership'

export type BookingInput = { serviceId: string; date: string; startMinute: number }
export type BookingChange = Partial<BookingInput>

export type Refused = { ok: false; status: 400 | 403 | 404 | 409; error: string; message: string }
export type Booked = { ok: true; booking: BookingDto }
export type OwnerBooked = { ok: true; booking: OwnerBookingDto }

type Tx = Prisma.TransactionClient
type Client = {
  id: string
  name: string | null
  status: MemberStatus
  bookingPaused: boolean
  noShowCount: number
  pauseClearedAt: Date | null
  isDemo: boolean
}
type Clock = { today: string; minute: number }

// ---- Refusals (ux-design §6.3) ----------------------------------------------

const refuse = (status: Refused['status'], error: string, message: string): Refused => ({ ok: false, status, error, message })

const lostRace = () => refuse(409, 'day_taken', 'Someone just booked that day. Pick another?')
const notFound = () => refuse(404, 'not_found', "We couldn't find that visit.")
const serviceUnavailable = () =>
  refuse(400, 'service_unavailable', "That service isn't on the menu any more. Pick another?")

function refusal(
  reason: BookingRefusal,
  v: { settings: Pick<Settings, 'ownerName' | 'maxUpcoming'>; closed: boolean; startMinute: number },
): Refused {
  const owner = v.settings.ownerName
  switch (reason) {
    case 'paused':
      return refuse(403, 'booking_paused', `Booking is paused on your account. Message ${owner} and she'll sort it out.`)
    case 'has_upcoming':
      return v.settings.maxUpcoming > 1
        ? refuse(409, 'max_upcoming', `You can have ${v.settings.maxUpcoming} visits booked at a time. Change one of them instead?`)
        : refuse(409, 'max_upcoming', 'You can have one visit booked at a time. Change your current one instead?')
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
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${clientId} FOR NO KEY UPDATE`
      // Read after the lock, so a pause set a moment ago is seen.
      const client = await tx.user.findUniqueOrThrow({
        where: { id: clientId },
        select: {
          id: true,
          name: true,
          status: true,
          bookingPaused: true,
          noShowCount: true,
          pauseClearedAt: true,
          isDemo: true,
        },
      })
      return fn(tx, client)
    })
  } catch (error) {
    if (isDayHoldConflict(error)) return lostRace()
    throw error
  }
}

/**
 * Serialises every write that checks a day's closed/held state against Yoyo
 * closing that day: a transaction-scoped advisory lock keyed by the date,
 * released at commit or rollback. Without it a booking and a closing could
 * each read the day as free and both commit.
 */
export async function lockDay(tx: Tx, date: string): Promise<void> {
  // $executeRaw: pg_advisory_xact_lock returns void, which $queryRaw can't decode.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`day:${date}`}))`
}

/** The rule inputs for one date, read as stored: canBook does the excluding itself. */
async function dayFacts(tx: Tx, clientId: string, date: string, today: string) {
  await lockDay(tx, date)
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

/**
 * Everything a write does after its commit: the re-reads that decide whether
 * to announce, then the sends. A database error in a re-read is logged and
 * ends the announcing, never the request: the booking already stands, and a
 * 500 would only make the client retry a write that worked (issue #124).
 */
async function afterCommit(work: () => Promise<void>): Promise<void> {
  try {
    await work()
  } catch (error) {
    console.error('booking post-commit step failed', error)
  }
}

const clientName = (client: Client) => client.name ?? 'A client'

/**
 * A visit booked or moved onto tomorrow once the reminder hour has passed
 * gets its day-before reminder now, after the confirmation or "changed"
 * notice, so the reminder's line follows it in the thread. The evening's last tick may already have run
 * (a 23:30 booking), and from 17:00 tomorrow the tick asks about the day
 * after, so waiting would mean no reminder at all (ADR 0100). Same key as the
 * tick's, so whichever claims it first sends and the other is `skipped`.
 */
async function remindIfLate(client: Client, booking: BookingRow, clock: Clock): Promise<void> {
  if (client.isDemo || !reminderDueNow(booking.date, clock)) return
  // Re-read just before the address goes out: the confirmation was awaited,
  // and Yoyo may have removed the client, or the visit been cancelled or
  // moved, meanwhile. Same filter as the tick's (BOOKED, ACTIVE client).
  const latest = await prisma.booking.findUnique({
    where: { id: booking.id },
    select: { status: true, date: true, client: { select: { status: true } } },
  })
  if (latest?.status !== 'BOOKED' || latest.date !== booking.date || latest.client.status !== 'ACTIVE') return
  await announce([() => sendReminder({ ...booking, clientId: client.id })])
}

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
  // The sends run after the commit, so a removal (or a cancel) can commit in
  // between: a removed client gets no "you're booked" after the fact
  // (ADR 0088), and a cancel's own notice tells the story. Same check as isLatestChange.
  await afterCommit(async () => {
    if (!(await stillBooked(booking.id))) return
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
    await remindIfLate(client, booking, clock)
  })
  return { ok: true, booking: bookingDto(booking, clock, { addressSet: hasAddress(settings), isDemo: client.isDemo }) }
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
    await afterCommit(async () => {
      if (!(await isLatestChange(booking.id, n))) return
      await announce([
        () =>
          notify(client.id, 'booking_changed', {
            key: noticeKey.bookingChange(booking.id, n),
            data: { bookingId: booking.id, date: booking.date, startMinute: booking.startMinute },
          }),
        () =>
          notifyOwner('owner_booking_moved', {
            key: noticeKey.ownerBookingMoved(booking.id, n),
            data: { clientId: client.id, clientName: clientName(client), date: booking.date, startMinute: booking.startMinute },
          }),
      ])
      await remindIfLate(client, booking, clock)
    })
  }
  return { ok: true, booking: bookingDto(booking, clock, { addressSet: hasAddress(settings), isDemo: client.isDemo }) }
}

/**
 * A client's two quick changes commit in order (the client lock), but their
 * sends run after the commits and can overtake each other: change 1's
 * "moved to Friday" could land after change 2's "moved to Monday". Only
 * the change that is still the booking's latest announces itself, so the last
 * notice a client and Yoyo get always matches the booking. Likewise a visit
 * cancelled (by either side) before this change's sends ran: its cancel
 * notices tell the story, and "moved" must never follow "cancelled" (ADR 0083).
 */
async function stillBooked(bookingId: string): Promise<boolean> {
  const latest = await prisma.booking.findUnique({ where: { id: bookingId }, select: { status: true } })
  return latest?.status === 'BOOKED'
}

async function isLatestChange(bookingId: string, n: number): Promise<boolean> {
  const latest = await prisma.booking.findUnique({ where: { id: bookingId }, select: { changeCount: true, status: true } })
  return latest?.changeCount === n && latest.status === 'BOOKED'
}

/**
 * Cancels by CLIENT and frees the day. Allowed while paused, on purpose: it
 * only gives a day back. Moving is refused while paused (canBook), because a
 * move books a day (architecture §5.2, ADR 0083).
 */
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
        data: { bookingId: booking.id, date: booking.date },
      }),
    () =>
      notifyOwner('owner_booking_cancelled', {
        key: noticeKey.ownerBookingCancelled(booking.id),
        data: { clientId: client.id, clientName: clientName(client), date: booking.date },
      }),
  ])
  return { ok: true, booking: bookingDto(booking, clock, { addressSet: hasAddress(settings), isDemo: client.isDemo }) }
}

// ---- Yoyo's booking actions ---------------------------------------------------------

const BAD_TRANSITION: Record<OwnerAction, string> = {
  cancel: "That visit can't be cancelled now.",
  complete: "That visit can't be marked done now.",
  no_show: "That visit can't be marked a no-show now.",
  paid: "That visit can't be marked paid.",
  // Never refused (ownerTransition); here for completeness.
  unpaid: "That visit can't be marked unpaid.",
}

const badTransition = (action: OwnerAction) => refuse(409, 'bad_transition', BAD_TRANSITION[action])

/**
 * PATCH owner/bookings/[id]: cancel, complete, no_show, paid, unpaid
 * (ownerTransition decides what is legal). A no-show frees the day and counts
 * against the client (applyNoShow, ADR 0006); the miss that pauses them sends
 * the "we missed you" notice. Cancelling notifies the client. Sends go
 * after the commit; asking for an outcome the visit already has changes and
 * sends nothing.
 */
export async function ownerUpdateBooking(bookingId: string, action: OwnerAction): Promise<OwnerBooked | Refused> {
  const settings = await getSettings()
  const clock = clockFor(settings)

  // Which client to lock. Read again under the lock, scoped to that client, so a
  // booking can't change hands in between (it can't, but the read is free).
  const found = await prisma.booking.findUnique({ where: { id: bookingId }, select: { clientId: true } })
  if (!found) return notFound()

  const result = await asClient(found.clientId, async (tx, client) => {
    const current = await tx.booking.findFirst({
      where: { id: bookingId, clientId: client.id },
      select: { ...OWNER_BOOKING_SELECT, noShowAt: true },
    })
    if (!current) return notFound()

    const step = ownerTransition(
      { status: current.status, date: current.date, startMinute: current.startMinute, paid: current.paidAt !== null },
      action,
      clock,
    )
    if (step.kind === 'refused') return badTransition(action)
    if (step.kind === 'noop') return { client, booking: current, paused: false, cancelled: false }

    if (step.kind === 'paid') {
      const booking = await tx.booking.update({
        where: { id: current.id },
        data: { paidAt: step.paid ? now() : null },
        select: OWNER_BOOKING_SELECT,
      })
      return { client, booking, paused: false, cancelled: false }
    }

    if (step.kind === 'undo_no_show') {
      // Under the client lock: a concurrent second tap reads COMPLETED and is a
      // no-op, so the miss comes off once. Nothing is sent: the client was never
      // told about the visit's outcome, only about a pause, and a lifted pause
      // shows itself the next time they book.
      const booking = await tx.booking.update({
        where: { id: current.id },
        data: undoneNoShowState(),
        select: OWNER_BOOKING_SELECT,
      })
      // A miss from before Yoyo's last clear-pause is no longer in the count, so
      // taking it off again would erase a later miss instead (ADR 0088).
      if (missCountsSinceClear(current.noShowAt, client.pauseClearedAt)) {
        await tx.user.update({ where: { id: client.id }, data: undoNoShow(client, settings.noShowLimit) })
      }
      return { client, booking, paused: false, cancelled: false }
    }

    const booking = await tx.booking.update({
      where: { id: current.id },
      data: {
        ...holdState(step.to, current.date, { demo: client.isDemo }),
        ...(step.to === 'CANCELLED' ? { cancelledBy: 'OWNER' as const, cancelledAt: now() } : {}),
        ...(step.to === 'NO_SHOW' ? { noShowAt: now() } : {}),
      },
      select: OWNER_BOOKING_SELECT,
    })
    let paused = false
    if (step.to === 'NO_SHOW') {
      const counts = applyNoShow(client, settings.noShowLimit)
      await tx.user.update({ where: { id: client.id }, data: counts })
      paused = counts.bookingPaused && !client.bookingPaused
    }
    return { client, booking, paused, cancelled: step.to === 'CANCELLED' }
  })
  if ('ok' in result) return result

  const { client, booking } = result
  const sends: (() => Promise<unknown>)[] = []
  if (result.cancelled) {
    sends.push(() =>
      notify(client.id, 'booking_cancelled_by_owner', {
        // A booking is cancelled at most once, by either side, so the client's cancel key names it.
        key: noticeKey.bookingCancel(booking.id),
        data: { bookingId: booking.id, date: booking.date },
      }),
    )
  }
  if (result.paused) {
    sends.push(() => notify(client.id, 'booking_paused', { key: noticeKey.bookingPaused(booking.id), data: {} }))
  }
  await announce(sends)
  return { ok: true, booking: ownerBookingDto(booking) }
}

// ---- Removal ------------------------------------------------------------------------

/**
 * Removal's cancellations (architecture §5.5), inside the removal's own
 * transaction, which already holds the client's row lock: every BOOKED visit
 * not yet started becomes CANCELLED by SYSTEM, its day freed through
 * holdState like any other cancel. Sends nothing, and neither does the
 * removal (ADR 0110): the removed person's stage screen is their record.
 */
export async function cancelForRemoval(
  tx: Tx,
  client: { id: string; isDemo: boolean },
  at: Date,
  timezone: string,
): Promise<{ id: string; date: string }[]> {
  const clock = studioDateAndMinute(at, timezone)
  const rows = await tx.booking.findMany({
    where: { clientId: client.id, status: 'BOOKED', date: { gte: clock.date } },
    select: { id: true, date: true, startMinute: true, status: true },
  })
  const upcoming = rows.filter((b) => cancelledOnRemoval(b, { today: clock.date, minute: clock.minute }))
  for (const b of upcoming) {
    await tx.booking.update({
      where: { id: b.id },
      data: { ...holdState('CANCELLED', b.date, { demo: client.isDemo }), cancelledBy: 'SYSTEM', cancelledAt: at },
    })
  }
  return upcoming.map((b) => ({ id: b.id, date: b.date }))
}

// ---- Reading -----------------------------------------------------------------------

/** How many past visits `GET /bookings` returns; the history screen needs no more. */
const PAST_LIMIT = 50

/**
 * The caller's bookings: `upcoming` is every BOOKED visit from today on,
 * soonest first; `past` is everything else (done, cancelled, missed), latest
 * first.
 */
export async function listBookings(client: { id: string; isDemo: boolean }): Promise<{ upcoming: BookingDto[]; past: BookingDto[] }> {
  const settings = await getSettings()
  const clock = clockFor(settings)
  const rows = await prisma.booking.findMany({
    where: { clientId: client.id },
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
  const who = { addressSet: hasAddress(settings), isDemo: client.isDemo }
  const dto = (b: BookingRow) => bookingDto(b, clock, who)
  return { upcoming: upcoming.map(dto), past: past.map(dto) }
}
