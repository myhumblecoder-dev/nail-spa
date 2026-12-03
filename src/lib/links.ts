// Links in texts and routes in pushes (architecture §9, ADR 0051).
//
// A push carries an app *route* (a path, never a URL) that the iOS Router
// opens. A text carries a *link*: the website path of the same shape under
// LINK_BASE, which is a universal link on iPhone in production and the
// `nailspa://` scheme in dev so a link copied from the outbox opens the
// Simulator app (architecture §14.6). Route strings are an API contract with
// shipped builds: add new ones, never rename.

const id = (value: string) => encodeURIComponent(value)

/** The push route table (architecture §9, ux-design §4.10). */
export const appRoute = {
  ownerRequest: (requestId: string) => `/owner/requests/${id(requestId)}`,
  ownerCalendar: (date: string) => `/owner/calendar/${id(date)}`,
  ownerThread: (clientId: string) => `/owner/threads/${id(clientId)}`,
  ownerBriefing: (date: string) => `/owner/briefing/${id(date)}`,
  ownerToday: '/owner/today',
  booking: (bookingId: string) => `/bookings/${id(bookingId)}`,
  messages: '/messages',
  confirmation: (confirmationId: string) => `/confirmations/${id(confirmationId)}`,
} as const

const SEGMENT = '[^/?#\\s]+'
const DATE = '\\d{4}-\\d{2}-\\d{2}'
const ROUTE_PATTERNS = [
  `/owner/requests/${SEGMENT}`,
  `/owner/calendar/${DATE}`,
  `/owner/threads/${SEGMENT}`,
  `/owner/briefing/${DATE}`,
  '/owner/today',
  `/bookings/${SEGMENT}`,
  '/messages',
  `/confirmations/${SEGMENT}`,
].map((p) => new RegExp(`^${p}$`))

/** True only for a path in the route table: what notify checks before any push. */
export function isAppRoute(route: string): boolean {
  return ROUTE_PATTERNS.some((re) => re.test(route))
}

/** Website paths that texts link to (ux-design §3.2). */
export const webPath = {
  invite: (code: string) => `/i/${id(code)}`,
  memberConfirmation: (confirmationId: string) => `/m/${id(confirmationId)}`,
  book: '/book',
  booking: (bookingId: string) => `/bookings/${id(bookingId)}`,
  messages: '/messages',
} as const

/**
 * `${LINK_BASE}${path}`, falling back to APP_URL. A base ending in "/" (such as
 * `nailspa://`) takes the path without its leading slash, so the dev scheme
 * reads `nailspa://m/<id>` like architecture §14.6 shows.
 */
export function link(path: string): string {
  if (!path.startsWith('/')) throw new Error(`link path must start with "/": ${path}`)
  const base = process.env.LINK_BASE?.trim() || process.env.APP_URL?.trim()
  // A text with a bare path in it is useless to the person who gets it.
  if (!base) throw new Error('LINK_BASE (or APP_URL) must be set to build links in texts')
  return base.endsWith('/') ? `${base}${path.slice(1)}` : `${base}${path}`
}
