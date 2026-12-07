// Runs once when a Next.js server starts (not during `next build`). Loading
// the providers module here makes a production with a `fake` provider refuse
// to start instead of failing on the first push it tries to send (ADR 0056).
// Missing production variables are the build's to refuse
// (scripts/vercel-build.mjs), not the server's: failing at start would take
// down every route the live app calls.
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    await import('@/lib/providers')
  }
}
