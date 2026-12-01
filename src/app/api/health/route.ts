import { prisma } from '@/lib/db'

/**
 * Liveness with a trivial database round trip: `scripts/ios-test.sh` waits on
 * it, and uptime checks read it. The error is logged, never echoed.
 */
export async function GET() {
  try {
    await prisma.$queryRaw`SELECT 1`
    return Response.json({ ok: true }, { headers: { 'cache-control': 'no-store' } })
  } catch (error) {
    console.error('health: database unreachable', error)
    return Response.json({ ok: false }, { status: 503, headers: { 'cache-control': 'no-store' } })
  }
}
