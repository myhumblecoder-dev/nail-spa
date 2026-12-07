// One thread per client, between them and Yoyo (ADR 0012); the API's rules
// are in ADR 0093. The thread also holds system lines, the in-app record of
// each notice (`system`, written only by notify(), ADR 0110): both sides see
// them and they never count as unread. Any thread with a line, system or not,
// has an inbox row: it is Yoyo's only way into the thread. Every query is scoped by the thread's client id, which a
// client route takes from the session and never from the request.
//
// Reading a thread marks the other side's messages read: the client's GET
// marks Yoyo's, Yoyo's GET marks the client's. The whole thread, not just the
// page, because opening it shows the newest messages first.
//
// Both timestamps come from clock.now() (ADR 0044), not the column default,
// so under a moved dev clock a message is never read before it was sent.
//
// Sends go after the write and never undo it: a failed send is in the Notice
// ledger (ADR 0075), and a throw is logged rather than turning a stored
// message into a 500 the sender would retry (and so send twice).

import { z } from 'zod'
import { prisma } from '@/lib/db'
import { now } from '@/lib/clock'
import { notify, notifyOwner } from '@/lib/notify'
import { noticeKey } from '@/lib/notices'
import { lockLiveUser } from '@/lib/liveUser'
import {
  FORMER_CLIENT,
  MESSAGE_SELECT,
  OWNER_THREAD_SELECT,
  messageDto,
  ownerMessageDto,
  ownerThreadDto,
  type MessageDto,
  type MessageRow,
  type OwnerMessageDto,
  type OwnerThreadDto,
} from '@/lib/dto'

export const MESSAGE_PAGE = 50

/** A message body from either side: 1–2000 characters once trimmed. */
export const MessageBody = z.object({ body: z.string().trim().min(1).max(2000) })

export const INVALID_BODY = { error: 'invalid_body', message: 'Write a message of up to 2000 characters.' } as const

export type MessagePage<M> = { messages: M[]; hasMore: boolean }

type Refused = { ok: false; status: 404 | 409; error: 'not_found' | 'client_inactive'; message: string }

const NOT_FOUND: Refused = { ok: false, status: 404, error: 'not_found', message: "We couldn't find that client." }
const INACTIVE: Refused = {
  ok: false,
  status: 409,
  error: 'client_inactive',
  message: "This client is no longer active, so you can't reply here.",
}

/** The demo account's thread stays out of Yoyo's inbox, like its bookings stay off her calendar. */
const inboxClient = { role: 'CLIENT', isDemo: false } as const

type Cursor = { id: string; createdAt: Date }

/**
 * The message `before` names, looked up only in this thread. `null` when it
 * is not a message here: one answer whether it exists elsewhere or not at all.
 */
function findCursor(clientId: string, before: string): Promise<Cursor | null> {
  return prisma.message.findFirst({ where: { id: before, clientId }, select: { id: true, createdAt: true } })
}

/**
 * Up to MESSAGE_PAGE messages before `cursor` (newest page when absent),
 * returned oldest first.
 */
async function page(clientId: string, cursor: Cursor | undefined): Promise<MessagePage<MessageRow>> {
  // createdAt can tie; the id breaks the tie the same way the order does.
  const where = cursor
    ? {
        clientId,
        OR: [{ createdAt: { lt: cursor.createdAt } }, { createdAt: cursor.createdAt, id: { lt: cursor.id } }],
      }
    : { clientId }
  const rows = await prisma.message.findMany({
    where,
    select: MESSAGE_SELECT,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: MESSAGE_PAGE + 1,
  })
  return { messages: rows.slice(0, MESSAGE_PAGE).reverse(), hasMore: rows.length > MESSAGE_PAGE }
}

/**
 * Checks `before` and only then marks the thread read and reads the page: a
 * refused request changes nothing (issue #113). The mark comes before the read
 * so the page shows what it just marked.
 */
async function openThread(
  clientId: string,
  reader: 'client' | 'owner',
  before: string | undefined
): Promise<MessagePage<MessageRow> | null> {
  let cursor: Cursor | undefined
  if (before !== undefined) {
    const found = await findCursor(clientId, before)
    if (!found) return null
    cursor = found
  }
  await markRead(clientId, reader)
  return page(clientId, cursor)
}

/** Marks what the other side wrote as read by `reader`. */
async function markRead(clientId: string, reader: 'client' | 'owner') {
  await prisma.message.updateMany({
    where: { clientId, fromOwner: reader === 'client', readAt: null },
    data: { readAt: now() },
  })
}

