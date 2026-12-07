/**
 * `pnpm db:seed` (and the second half of `pnpm db:reset`): the local database
 * to a known world, from docs/architecture.md §14.4.
 *
 * Localhost only (ADR 0059): the guard runs before anything is imported that
 * could open a connection. There are no phone numbers (ADR 0110): every
 * persona's phone is written null, which also clears one an older seed left.
 *
 * Re-runnable without a reset. Every row has a fixed id; the seed upserts the
 * personas and the studio settings, and deletes and recreates everything the
 * personas own (bookings, invites, requests, messages, notes) plus the closed
 * days and every rate-limit window, all in one transaction. So a flow you exercised as Kara or Nina is
 * undone by re-seeding, and users who signed in for real are left alone.
 *
 * Dates are relative to the dev clock's studio today (`clock.now()`, so
 * DEV_NOW moves them), which keeps "Kara tomorrow at 10:00" true whenever you
 * seed.
 */
import { config } from 'dotenv'
import { assertLocalDatabase } from '../src/lib/localDbGuard'
import type { StoredFacts } from '../src/lib/requestCard'

// The same order as prisma.config.ts; an inline DATABASE_URL still wins.
config({ path: '.env.local', quiet: true })
config({ path: '.env', quiet: true })

try {
  assertLocalDatabase(process.env.DATABASE_URL, 'db:seed')
} catch (error) {
  console.error((error as Error).message)
  process.exit(1)
}

const DEV_INVITE_CODE = 'DEVINVITE0000000000000'
// Also printed, so the "can't be used" message is one `simctl openurl` away.
const EXPIRED_INVITE_CODE = 'DEVEXPIRED000000000000'

const RAE_APPLE_SUB = 'dev-apple-sub-rae'

const HOUR = 3600_000
const DAY = 24 * HOUR

const P = {
  owner: 'persona_owner',
  kara: 'persona_l1',
  mia: 'persona_l2',
  priya: 'persona_requester',
  nina: 'persona_newcomer',
  rae: 'persona_removed',
  demo: 'persona_demo',
} as const
// Not a persona (nobody signs in as him): the requester behind the card that
// is already with Yoyo, so the card screen has content on a fresh seed.
const JAMIE = 'seed_requester_jamie'
const SEEDED_USERS = [...Object.values(P), JAMIE]
const SEEDED_REQUESTS = ['req_priya', 'req_jamie']

const STUDIO_TERMS = `Yo Candy Nails studio terms (v1)

- Visits are by appointment only, one client per day.
- Please cancel or change in the app by the evening before.
- Two missed visits pause booking until Yoyo clears it.
- Pay Yoyo in person or on Venmo after your visit.`

const SERVICES = [
  { id: 'svc_gel', name: 'Gel manicure', priceCents: 4500, durationMinutes: 60, sortOrder: 0 },
  { id: 'svc_polish', name: 'Classic manicure', priceCents: 3000, durationMinutes: 45, sortOrder: 1 },
  { id: 'svc_pedicure', name: 'Spa pedicure', priceCents: 5500, durationMinutes: 60, sortOrder: 2 },
  // 90 minutes, so a start after 12:30 cannot end by 14:00.
  { id: 'svc_fullset', name: 'Gel full set', priceCents: 7500, durationMinutes: 90, sortOrder: 3 },
]

