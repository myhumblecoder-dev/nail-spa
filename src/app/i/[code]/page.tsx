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
 * 0037): the inviter's first name when the link can be used, else the one
 * generic message, the same for every reason.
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
        title="This invite link isn't working."
        lead="Ask your friend to send you a new one."
        appStoreUrl={appStoreUrl}
        after={<p>Have the secret phrase? Get the app and ask to join there.</p>}
        steps={stepsFor(studioName)}
      />
    )
  }

  return (
    <Landing
      studioName={studioName}
      eyebrow="You're invited"
      title={`${preview.inviterFirstName} invited you to book with ${ownerName}.`}
      lead="A quiet, one-chair nail studio. Invite only. Get the app to accept."
      appStoreUrl={appStoreUrl}
      after={<p>After installing, tap your link again.</p>}
      steps={stepsFor(studioName)}
    />
  )
}
