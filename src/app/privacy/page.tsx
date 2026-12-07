import type { Metadata } from 'next'
import { connection } from 'next/server'
import { LegalPage } from '@/components/LegalPage'
import { DEVELOPER } from '@/lib/contact'
import { studioNames } from '@/lib/studioNames'

export const metadata: Metadata = { title: 'Privacy' }

// Placeholder until the owner's final text (ADR 0091). There is no AI section:
// nothing is sent to an AI provider (ADR 0111).
export default async function PrivacyPage() {
  await connection()
  const { studioName, ownerName } = await studioNames()

  return (
    <LegalPage studioName={studioName} title="Privacy">
      <section className="flex flex-col gap-2">
        <h2>Who we are</h2>
        <p>
          The {studioName} app is developed and operated by {DEVELOPER}, who looks after the information below.{' '}
          {ownerName} runs the studio and sees what she needs to book and run your visits.
        </p>
      </section>
      <section className="flex flex-col gap-2">
        <h2>What we keep</h2>
        <ul>
          <li>
            Your name, the Apple account you sign in with, and the email Apple shares with us (which may be a private
            relay address).
          </li>
          <li>A notification token for your iPhone, so the app can send you notifications.</li>
          <li>Your visits, payments marked by {ownerName}, and messages with {ownerName}.</li>
          <li>If you ask to join: the names you give and the answers of the people you name.</li>
          {/* The app's privacy manifest declares Physical Address for this (ADR 0118). */}
          <li>
            {ownerName}&apos;s studio address and Venmo handle, kept on her account. The address is shown to a client
            with a confirmed visit only in that visit&apos;s window, as described below.
          </li>
        </ul>
      </section>
      <section className="flex flex-col gap-2">
        <h2>What we never share</h2>
        <p>
          {studioName} is invite-only and private. Clients never see other clients or who invited whom. The
          studio&apos;s address is shown only in the app, to a client with a confirmed visit, from 5pm the day before
          the visit until the end of the visit day. It is never put in a notification.
        </p>
      </section>
      <section className="flex flex-col gap-2">
        <h2>Deleting your account</h2>
        <p>You can delete your account at any time in the app, under Account.</p>
      </section>
    </LegalPage>
  )
}
