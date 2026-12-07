import type { Invite, Prisma, Settings } from '@prisma/client'
import { admissionStage, canInvite, canWithdrawRequest, isDecidable, type Stage } from '@/lib/membership'
import { canClientChange } from '@/lib/booking'
import { canShowAddress, DEMO_ADDRESS } from '@/lib/addressWindow'
import { studioDateAndMinute } from '@/lib/studioTime'
import { inviteListState, type InviteListState } from '@/lib/invites'
import { preview } from '@/lib/copy'
import { templateSummary, type CardFacts } from '@/lib/requestCard'
import { cleanNote } from '@/lib/personName'

// Every client response is built here from an explicit select, never a raw
// row (ADR 0036). Each builder names its output fields one by one, so a field
// added to the schema, or a row handed in whole, cannot ride along.
// Owner-only, never in a client DTO: notes, invitedBy/invitedById, depth,
// noShowCount, other people's phones, the phrase, request facts. The address
// and its note are in no DTO here either: a client gets them only from
// GET /api/v1/bookings/[id]/address, inside the address window (ADR 0110);
// a booking carries just the yes/no, canShowAddress.

/**
 * What `/me` reads: enough to compute the stage, nothing owner-only. No phone:
 * there is no phone step and no phone field (ADR 0110). `name` may be null,
 * which tells the terms screen to ask for it.
 */
export const ME_SELECT = {
  id: true,
  name: true,
  role: true,
  status: true,
  termsVersion: true,
  depth: true,
  isDemo: true,
  // The client's own yes/no, so the app can show the paused notice before a
  // refused booking. noShowCount, which sets it, stays owner-only.
  bookingPaused: true,
  // The caller's own request: its status for the stage, and when it was sent
  // for "Sent Mon 30 Nov". Never the names given, the facts or any answer.
  joinRequest: { select: { status: true, createdAt: true } },
  // Their own count, for canWithdrawRequest; only the yes/no is returned.
  joinRequestCount: true,
} satisfies Prisma.UserSelect

export type MeUser = Prisma.UserGetPayload<{ select: typeof ME_SELECT }>

export type MeDto = {
  id: string
  name: string | null
  role: MeUser['role']
  stage: Stage
  canInvite: boolean
  termsVersionRequired: number
  isDemo: boolean
  bookingPaused: boolean
  /**
   * The studio date ("YYYY-MM-DD") the caller's own join request was sent, at
   * `request_pending` only; null at every other stage. A declined requester
   * sees the neutral screen, the same as removed and blocked, with no date.
   */
  requestSentOn: string | null
  /**
   * Whether the caller may withdraw their pending request and send a new one
   * (`DELETE /api/v1/join-request`, ADR 0119): at `request_pending` while
   * they have requests left under the cap, the same whatever the request's
   * status (ADR 0037). False at every other stage.
   */
  canWithdrawRequest: boolean
}

export function meDto(user: MeUser, settings: Pick<Settings, 'termsVersion' | 'timezone'>): MeDto {
  const stage = admissionStage(user, user.joinRequest, settings.termsVersion)
  return {
    id: user.id,
    name: user.name,
    role: user.role,
    stage,
    // depth is used, never returned: the client only learns the yes/no.
    canInvite: stage === 'active' && user.depth !== null && canInvite({ status: user.status, depth: user.depth }),
    termsVersionRequired: settings.termsVersion,
    isDemo: user.isDemo,
    bookingPaused: user.bookingPaused,
    // A filtered request is pending to its sender too, so it gets its date the
    // same as any other (ADR 0037). The date only: the time is not shown.
    requestSentOn:
      stage === 'request_pending' && user.joinRequest
        ? studioDateAndMinute(user.joinRequest.createdAt, settings.timezone).date
        : null,
    canWithdrawRequest: canWithdrawRequest(stage, user.joinRequestCount),
  }
}

/** `GET /api/v1/studio`. Never the address, its note (ADR 0110) or the phrase. */
export type StudioDto = Pick<
  Settings,
  | 'studioName'
  | 'ownerName'
  | 'timezone'
  | 'dayStartMinute'
  | 'dayEndMinute'
  | 'slotStepMinutes'
  | 'bookingWindowDays'
  | 'venmoHandle'
