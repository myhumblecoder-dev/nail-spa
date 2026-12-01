// Runs once when a Next.js server starts. Loading the providers module here
// makes a misconfigured production (a `fake` provider) refuse to start instead
// of failing on the first text it tries to send (ADR 0056).
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    await import('@/lib/providers')
  }
}
