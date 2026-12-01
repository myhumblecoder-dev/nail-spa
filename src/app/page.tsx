import { connection } from 'next/server'
import { Landing, stepsFor } from '@/components/Landing'
import { appStoreLink } from '@/lib/appStore'
import { studioNames } from '@/lib/studioNames'

// The website is a landing page; booking, joining and everything else happen
// in the iOS app (ADR 0091).
export default async function Home() {
  // APP_STORE_URL and the names are read per request, not baked in at build.
  await connection()
  const { studioName, ownerName } = await studioNames()

  return (
    <Landing
      studioName={studioName}
      eyebrow="A one-chair nail studio"
      title={`Book with ${ownerName} — by invitation.`}
      lead={`A calm, quiet studio where it's just you and ${ownerName}. No rush, no upsell — just lovely nails.`}
      appStoreUrl={appStoreLink(process.env.APP_STORE_URL)}
      after={<p>Have the secret phrase from a friend? You can ask to join in the app.</p>}
      steps={stepsFor(studioName)}
    />
  )
}
