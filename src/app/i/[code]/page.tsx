import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { connection } from 'next/server'
import { Landing, stepsFor } from '@/components/Landing'
import { appStoreLink } from '@/lib/appStore'
import { now } from '@/lib/clock'
import { invitePreview } from '@/lib/invitePreview'
import { clientIp } from '@/lib/rateLimit'
import { studioNames } from '@/lib/studioNames'

// The code is in this page's URL: keep it out of the Referer of anything the
// page loads or links to.
export const metadata: Metadata = { title: "You're invited", referrer: 'no-referrer' }

/**
 * An invite link opened without the app (with the app, the universal link
 * opens it instead, ADR 0024). It says only what the preview says (ADR
 * 0037): the inviter's first name when the link can be used and the name
 * passes the person-name rule, a nameless invitation when it doesn't, and
 * otherwise one neutral message. That message also covers being over the
 * rate limit or the database failing, so it blames neither the link nor the
 * reader, and is the same bytes for every case.
 */
export default async function InvitePage({ params }: { params: Promise<{ code: string }> }) {
  await connection()
  const { code } = await params
  const ip = clientIp(new Request('http://localhost/', { headers: await headers() }))
  const [{ studioName, ownerName }, preview] = await Promise.all([studioNames(), invitePreview(code, ip, now())])
  const appStoreUrl = appStoreLink(process.env.APP_STORE_URL)

  if (!preview.valid) {
    return (
      <Landing
        studioName={studioName}
        title="We couldn't check this invite right now."
        lead="Try again in a little while, or ask your friend to send it again."
        appStoreUrl={appStoreUrl}
        after={<p>Have the secret phrase? Get the app and ask to join there.</p>}
        steps={stepsFor(studioName)}
      />
    )
  }

  return (
    <Landing
      studioName={studioName}
      eyebrow={preview.inviterFirstName ? "You're invited" : undefined}
      title={
        preview.inviterFirstName
          ? `${preview.inviterFirstName} invited you to book with ${ownerName}.`
          : `You're invited to book with ${ownerName}.`
      }
      lead="A quiet, one-chair nail studio. Invite only. Get the app to accept."
      appStoreUrl={appStoreUrl}
      after={<p>After installing, tap your link again.</p>}
      steps={stepsFor(studioName)}
    />
  )
}
