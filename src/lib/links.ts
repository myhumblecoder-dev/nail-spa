// Shared links and push routes (architecture §9, §10.4, ADR 0051, ADR 0110).
//
// A push carries an app *route* (a path, never a URL) that the iOS Router
// opens. The one *link* is an invite: the website path `/i/<code>` under
// LINK_BASE, which the inviter shares from the app. It is a universal link on
// iPhone in production (the AASA lists `/i/*` only) and the `nailspa://`
// scheme in dev so a link shared from the Simulator opens the app
// (architecture §14.6). Route strings are an API contract with shipped
// builds: add new ones, never rename.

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

/** Website paths a link can point at: the invite only (ux-design §3.2, ADR 0110). */
export const webPath = {
  invite: (code: string) => `/i/${id(code)}`,
} as const

/**
 * `${LINK_BASE}${path}`, falling back to APP_URL. A base ending in "/" (such as
 * `nailspa://`) takes the path without its leading slash, so the dev scheme
 * reads `nailspa://i/<code>` like architecture §14.6 shows.
 */
export function link(path: string): string {
  if (!path.startsWith('/')) throw new Error(`link path must start with "/": ${path}`)
  const base = process.env.LINK_BASE?.trim() || process.env.APP_URL?.trim()
  // A shared bare path is useless to the person who gets it.
  if (!base) throw new Error('LINK_BASE (or APP_URL) must be set to build links')
  return base.endsWith('/') ? `${base}${path.slice(1)}` : `${base}${path}`
}
