import type { Metadata } from 'next'
import { connection } from 'next/server'
import { LegalPage } from '@/components/LegalPage'
import { studioNames } from '@/lib/studioNames'

export const metadata: Metadata = { title: 'Support' }

// Placeholder until the owner picks a support contact (ADR 0091).
export default async function SupportPage() {
  await connection()
  const { studioName, ownerName } = await studioNames()

  return (
    <LegalPage studioName={studioName} title="Support">
      <section className="flex flex-col gap-2">
        <h2>Questions about a visit</h2>
        <p>Message {ownerName} in the app — Messages is the quickest way to reach her.</p>
      </section>
      <section className="flex flex-col gap-2">
        <h2>Joining</h2>
        <p>
          {studioName} is invite-only. Ask a friend who is a client to invite you, or, if a friend gave you the secret
          phrase, ask to join in the app.
        </p>
      </section>
      <section className="flex flex-col gap-2">
        <h2>Deleting your account</h2>
        <p>In the app, open Account and choose Delete account. Upcoming visits are cancelled.</p>
      </section>
      <section className="flex flex-col gap-2">
        <h2>Contact</h2>
        <p>A support email address will be listed here before launch.</p>
      </section>
    </LegalPage>
  )
}
