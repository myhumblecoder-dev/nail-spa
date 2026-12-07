import type { Metadata } from 'next'
import { connection } from 'next/server'
import { LegalPage } from '@/components/LegalPage'
import { getSettingsCached } from '@/lib/settings'
import { DEVELOPER } from '@/lib/contact'
import { studioNames } from '@/lib/studioNames'

export const metadata: Metadata = { title: 'Terms' }

async function studioTerms(): Promise<{ text: string; version: number } | null> {
  try {
    const settings = await getSettingsCached()
    // Only the terms: the settings row also holds the phrase and the address.
    return settings.studioTerms.trim() ? { text: settings.studioTerms, version: settings.termsVersion } : null
  } catch (error) {
    console.error('terms page: could not read Settings', error)
    return null
  }
}

// Placeholder platform terms until the owner's final text (ADR 0091); the
// studio terms are the live ones members accept in the app (ADR 0034).
export default async function TermsPage() {
  await connection()
  const [{ studioName, ownerName }, terms] = await Promise.all([studioNames(), studioTerms()])

  return (
    <LegalPage studioName={studioName} title="Terms">
      <section className="flex flex-col gap-2">
        <h2>Using {studioName}</h2>
        <ul>
          <li>
            The {studioName} app is developed and operated by {DEVELOPER}. {ownerName} runs the studio and sets the
            studio terms below.
          </li>
          <li>{studioName} is invite-only. Membership is {ownerName}&apos;s decision.</li>
          <li>You can change or cancel a visit in the app up to the day before.</li>
          <li>You pay {ownerName} directly; the app never takes card details.</li>
          <li>
            No abusive, threatening or objectionable messages. You can report any message you receive; the developer
            looks at every report within a day, and anyone who breaks this rule can be removed.
          </li>
        </ul>
      </section>
      <section className="flex flex-col gap-2">
        <h2>Studio terms</h2>
        {terms ? (
          <>
            <p className="whitespace-pre-line">{terms.text}</p>
            <p className="text-caption">Version {terms.version}. You accept these in the app before booking.</p>
          </>
        ) : (
          <p>The studio terms are shown in the app before you book.</p>
        )}
      </section>
    </LegalPage>
  )
}