>

export function studioDto(settings: StudioDto): StudioDto {
  return {
    studioName: settings.studioName,
    ownerName: settings.ownerName,
    timezone: settings.timezone,
    dayStartMinute: settings.dayStartMinute,
    dayEndMinute: settings.dayEndMinute,
    slotStepMinutes: settings.slotStepMinutes,
    bookingWindowDays: settings.bookingWindowDays,
    venmoHandle: settings.venmoHandle,
  }
}

/**
 * `GET /api/v1/terms`: what a client shows on the terms step (ADR 0034).
 * Yoyo's studio terms live in Settings; the platform terms and privacy policy
 * (naming the developer, src/lib/contact.ts) are website pages, so both clients link to the same text.
 */
export type TermsDto = {
  version: number
  studioTerms: string
  platformTermsUrl: '/terms'
  privacyUrl: '/privacy'
}

export function termsDto(settings: Pick<Settings, 'termsVersion' | 'studioTerms'>): TermsDto {
  return {
    version: settings.termsVersion,
    studioTerms: settings.studioTerms,
    platformTermsUrl: '/terms',
    privacyUrl: '/privacy',
  }
}

/** One menu item as a client sees it: no `active` or `sortOrder` (the list is already both). */
export const SERVICE_SELECT = {
  id: true,
  name: true,
  priceCents: true,
  durationMinutes: true,
} satisfies Prisma.ServiceSelect

export type ServiceDto = Prisma.ServiceGetPayload<{ select: typeof SERVICE_SELECT }>

export function serviceDto(service: ServiceDto): ServiceDto {
  return {
    id: service.id,
    name: service.name,
    priceCents: service.priceCents,
    durationMinutes: service.durationMinutes,
  }
}

/**
 * One of the caller's own bookings. The snapshots, never the live service
 * (ADR 0046), and never the address (only whether it may be shown, ADR 0110),
 * the client, the day hold or how often it was changed.
 */
export const BOOKING_SELECT = {
  id: true,
  date: true,
  startMinute: true,
  serviceName: true,
  durationMinutes: true,
  priceCents: true,
  status: true,
  paidAt: true,
} satisfies Prisma.BookingSelect

export type BookingRow = Prisma.BookingGetPayload<{ select: typeof BOOKING_SELECT }>

export type BookingDto = {
  id: string
  date: string
  startMinute: number
  serviceName: string
  durationMinutes: number
  priceCents: number
  status: BookingRow['status']
  paid: boolean
  /** Show "Pay Yoyo on Venmo": the visit has ended (or Yoyo marked it completed) and is unpaid (ux §4.9). */
  canPay: boolean
  /** Change and Cancel are offered: booked and not today or earlier (ADR 0007). */
  canChange: boolean
  /**
   * Show the "Show address" control (ADR 0110): for a client, the address
   * window is open for this visit and Yoyo has an address on file; for the
   * demo account, any upcoming booked visit. The address itself comes only
   * from `GET /api/v1/bookings/[id]/address`, which checks again.
   */
  canShowAddress: boolean
}

/**
 * `at` is the studio's today and minute of day now (studioTime.studioDateAndMinute).
 * `who.addressSet` is `hasAddress(settings)`: the yes/no, never the address.
 */
export function bookingDto(
  booking: BookingRow,
  at: { today: string; minute: number },
  who: { addressSet: boolean; isDemo: boolean },
): BookingDto {
  return {
    id: booking.id,
    date: booking.date,
    startMinute: booking.startMinute,
    serviceName: booking.serviceName,
    durationMinutes: booking.durationMinutes,
    priceCents: booking.priceCents,
    status: booking.status,
    paid: booking.paidAt !== null,
    canPay: owesPayment(booking, at),
    canChange: canClientChange(booking, at.today),
    canShowAddress: canShowAddress(booking, at, who),
  }
}

/** `GET /api/v1/bookings/[id]/address`, once the route has checked `canShowAddress`. */
export type AddressDto = { address: string; addressNote: string | null }