async function afterWrite(send: () => Promise<unknown>) {
  try {
    await send()
  } catch (error) {
    console.error('message notice failed', error)
  }
}

// ---- Client --------------------------------------------------------------------

export async function clientThread(
  clientId: string,
  before?: string
): Promise<{ ok: true; page: MessagePage<MessageDto> } | { ok: false; error: 'invalid_before' }> {
  const rows = await openThread(clientId, 'client', before)
  if (!rows) return { ok: false, error: 'invalid_before' }
  return { ok: true, page: { messages: rows.messages.map(messageDto), hasMore: rows.hasMore } }
}

/** `client` is the signed-in member; `body` is already validated. */
/**
 * Null when the client deleted their account meanwhile: the insert checks
 * under a share lock that they still exist, so a message can't land after a
 * deletion's wipe (lockLiveUser).
 */
export async function postClientMessage(
  client: { id: string; name: string | null },
  body: string
): Promise<MessageDto | null> {
  const message = await prisma.$transaction(async (tx) => {
    if (!(await lockLiveUser(tx, client.id))) return null
    return tx.message.create({
      data: { clientId: client.id, fromOwner: false, body, createdAt: now() },
      select: MESSAGE_SELECT,
    })
  })
  if (!message) return null
  await afterWrite(() =>
    notifyOwner('owner_new_message', {
      key: noticeKey.message(message.id),
      data: { clientId: client.id, clientName: client.name ?? 'A client', text: body },
    })
  )
  return messageDto(message)
}

// ---- Owner ---------------------------------------------------------------------

/**
 * Unread threads first, then the latest message first. Two threads can end at
 * the same instant; the client id then decides, so a re-read never swaps them
 * (issue #151).
 */
export function sortThreads(threads: OwnerThreadDto[]): OwnerThreadDto[] {
  return [...threads].sort(
    (a, b) =>
      Number(b.unread > 0) - Number(a.unread > 0) ||
      b.lastAt.localeCompare(a.lastAt) ||
      (a.clientId < b.clientId ? -1 : a.clientId > b.clientId ? 1 : 0)
  )
}

export async function ownerThreads(): Promise<OwnerThreadDto[]> {
  const rows = await prisma.user.findMany({
    where: { ...inboxClient, messages: { some: {} } },
    select: OWNER_THREAD_SELECT,
  })
  return sortThreads(rows.map(ownerThreadDto).filter((t): t is OwnerThreadDto => t !== null))
}

/** Clients (not the demo account) with a message Yoyo hasn't read: Today's "needs you". */
export function countUnreadThreads(): Promise<number> {
  return prisma.user.count({
    where: { ...inboxClient, messages: { some: { fromOwner: false, readAt: null, system: false } } },
  })
}

async function findClient(clientId: string) {
  const user = await prisma.user.findUnique({
    where: { id: clientId },
    select: { id: true, name: true, role: true, status: true },
  })
  return user?.role === 'CLIENT' ? user : null
}

export type OwnerThread = {
  client: { id: string; name: string; canReply: boolean }
} & MessagePage<OwnerMessageDto>

export async function ownerThread(
  clientId: string,
  before?: string
): Promise<{ ok: true; thread: OwnerThread } | Refused | { ok: false; status: 400; error: 'invalid_before'; message: string }> {
  const client = await findClient(clientId)
  if (!client) return NOT_FOUND
  const rows = await openThread(client.id, 'owner', before)
  if (!rows) return { ok: false, status: 400, error: 'invalid_before', message: "We couldn't load older messages." }
  return {
    ok: true,
    thread: {
      client: { id: client.id, name: client.name ?? FORMER_CLIENT, canReply: client.status === 'ACTIVE' },
      messages: rows.messages.map(ownerMessageDto),
      hasMore: rows.hasMore,
    },
  }
}

/** Only an active client can be written to; a removed or deleted one's thread is read-only. */
export async function ownerReply(clientId: string, body: string): Promise<{ ok: true; message: OwnerMessageDto } | Refused> {
  const client = await findClient(clientId)
  if (!client) return NOT_FOUND
  if (client.status !== 'ACTIVE') return INACTIVE
  const message = await prisma.message.create({
    data: { clientId: client.id, fromOwner: true, body, createdAt: now() },
    select: MESSAGE_SELECT,
  })
  await afterWrite(() => notify(client.id, 'message_from_owner', { key: noticeKey.message(message.id), data: { text: body } }))
  return { ok: true, message: ownerMessageDto(message) }
}