async function main() {
  // Imported only after the guard: nothing below may run against a remote URL.
  const { prisma } = await import('../src/lib/db')
  const { now: clockNow } = await import('../src/lib/clock')
  const { todayInStudio } = await import('../src/lib/studioTime')
  const { addDays, applyNoShow, dayHoldFor } = await import('../src/lib/booking')
  const { hashCode } = await import('../src/lib/codes')
  const { candidatesFor, identityHmac } = await import('../src/lib/blocklist')

  const now = clockNow()
  const ago = (ms: number) => new Date(now.getTime() - ms)
  const ahead = (ms: number) => new Date(now.getTime() + ms)

  try {
    await prisma.$transaction(
      async (tx) => {
        // Settings first: the studio's time zone decides what "today" is. The
        // rule fields are written out so a tester's edits are undone too.
        const studioSettings = {
            studioName: 'Yo Candy Nails',
            ownerName: 'Yoyo',
            timezone: 'America/New_York',
            secretPhrase: 'babycakes',
            dayStartMinute: 540,
            dayEndMinute: 840,
            slotStepMinutes: 30,
            bookingWindowDays: 28,
            maxUpcoming: 1,
            noShowLimit: 2,
            inviteTtlDays: 7,
            requestTimeoutHours: 48,
            termsVersion: 1,
            studioTerms: STUDIO_TERMS,
            venmoHandle: 'yoyo-nails',
            address: '123 Example Lane, Springfield',
            addressNote: 'Side door, ring the bell.',
        }
        const studio = await tx.settings.upsert({
          where: { id: 1 },
          create: { id: 1, ...studioSettings },
          update: studioSettings,
        })
        const today = todayInStudio(now, studio.timezone)
        const tomorrow = addDays(today, 1)

        // What the personas own goes first, so nothing below collides with a
        // row a previous seed or a manual test left behind.
        const owned = { in: SEEDED_USERS }
        await tx.joinRequest.deleteMany({ where: { requesterId: owned } })
        await tx.invite.deleteMany({ where: { OR: [{ inviterId: owned }, { usedById: owned }] } })
        await tx.booking.deleteMany({ where: { clientId: owned } })
        await tx.message.deleteMany({ where: { clientId: owned } })
        await tx.clientNote.deleteMany({ where: { clientId: owned } })
        // The seeded requests keep their ids too: without this, Yoyo's card push
        // for a re-seeded req_priya would be skipped as last session's duplicate,
        // and so would approving her again, leaving no welcome line in the
        // thread the messages wipe above just emptied (ADR 0110).
        await tx.notice.deleteMany({
          where: {
            key: {
              in: SEEDED_REQUESTS.flatMap((id) => [`request-card:${id}`, `request-approved:${id}`, `request-declined:${id}`]),
            },
          },
        })
        // A client's report pushes Yoyo under `message-report:<message>:<reporter>`,
        // and a client reports only in her own thread. The message wipe above
        // takes the personas' reports with it, so their notices go too, or the
        // same report after a re-seed would be skipped as a duplicate (issue
        // #163). Anyone else's report row stays, and so does its notice: a
        // repeat of a kept report must not push again.
        await tx.notice.deleteMany({
          where: { OR: SEEDED_USERS.map((id) => ({ key: { startsWith: 'message-report:', endsWith: `:${id}` } })) },
        })
        await tx.closedDay.deleteMany({})
        // Every limit starts from zero. Windows outlive a seed otherwise, so a
        // few UI runs in a row would hit one (PR #123). Local only: the guard
        // above refuses any other database.
        await tx.rateLimit.deleteMany({})

        for (const s of SERVICES) {
          await tx.service.upsert({ where: { id: s.id }, create: { ...s, active: true }, update: { ...s, active: true } })
        }
        // Not deleted: a booking may still point at a tester's service (Restrict).
        await tx.service.updateMany({
          where: { id: { notIn: SERVICES.map((s) => s.id) } },
          data: { active: false },
        })

        // ---- People (parents before children, for invitedById) ----
        const admitted = (days: number) => ({
          termsAcceptedAt: ago(days * DAY),
          termsVersion: 1,
          admittedAt: ago(days * DAY),
        })
        const mia = applyNoShow(applyNoShow({ noShowCount: 0, bookingPaused: false }, studio.noShowLimit), studio.noShowLimit)
        const users = [
          { id: P.owner, role: 'OWNER', status: 'ACTIVE', name: 'Yoyo', depth: 0, joinedVia: 'OWNER_BOOTSTRAP', invitedById: null, ...admitted(400) },
          { id: P.kara, name: 'Kara Lee', email: 'kara@example.com', depth: 1, joinedVia: 'INVITE', invitedById: P.owner, ...admitted(200) },
          { id: P.mia, name: 'Mia Chen', email: 'mia@example.com', depth: 2, joinedVia: 'INVITE', invitedById: P.kara, ...admitted(90), ...mia },
          // Depth 2 (as an approved request): the App Review account must never be
          // able to make an invite link, which would let a reviewer bring anyone in.
          { id: P.demo, name: 'App Review', depth: 2, joinedVia: 'REQUEST', invitedById: null, isDemo: true, ...admitted(30) },
          { id: P.rae, status: 'REMOVED', name: 'Rae', email: 'rae@example.com', depth: 2, joinedVia: 'INVITE', invitedById: P.kara, ...admitted(120), removedAt: ago(20 * DAY) },
          { id: P.priya, status: 'PENDING', name: 'Priya Shah', termsAcceptedAt: ago(HOUR), termsVersion: 1 },
          // The start of onboarding (ADR 0110: no phone step): needs_terms.
          { id: P.nina, status: 'PENDING', name: 'Nina' },
          { id: JAMIE, status: 'PENDING', name: 'Jamie Ortiz', termsAcceptedAt: ago(3 * DAY), termsVersion: 1 },
        ] as const
        for (const u of users) {
          // Every column the seed cares about, reset on update as well, so a
          // persona that went through a flow is put back where it started.
          const data = {
            role: 'CLIENT' as const,
            status: 'ACTIVE' as const,
            email: null,
            phone: null,
            phoneVerifiedAt: null,
            smsOptedOutAt: null,
            depth: null,
            joinedVia: null,
            invitedById: null,
            admittedAt: null,
            removedAt: null,
            termsAcceptedAt: null,
            termsVersion: null,
            noShowCount: 0,
            bookingPaused: false,
            pauseClearedAt: null,
            isDemo: false,
            ...u,
          }
          await tx.user.upsert({ where: { id: u.id }, create: data, update: data })
        }

        // A fake phone for Yoyo, so owner pushes (new booking, moved, cancelled)
        // land in /dev/outbox instead of being skipped for want of a device. The
        // fake push provider never contacts APNs.
        const ownerDevice = { userId: P.owner, platform: 'ios', apnsEnv: 'sandbox' }
        await tx.deviceToken.upsert({
          where: { token: 'dev-owner-device' },
          create: { token: 'dev-owner-device', ...ownerDevice },
          update: ownerDevice,
        })

        // ---- Bookings: dayHold only ever from booking.dayHoldFor ----
        const service = (id: string) => SERVICES.find((s) => s.id === id)!
        const isDemo = (id: string) => users.some((u) => u.id === id && 'isDemo' in u && u.isDemo)
        const bookings = [
          { id: 'bk_kara_tomorrow', clientId: P.kara, date: tomorrow, startMinute: 600, status: 'BOOKED', svc: 'svc_gel' },
          { id: 'bk_kara_last_month', clientId: P.kara, date: addDays(today, -30), startMinute: 660, status: 'COMPLETED', svc: 'svc_fullset', paid: true },
          { id: 'bk_kara_cancelled', clientId: P.kara, date: addDays(today, -12), startMinute: 600, status: 'CANCELLED', svc: 'svc_polish', cancelledBy: 'CLIENT' },
          { id: 'bk_mia_last_week', clientId: P.mia, date: addDays(today, -7), startMinute: 630, status: 'COMPLETED', svc: 'svc_pedicure' },
          { id: 'bk_mia_no_show_1', clientId: P.mia, date: addDays(today, -21), startMinute: 600, status: 'NO_SHOW', svc: 'svc_gel' },
          { id: 'bk_mia_no_show_2', clientId: P.mia, date: addDays(today, -14), startMinute: 720, status: 'NO_SHOW', svc: 'svc_gel' },
        ] as const
        // Anyone else holding a day the seed needs (a user who signed in for
        // real and booked) would hit the unique index halfway through; say
        // which booking instead, so it can be cancelled or deleted.
        const neededHolds = bookings
          .map((b) => dayHoldFor(b.status, b.date, { demo: isDemo(b.clientId) }))
          .filter((d): d is string => d !== null)
        const clash = await tx.booking.findMany({
          where: { dayHold: { in: neededHolds } },
          select: { id: true, clientId: true, dayHold: true },
        })
        if (clash.length > 0) {
          const list = clash.map((c) => `booking ${c.id} (client ${c.clientId}) holds ${c.dayHold}`).join('; ')
          throw new Error(`db:seed: ${list}, a day the seed needs. Cancel or delete it, then seed again. Nothing was changed.`)
        }
        // Seeded bookings keep their ids across seeds, but the Notice ledger
        // outlives them: without this, a re-seeded bk_kara_tomorrow's change or
        // cancel notice would be skipped as a duplicate of last session's. Keys
        // put the booking id between colons (`booking-change:<id>:<n>`,
        // `reminder:<id>:<date>`) or at the end (`booking-cancel:<id>`).
        await tx.notice.deleteMany({
          where: {
            OR: bookings.flatMap((b) => [{ key: { endsWith: `:${b.id}` } }, { key: { contains: `:${b.id}:` } }]),
          },
        })
        for (const b of bookings) {
          const s = service(b.svc)
          await tx.booking.create({
            data: {
              id: b.id,
              clientId: b.clientId,
              serviceId: s.id,
              date: b.date,
              startMinute: b.startMinute,
              status: b.status,
              dayHold: dayHoldFor(b.status, b.date, { demo: isDemo(b.clientId) }),
              serviceName: s.name,
              durationMinutes: s.durationMinutes,
              priceCents: s.priceCents,
              paidAt: 'paid' in b ? ago(29 * DAY) : null,
              cancelledBy: 'cancelledBy' in b ? b.cancelledBy : null,
              cancelledAt: 'cancelledBy' in b ? ago(14 * DAY) : null,
              createdAt: ago(40 * DAY),
            },
          })
        }

        // ---- Closed days: a Sunday at least six days out, and Mon–Wed the week after ----
        // Never sooner: later stories book and query <+3> and <+5> as open days,
        // whatever weekday the seed runs on. The latest closed day is today+22,
        // inside the 28-day window.
        const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay()
        let sunday = addDays(today, 6)
        while (weekday(sunday) !== 0) sunday = addDays(sunday, 1)
        await tx.closedDay.createMany({
          data: [
            { date: sunday, note: 'Sunday off' },
            { date: addDays(sunday, 8), note: 'Away' },
            { date: addDays(sunday, 9), note: 'Away' },
            { date: addDays(sunday, 10), note: 'Away' },
          ],
        })

        // ---- Invites ----
        await tx.invite.createMany({
          data: [
            {
              id: 'inv_kara_nina',
              codeHash: hashCode(DEV_INVITE_CODE),
              inviterId: P.kara,
              inviteeName: 'Nina',
              // Bound to nothing but the code (ADR 0110): anyone may redeem it first.
              toPhone: '',
              createdAt: ago(HOUR),
              expiresAt: ahead(studio.inviteTtlDays * DAY - HOUR),
            },
            {
              id: 'inv_kara_expired',
              codeHash: hashCode(EXPIRED_INVITE_CODE),
              inviterId: P.kara,
              inviteeName: 'Lee Wong',
              toPhone: '',
              createdAt: ago((studio.inviteTtlDays + 3) * DAY),
              expiresAt: ago(3 * DAY),
            },
          ],
        })

        // ---- Join requests ----
        const timeout = studio.requestTimeoutHours * HOUR
        const priyaAt = ago(HOUR)
        await tx.joinRequest.create({
          data: {
            id: 'req_priya',
            requesterId: P.priya,
            status: 'CONFIRMING',
            nameGiven: 'Priya Shah',
            phraseOk: true,
            createdAt: priyaAt,
            deadlineAt: new Date(priyaAt.getTime() + timeout),
            confirmations: {
              create: [
                { id: 'conf_priya_kara', namedAs: 'Kara Lee', memberId: P.kara, createdAt: priyaAt },
                { id: 'conf_priya_jen', namedAs: 'Jen S.', memberId: null, createdAt: priyaAt },
              ],
            },
          },
        })
        const jamieAt = ago(3 * DAY)
        const jamieDeadline = new Date(jamieAt.getTime() + timeout)
        await tx.joinRequest.create({
          data: {
            id: 'req_jamie',
            requesterId: JAMIE,
            status: 'WITH_OWNER',
            nameGiven: 'Jamie Ortiz',
            phraseOk: true,
            createdAt: jamieAt,
            deadlineAt: jamieDeadline,
            ownerNotifiedAt: jamieDeadline,
            // What requestCard.computeFacts stores for these confirmations.
            facts: {
              version: 1,
              requesterName: 'Jamie Ortiz',
              people: [
                { namedAs: 'Kara Lee', member: { id: P.kara, name: 'Kara Lee' }, outcome: 'yes', note: 'Gym friend, lovely.' },
                { namedAs: 'Mia Chen', member: { id: P.mia, name: 'Mia Chen' }, outcome: 'no_answer', note: null },
              ],
              confirmedCount: 1,
              namedCount: 2,
              confirmedBy: { id: P.kara, name: 'Kara Lee' },
              warnings: ['no_answer'],
              similarNames: [],
            } satisfies StoredFacts,
            // requestCard.templateSummary over these facts (ADR 0111); seed.db.test checks they agree.
            summary: 'Jamie Ortiz named 2 people; 1 confirmed. Kara Lee said yes: "Gym friend, lovely." Mia Chen didn\'t answer by the deadline.',
            confirmations: {
              create: [
                { id: 'conf_jamie_kara', namedAs: 'Kara Lee', memberId: P.kara, answer: 'YES', note: 'Gym friend, lovely.', respondedAt: ago(2 * DAY), createdAt: jamieAt },
                { id: 'conf_jamie_mia', namedAs: 'Mia Chen', memberId: P.mia, createdAt: jamieAt },
              ],
            },
          },
        })

        // ---- Messages: one unread each way in both threads ----
        const thread = (clientId: string, prefix: string, lines: [boolean, string][]) =>
          lines.map(([fromOwner, body], i) => ({
            id: `${prefix}_${i + 1}`,
            clientId,
            fromOwner,
            body,
            createdAt: ago((lines.length - i) * HOUR),
            // The last message from each side is unread.
            readAt: i < lines.length - 2 ? ago((lines.length - i - 1) * HOUR) : null,
          }))
        await tx.message.createMany({
          data: [
            ...thread(P.kara, 'msg_kara', [
              [false, 'Hi Yoyo! Could we try a deep red this time?'],
              [true, 'Of course, I have a new burgundy you will love.'],
              [false, 'Perfect, see you tomorrow!'],
              [true, 'See you at 10. Side door as usual.'],
            ]),
            ...thread(P.mia, 'msg_mia', [
              [true, 'Hi Mia, we missed you on your last visit. Everything ok?'],
              [false, 'So sorry, I mixed up the days. Can I book again?'],
              [true, 'No problem, I will clear your pause this week.'],
            ]),
          ],
        })
        await tx.clientNote.create({
          data: {
            id: 'note_mia',
            clientId: P.mia,
            body: 'Prefers short almond shape. Missed two visits: check in before clearing her pause.',
            createdAt: ago(7 * DAY),
          },
        })

        // ---- Rae's block list rows: HMACs only (ADR 0039) ----
        // A tester who removed Kara or Mia leaves block rows for their email;
        // clear every seeded identity but Rae's so they can sign in again.
        const others = users.filter((u) => u.id !== P.rae).map((u) => ('email' in u ? u.email : null))
        const unblock = candidatesFor({ emails: others })
        await tx.blockedIdentity.deleteMany({ where: { OR: unblock.map(({ kind, valueHmac }) => ({ kind, valueHmac })) } })

        // Her email and Apple sub: blocking covers only those (ADR 0110).
        const blocked = [
          { id: 'blk_rae_email', kind: 'email', value: 'rae@example.com' },
          { id: 'blk_rae_apple', kind: 'apple', value: RAE_APPLE_SUB },
        ] as const
        // blk_rae_phone: the inert row an older seed wrote, gone on re-seed.
        await tx.blockedIdentity.deleteMany({ where: { id: { in: [...blocked.map((b) => b.id), 'blk_rae_phone'] } } })
        for (const b of blocked) {
          const valueHmac = identityHmac(b.kind, b.value)
          await tx.blockedIdentity.upsert({
            where: { kind_valueHmac: { kind: b.kind, valueHmac } },
            create: { id: b.id, kind: b.kind, valueHmac, name: 'Rae', createdAt: ago(20 * DAY) },
            update: { name: 'Rae' },
          })
        }

        // Her Apple sign-in, so a test-signed token for this sub finds Rae.
        await tx.account.upsert({
          where: { provider_providerAccountId: { provider: 'apple', providerAccountId: RAE_APPLE_SUB } },
          create: { id: 'acct_rae_apple', userId: P.rae, provider: 'apple', providerAccountId: RAE_APPLE_SUB, email: 'rae@example.com' },
          update: { userId: P.rae, email: 'rae@example.com' },
        })

        return { today, tomorrow, timezone: studio.timezone }
      },
      { timeout: 30_000 },
    ).then(({ today, timezone }) => {
      console.log(`db:seed: seeded for studio today ${today} (${timezone}, now ${now.toISOString()}).\n`)
      console.table(
        [
          ['persona_owner', 'Yoyo (owner)', 'owner mode'],
          ['persona_l1', 'Kara Lee (level 1)', 'booked tomorrow 10:00; asked about Priya'],
          ['persona_l2', 'Mia Chen (level 2)', 'two no-shows, booking paused'],
          ['persona_requester', 'Priya Shah', 'request with the members'],
          ['persona_newcomer', 'Nina', 'terms, then the dev invite'],
          ['persona_removed', 'Rae (removed)', 'neutral removed screen'],
          ['persona_demo', 'App Review (demo)', 'bookings hold no day'],
        ].map(([id, who, state]) => ({ id, who, state })),
      )
      console.log(`\nDev invite (Kara, for Nina; first redeemer wins): nailspa://i/${DEV_INVITE_CODE}`)
      console.log(`Expired invite:           nailspa://i/${EXPIRED_INVITE_CODE}`)
    })
  } finally {
    await prisma.$disconnect()
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