/**
 * The one client response that carries the address (ADR 0110). Named field by
 * field, so nothing else on the Settings row rides along. The demo account
 * gets DEMO_ADDRESS whatever is on file: Yoyo's home never reaches App Review.
 */
export function addressDto(settings: { address: string | null; addressNote: string | null }, who: { isDemo: boolean }): AddressDto {
  if (who.isDemo) return { address: DEMO_ADDRESS.address, addressNote: DEMO_ADDRESS.addressNote }
  return { address: settings.address ?? '', addressNote: settings.addressNote }
}

/**
 * Unpaid and the visit has happened: ended by the clock, or Yoyo marked it
 * completed. The client's "Pay on Venmo" and the owner's unpaid list (Today)
 * use the same rule.
 */
export function owesPayment(
  booking: Pick<BookingRow, 'date' | 'startMinute' | 'durationMinutes' | 'status' | 'paidAt'>,
  at: { today: string; minute: number },
): boolean {
  if (booking.paidAt !== null) return false
  const ended =
    booking.date < at.today ||
    (booking.date === at.today && booking.startMinute + booking.durationMinutes <= at.minute)
  return booking.status === 'COMPLETED' || (booking.status === 'BOOKED' && ended)
}

/**
 * A member's vouch ask (ux §4.3, ADR 0094): only the requester's name as they
 * typed it. Never the member's own note back, who else was named, whether the
 * phrase was right, how well the name matched, or anything about the
 * requester's account.
 */
export const CONFIRMATION_SELECT = {
  id: true,
  answer: true,
  createdAt: true,
  request: { select: { id: true, status: true, nameGiven: true, deadlineAt: true } },
} satisfies Prisma.JoinConfirmationSelect

export type ConfirmationRow = Prisma.JoinConfirmationGetPayload<{ select: typeof CONFIRMATION_SELECT }>

export type ConfirmationState = 'open' | 'answered' | 'closed'

/**
 * The member's own answer outranks the request's fate: once she has answered,
 * she is told so, and never learns from a change to "closed" that the other
 * named member answered or that Yoyo decided. Unanswered, the ask closes when
 * the request leaves CONFIRMING or its deadline passes (before the cron runs).
 */
export function confirmationState(
  row: { answer: ConfirmationRow['answer']; request: Pick<ConfirmationRow['request'], 'status' | 'deadlineAt'> },
  now: Date,
): ConfirmationState {
  if (row.answer !== null) return 'answered'
  if (row.request.status !== 'CONFIRMING' || now.getTime() >= row.request.deadlineAt.getTime()) return 'closed'
  return 'open'
}

/** One entry of `GET /api/v1/confirmations`. */
export type ConfirmationAskDto = { id: string; requesterName: string; askedAt: string }

export function confirmationAskDto(row: ConfirmationRow): ConfirmationAskDto {
  return { id: row.id, requesterName: row.request.nameGiven, askedAt: row.createdAt.toISOString() }
}

/** `GET/POST /api/v1/confirmations/[id]`. */
export type ConfirmationDto = { id: string; requesterName: string; state: ConfirmationState }

export function confirmationDto(row: ConfirmationRow, now: Date): ConfirmationDto {
  return { id: row.id, requesterName: row.request.nameGiven, state: confirmationState(row, now) }
}

// ---- Owner-only -------------------------------------------------------------------
// Returned only by routes under api/v1/owner (requireOwner). Still built field
// by field, so nothing else on the row (dayHold, changeCount, the client's
// phone or notes) rides along.

/** One visit as Yoyo's calendar, Today and booking actions show it. */
export const OWNER_BOOKING_SELECT = {
  id: true,
  clientId: true,
  client: { select: { name: true } },
  date: true,
  startMinute: true,
  serviceName: true,
  durationMinutes: true,
  priceCents: true,
  status: true,
  paidAt: true,
} satisfies Prisma.BookingSelect

export type OwnerBookingRow = Prisma.BookingGetPayload<{ select: typeof OWNER_BOOKING_SELECT }>

