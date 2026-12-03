// Runs once when a Next.js server starts (not during `next build`). Loading
// the providers module makes a production with a `fake` provider refuse to
// start (ADR 0056). A real provider missing its variables only warns here:
// failing would take down every route, including the ones the live app calls
// that never text. The production build refuses it (scripts/vercel-build.mjs)
// and each send refuses it on its own (ADR 0104).
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { providerConfigWarnings } = await import('@/lib/providers')
    for (const warning of providerConfigWarnings(process.env)) console.warn(`[providers] ${warning}`)
  }
}
