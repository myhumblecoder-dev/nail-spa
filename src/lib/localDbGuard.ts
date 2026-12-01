/**
 * Refuses to let a destructive local command (`db:reset`, `db:seed`) run
 * against anything but the local Docker database (ADR 0059).
 *
 * The host is what matters, not NODE_ENV or a word in the URL: a Neon URL in
 * .env.local is one copy-paste away, and `db push --force-reset` would wipe it.
 *
 * Plain, erasable TypeScript only: `scripts/db-reset.mjs` imports this file
 * directly through Node's type stripping, with no build step.
 */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1'])

export function assertLocalDatabase(url: string | undefined, command = 'this command'): void {
  let host = ''
  try {
    host = url ? new URL(url).hostname.toLowerCase() : ''
  } catch {
    host = ''
  }
  if (!LOCAL_HOSTS.has(host)) {
    // Name the host only; the URL itself carries the password.
    const seen = host ? `DATABASE_URL host is "${host}"` : 'DATABASE_URL is missing or unreadable'
    throw new Error(`Refusing: ${command} only runs against localhost (${seen}).`)
  }
}