export type OwnerBookingDto = {
  id: string
  clientId: string
  clientName: string
  date: string
  startMinute: number
  serviceName: string
  durationMinutes: number
  priceCents: number
  status: OwnerBookingRow['status']
  /** ISO instant Yoyo marked it paid, or null. */
  paidAt: string | null
}

/** A deleted account keeps its past visits (Yoyo's payments log) but has no name. */
export const FORMER_CLIENT = 'Former client'

export function ownerBookingDto(booking: OwnerBookingRow): OwnerBookingDto {
  return {
    id: booking.id,
    clientId: booking.clientId,
    clientName: booking.client.name ?? FORMER_CLIENT,
    date: booking.date,
    startMinute: booking.startMinute,
    serviceName: booking.serviceName,
    durationMinutes: booking.durationMinutes,
    priceCents: booking.priceCents,
    status: booking.status,
    paidAt: booking.paidAt ? booking.paidAt.toISOString() : null,
  }
}

/**
 * `GET/POST /api/v1/invites`, `DELETE /api/v1/invites/[id]`: what the inviter
 * sees. Never the code hash, the friend's number (other people's phones are
 * owner-only) or who used it.
 */
export type InviteDto = { id: string; name: string; state: InviteListState; expiresAt: string }

export function inviteDto(
  invite: Pick<Invite, 'id' | 'inviteeName' | 'expiresAt' | 'usedAt' | 'revokedAt'>,
  now: Date
): InviteDto {
  return {
    id: invite.id,
    name: invite.inviteeName,
    state: inviteListState(invite, now),
    expiresAt: invite.expiresAt.toISOString(),
  }
}

/**
 * How Yoyo sees where a member came from (ux §4.6, ADR 0070). Clients never
 * see it. An approved requester is never shown as an ordinary invite.
 */
export function levelLabel(m: {
  depth: number | null
  joinedVia: 'OWNER_BOOTSTRAP' | 'INVITE' | 'REQUEST' | null
  inviterName: string | null
}): string | null {
  if (m.depth === 0) return 'Owner'
  if (m.joinedVia === 'REQUEST') return m.inviterName ? `via request (confirmed by ${m.inviterName})` : 'via request'
  if (m.depth === 1) return 'Friend'
  if (m.depth === 2) return `Friend of ${m.inviterName ?? FORMER_CLIENT}`
  return null
}

/** One row of Yoyo's client list, and the header of a client's detail. */
// No phone (ADR 0110): Yoyo reaches a client by in-app message only.
export const OWNER_CLIENT_SELECT = {
  id: true,
  name: true,
  status: true,
  depth: true,
  joinedVia: true,
  admittedAt: true,
  removedAt: true,
  noShowCount: true,
  bookingPaused: true,
  invitedBy: { select: { id: true, name: true } },
  bookings: { select: { id: true, date: true, startMinute: true, serviceName: true, status: true } },
} satisfies Prisma.UserSelect

export type OwnerClientRow = Prisma.UserGetPayload<{ select: typeof OWNER_CLIENT_SELECT }>

export type OwnerClientDto = {
  id: string
  name: string
  status: OwnerClientRow['status']
  levelLabel: string | null
  depth: number | null
  joinedVia: OwnerClientRow['joinedVia']
  /** ISO instant they were admitted. */
  memberSince: string | null
  removedAt: string | null
  /** Studio date of the latest visit marked done. */
  lastVisit: string | null
  nextVisit: { id: string; date: string; startMinute: number; serviceName: string } | null
  noShowCount: number
  bookingPaused: boolean
}

