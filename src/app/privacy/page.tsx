import type { Metadata } from 'next'
import { connection } from 'next/server'
import { LegalPage } from '@/components/LegalPage'
import { DEVELOPER, SUPPORT_EMAIL } from '@/lib/contact'
import { studioNames } from '@/lib/studioNames'
import { NEVER_COLLECTED } from './neverCollected'

export const metadata: Metadata = { title: 'Privacy' }

// Placeholder until the owner's final text (ADR 0091), but every statement
// here has to match what the server stores and who processes it (S13.1,
// #53): Sign in with Apple only and no phone numbers or texts (ADR 0110), no
// AI (ADR 0111), reports emailed to support through Resend (ADR 0114, 0115),
// deletion with the Apple revoke (ADR 0105, 0116). Change it with the code.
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
            From Sign in with Apple: your name, the email Apple shares with us (which may be a private relay address),
            and the Apple user ID that identifies your account. We never see your Apple password.
          </li>
          <li>A notification token for your iPhone, so the app can send you notifications.</li>
          <li>
            Your visits (day, time, service and price), whether each was paid, and any no-shows, as marked by{' '}
            {ownerName}.
          </li>
          <li>Your messages with {ownerName}, and the notices the app adds to that conversation.</li>
          <li>Who invited you, or who confirmed your request to join, and the invites you send, with the name you give each one.</li>
          <li>
            If you ask to join: the name you give, the two members you name, and their answers, with any note they
            add.
          </li>
          <li>If someone names you when they ask to join: your yes or no, and any note you add.</li>
          <li>Notes {ownerName} writes about your visits, which only she sees.</li>
          <li>If you report a message: which message, the reason you chose, and when.</li>
          <li>Your IP address, for about a day, to limit repeated sign-in, invite and join attempts.</li>
          {/* The app's privacy manifest declares Physical Address for this (ADR 0118). */}
          <li>
            {ownerName}&apos;s studio address and Venmo handle, kept on her account. The address is shown to a client
            with a confirmed visit only in that visit&apos;s window, as described below.
          </li>
        </ul>
      </section>
      <section className="flex flex-col gap-2">
        <h2>Who sees it</h2>
        <p>
          {ownerName} sees your name, visits, payments, messages, how you joined and her own notes. If you ask to
          join, the two members you name see your name and are asked whether they know you. {DEVELOPER} can see the
          stored information to run the app and to act on reports.
        </p>
        <p>
          {studioName} is invite-only and private. Clients never see other clients or who invited whom. The
          studio&apos;s address is shown only in the app, to a client with a confirmed visit, from 5pm the day before
          the visit until the end of the visit day. It is never put in a notification.
        </p>
      </section>
      <section className="flex flex-col gap-2">
        <h2>Services we use</h2>
        <ul>
          <li>
            Apple: Sign in with Apple, and the Apple Push Notification service, which delivers notifications to your
            iPhone. A notification about a message can show its first few words.
          </li>
          <li>Vercel: hosts the website and the app&apos;s server.</li>
          <li>Neon: hosts the database where the information above is kept.</li>
          <li>
            Resend: sends the email a report creates to the developer&apos;s support address. The email says which
            message was reported, the reason, when, and the first name of whoever reported it; never the message
            itself.
          </li>
          <li>Google (Gmail), which hosts our support inbox, where reports and support emails arrive.</li>
        </ul>
        <p>These services use it only to do these jobs for us.</p>
      </section>
      <section className="flex flex-col gap-2">
        <h2>What we don&apos;t do</h2>
        <ul>
          {NEVER_COLLECTED.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </section>
      <section className="flex flex-col gap-2">
        <h2>Deleting your account</h2>
        <p>
          You can delete your account at any time in the app: under Account, or with Delete account on any screen you
          see before you&apos;re a member. Deleting cancels your upcoming visits and deletes your name, email, Apple
          sign-in, notification tokens, messages, your request to join, {ownerName}&apos;s notes about you, and any
          note you added when someone named you. Copies may stay in {ownerName}&apos;s own private studio records (her
          daily summaries, and join requests you answered), which only she can see. What stays, with no name
          attached, is the record of past visits and payments, your yes or no on other people&apos;s requests, and
          your place in who invited whom, so other members&apos; records still add up; the name a member gave an
          invite they sent you stays on their invite.
        </p>
        <p>
          We also ask Apple to revoke the app&apos;s Sign in with Apple access. If that doesn&apos;t go through, you
          can stop using your Apple ID with the app in your Apple Account settings.
        </p>
        <p>
          If {ownerName} removes someone, we keep a one-way code of their Apple user ID and email, and the name they
          used, so they can&apos;t join again. Deleting that account doesn&apos;t remove it.
        </p>
      </section>
      {SUPPORT_EMAIL && (
        <section className="flex flex-col gap-2">
          <h2>Questions</h2>
          <p>
            Email <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> with any question about your information.
          </p>
        </section>
      )}
    </LegalPage>
  )
}
