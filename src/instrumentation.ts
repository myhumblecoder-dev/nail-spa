// Runs once when a Next.js server starts (not during `next build`). Loading
// the providers module makes a production with a `fake` provider refuse to
// start (ADR 0056); assertProviderConfig does the same for a real provider
// missing its variables (ADR 0104), instead of failing on the first send.
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { assertProviderConfig } = await import('@/lib/providers')
    assertProviderConfig(process.env)
  }
}
