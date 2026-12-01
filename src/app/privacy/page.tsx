import type { Metadata } from 'next'
import { connection } from 'next/server'
import { LegalPage } from '@/components/LegalPage'
import { studioNames } from '@/lib/studioNames'

export const metadata: Metadata = { title: 'Privacy' }

// Placeholder until the owner's final text (ADR 0091). The AI disclosure is
// here already because it is a fact of how the app works (architecture §7).
export default async function PrivacyPage() {
  await connection()
  const { studioName, ownerName } = await studioNames()

  return (
    <LegalPage studioName={studioName} title="Privacy">
      <section className="flex flex-col gap-2">
        <h2>What we keep</h2>
        <ul>
          <li>Your name, mobile number and the Apple or Google account you sign in with.</li>
          <li>Your visits, payments marked by {ownerName}, and messages with {ownerName}.</li>
          <li>If you ask to join: the names you give and the answers of the people you name.</li>
        </ul>
      </section>
      <section className="flex flex-col gap-2">
        <h2>What we never share</h2>
        <p>
          {studioName} is invite-only and private. Clients never see other clients, who invited whom, or the
          studio&apos;s address in the app; the address is sent by text the day before a visit.
        </p>
      </section>
      <section className="flex flex-col gap-2">
        <h2>AI</h2>
        <p>
          To help {ownerName} with join requests and her daily schedule, join-request names and answers and schedule
          facts may be processed by an AI provider. {ownerName}&apos;s private notes about clients are never sent to
          it, and the AI never decides who joins or who books.
        </p>
      </section>
      <section className="flex flex-col gap-2">
        <h2>Deleting your account</h2>
        <p>You can delete your account at any time in the app, under Account.</p>
      </section>
    </LegalPage>
  )
}
