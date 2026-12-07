import type { Metadata } from 'next'
import { connection } from 'next/server'
import { LegalPage } from '@/components/LegalPage'
import { DEVELOPER, SUPPORT_EMAIL } from '@/lib/contact'
import { studioNames } from '@/lib/studioNames'

export const metadata: Metadata = { title: 'Support' }

// The contact reads SUPPORT_EMAIL, the owner's chosen support address, which
// App Store Connect lists too (ADR 0091; launch runbook, architecture §8.5).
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
        <h2>Reporting a message</h2>
        <p>
          Touch and hold the message and choose Report. The developer looks at every report within a day.
        </p>
      </section>
      <section className="flex flex-col gap-2">
        <h2>Deleting your account</h2>
        <p>
          In the app, open Account and choose Delete account. It is also on any screen you see before you&apos;re a
          member, such as the terms. Upcoming visits are cancelled, and the app asks Apple to revoke its Sign in with
          Apple access.
        </p>
      </section>
      <section className="flex flex-col gap-2">
        <h2>Contact</h2>
        <p>The {studioName} app is developed and operated by {DEVELOPER}.</p>
        {SUPPORT_EMAIL ? (
          <p>
            For anything about the app, email <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.
          </p>
        ) : (
          <p>[Placeholder] A support email address will be listed here before launch.</p>
        )}
      </section>
    </LegalPage>
  )
}
