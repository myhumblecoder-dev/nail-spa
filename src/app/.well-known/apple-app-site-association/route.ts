import { aasaFor } from '@/lib/aasa'

/**
 * The universal-links file Apple's CDN fetches (architecture §10.4). The team
 * is APNS_TEAM_ID: the app, its pushes and this file belong to one Apple team.
 * Until it is set (no domain or team yet) the answer is a bare 404, never a
 * file naming the wrong app. GET handlers are dynamic, so the variable is read
 * per request rather than baked in at build.
 */
export async function GET() {
  const file = aasaFor(process.env.APNS_TEAM_ID)
  if (!file) return new Response(null, { status: 404 })
  return Response.json(file)
}