/** `today` is the studio's date; "next" is the soonest BOOKED visit from today on. */
export function ownerClientDto(row: OwnerClientRow, today: string): OwnerClientDto {
  const byDate = (a: { date: string; startMinute: number }, b: { date: string; startMinute: number }) =>
    a.date.localeCompare(b.date) || a.startMinute - b.startMinute
  const next = row.bookings.filter((b) => b.status === 'BOOKED' && b.date >= today).sort(byDate)[0]
  const last = row.bookings.filter((b) => b.status === 'COMPLETED').sort(byDate).at(-1)
  return {
    id: row.id,
    name: row.name ?? FORMER_CLIENT,
    status: row.status,
    // A deleted inviter or confirmer is still a row, with no name; only a
    // request approved without a YES has no invitedBy at all (#139).
    levelLabel: levelLabel({
      depth: row.depth,
      joinedVia: row.joinedVia,
      inviterName: row.invitedBy ? (row.invitedBy.name ?? FORMER_CLIENT) : null,
    }),
    depth: row.depth,
    joinedVia: row.joinedVia,
    memberSince: row.admittedAt ? row.admittedAt.toISOString() : null,
    removedAt: row.removedAt ? row.removedAt.toISOString() : null,
    lastVisit: last ? last.date : null,
    nextVisit: next ? { id: next.id, date: next.date, startMinute: next.startMinute, serviceName: next.serviceName } : null,
    noShowCount: row.noShowCount,
    bookingPaused: row.bookingPaused,
  }
}

/** One of Yoyo's private notes. Owner routes only; never to the model (ADR 0010). */
export type OwnerNoteDto = { id: string; body: string; createdAt: string; updatedAt: string }

export function ownerNoteDto(note: { id: string; body: string; createdAt: Date; updatedAt: Date }): OwnerNoteDto {
  return {
    id: note.id,
    body: note.body,
    createdAt: note.createdAt.toISOString(),
    updatedAt: note.updatedAt.toISOString(),
  }
}

/** One message as both sides read it (ADR 0012, 0093). */
export const MESSAGE_SELECT = {
  id: true,
  body: true,
  fromOwner: true,
  system: true,
  createdAt: true,
  readAt: true,
} satisfies Prisma.MessageSelect

export type MessageRow = Prisma.MessageGetPayload<{ select: typeof MESSAGE_SELECT }>

/**
 * `GET/POST /api/v1/messages`: the client's own thread. No `readAt`: clients
 * get no read receipts in v1 (ADR 0093); adding one later is additive.
 * `system`: an in-app record line written by notify() (ADR 0110), shown as a
 * caption rather than a bubble; always with `fromOwner: true`. Its notice key
 * stays on the server.
 */
export type MessageDto = { id: string; body: string; fromOwner: boolean; system: boolean; createdAt: string }

export function messageDto(message: MessageRow): MessageDto {
  return {
    id: message.id,
    body: message.body,
    fromOwner: message.fromOwner,
    system: message.system,
    createdAt: message.createdAt.toISOString(),
  }
}

/** Yoyo's view of a message: when the other side read it. Owner routes only. */
export type OwnerMessageDto = MessageDto & { readAt: string | null }

export function ownerMessageDto(message: MessageRow): OwnerMessageDto {
  return { ...messageDto(message), readAt: message.readAt ? message.readAt.toISOString() : null }
}

/** One row of Yoyo's inbox (`GET /api/v1/owner/threads`). */
export type OwnerThreadDto = {
  clientId: string
  clientName: string
  /** The latest message, cut to a 100-character preview. */
  lastMessage: string
  lastFromOwner: boolean
  /**
   * True when the preview is a system line (the studio's record of a notice,
   * ADR 0110), not something Yoyo or the client wrote, so the inbox doesn't
   * label it "You: …" (issue #161). Additive: older builds ignore it.
   */
  lastSystem: boolean
  lastAt: string
  /** Messages from the client she hasn't opened yet. */
  unread: number
  /** False once the client is removed or deleted: the thread is read-only. */
  canReply: boolean
}

/**
 * What the inbox reads per client: one line to preview and the unread count.
 * The preview is the latest line a person wrote; `system` sorts false first,
 * so a system line (ADR 0110) is previewed only in a thread that has nothing
 * else. System lines never count unread.
 */
export const OWNER_THREAD_SELECT = {
  id: true,
  name: true,
  status: true,
  messages: {
    select: { body: true, fromOwner: true, system: true, createdAt: true },
    orderBy: [{ system: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }],
    take: 1,
  },
  _count: { select: { messages: { where: { fromOwner: false, readAt: null, system: false } } } },
} satisfies Prisma.UserSelect

export type OwnerThreadRow = Prisma.UserGetPayload<{ select: typeof OWNER_THREAD_SELECT }>

