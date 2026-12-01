import type { Metadata } from 'next'
import { connection } from 'next/server'
import { Landing, stepsFor } from '@/components/Landing'
import { appStoreLink } from '@/lib/appStore'
import { studioNames } from '@/lib/studioNames'

export const metadata: Metadata = { title: 'Open in the app', referrer: 'no-referrer' }

/**
 * A member-confirmation link opened without the app. The id is never looked
 * up: it is not a credential (ux §3.2), and the page must not hint at who
 * asked or about what. The question itself is answered in the app.
 */
export default async function ConfirmationPage() {
  await connection()
  const { studioName, ownerName } = await studioNames()

  return (
    <Landing
      studioName={studioName}
      title={`Open this in the ${studioName} app`}
      lead={`This link opens a quick question from ${ownerName}. You can answer it in the app.`}
      appStoreUrl={appStoreLink(process.env.APP_STORE_URL)}
      after={<p>After installing, tap your link again.</p>}
      steps={stepsFor(studioName)}
    />
  )
}