/** Null for a client with no messages yet: there is no inbox row to show. */
export function ownerThreadDto(row: OwnerThreadRow): OwnerThreadDto | null {
  const last = row.messages[0]
  if (!last) return null
  return {
    clientId: row.id,
    clientName: row.name ?? FORMER_CLIENT,
    lastMessage: preview(last.body),
    lastFromOwner: last.fromOwner,
    lastSystem: last.system,
    lastAt: last.createdAt.toISOString(),
    unread: row._count.messages,
    canReply: row.status === 'ACTIVE',
  }
}

/**
 * Yoyo's request cards (ux §4.6, ADRs 0003, 0095, 0097). Owner routes only:
 * the members' answers and notes are owner-only. Never `phraseOk` (FILTERED
 * requests are not shown at all) or anything about the requester's account,
 * their phone included (ADR 0110).
 */
export const OWNER_REQUEST_SELECT = {
  id: true,
  status: true,
  nameGiven: true,
  createdAt: true,
  deadlineAt: true,
  decidedAt: true,
  facts: true,
  summary: true,
  // What computeFacts needs for a request with no stored card yet (CONFIRMING).
  confirmations: {
    select: {
      id: true,
      namedAs: true,
      answer: true,
      note: true,
      respondedAt: true,
      member: { select: { id: true, name: true } },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
} satisfies Prisma.JoinRequestSelect

export type OwnerRequestRow = Prisma.JoinRequestGetPayload<{ select: typeof OWNER_REQUEST_SELECT }>

/** One card in `GET owner/requests`. */
export type OwnerRequestCardDto = {
  id: string
  /** The name the requester gave (person-name safe since submission). */
  name: string
  createdAt: string
  deadlineAt: string
  /** When Yoyo decided; null until she does. */
  decidedAt: string | null
  status: OwnerRequestRow['status']
  confirmedCount: number
  namedCount: number
  /** Every warning on the card: said no / no answer / unmatched name, plus each similar name. */
  warningsCount: number
  /** Whether Yoyo may approve or decline it now: while CONFIRMING or WITH_OWNER (ADR 0119). */
  canDecide: boolean
}

/** `GET owner/requests/[id]`, and the answer to a decision. */
export type OwnerRequestDto = OwnerRequestCardDto & {
  facts: CardFacts
  summary: string | null
  /** Always false: there is no model (ADR 0111). Kept while an app build reads it. */
  summaryIsAi: boolean
}

export function ownerRequestCardDto(row: OwnerRequestRow, facts: CardFacts): OwnerRequestCardDto {
  return {
    id: row.id,
    name: row.nameGiven,
    createdAt: row.createdAt.toISOString(),
    deadlineAt: row.deadlineAt.toISOString(),
    decidedAt: row.decidedAt ? row.decidedAt.toISOString() : null,
    status: row.status,
    confirmedCount: facts.confirmedCount,
    namedCount: facts.namedCount,
    warningsCount: facts.warnings.length + facts.similarNames.length,
    canDecide: isDecidable(row.status),
  }
}

export function ownerRequestDto(row: OwnerRequestRow, facts: CardFacts): OwnerRequestDto {
  return {
    ...ownerRequestCardDto(row, facts),
    // Field by field: storage bookkeeping (summarySource) and anything a later
    // facts version adds stay out until this DTO names them.
    facts: {
      version: facts.version,
      requesterName: facts.requesterName,
      // Cleaned again on the way out: a card stored before notes were cleaned
      // at build time keeps its facts as they were (#166 review).
      people: facts.people.map((p) => ({ ...p, note: cleanNote(p.note) })),
      confirmedCount: facts.confirmedCount,
      namedCount: facts.namedCount,
      confirmedBy: facts.confirmedBy,
      warnings: facts.warnings,
      similarNames: facts.similarNames,
    },
    // Rendered from the facts, not read from the row: a card stored before
    // ADR 0111 may hold the model's text there. Null until the card is built.
    summary: row.summary === null ? null : templateSummary(facts),
    // No model writes anything (ADR 0111); kept because the app reads it.
    summaryIsAi: false,
  }
}
