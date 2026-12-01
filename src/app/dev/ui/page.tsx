import { notFound } from 'next/navigation'
import { connection } from 'next/server'
import { Banner } from '@/components/Banner'
import { BottomNav } from '@/components/BottomNav'
import { Button, buttonClasses } from '@/components/Button'
import { Card } from '@/components/Card'
import { Field } from '@/components/Field'
import { Screen } from '@/components/Screen'
import { devToolsEnabled } from '@/lib/devTools'

const TOKENS = [
  'bg', 'card', 'border', 'ink', 'secondary', 'faint', 'accent', 'on-accent',
  'accent-wash', 'accent-ink', 'success', 'warning', 'danger',
]

// Every base component and token on one page, to check both themes and the
// 375/1024px layouts by eye. Dev only (ADR 0058).
export default async function DevUi() {
  await connection() // decide per request, from the environment the server runs with
  if (!devToolsEnabled()) notFound()

  return (
    <div className="pb-24 md:pt-16 md:pb-0">
      <BottomNav showInvite />
      <Screen title="Components">
        <Banner variant="info">Booking opens 60 days ahead.</Banner>
        <Banner variant="error">That day's taken. Here are the next open days.</Banner>
        <Banner variant="offline" />

        <Card title="Your next visit">
          <p className="text-emphasis tabular-nums">Thu 4 Dec, 10:30am</p>
          <p className="text-secondary">Gel manicure · $45</p>
          <p className="text-caption text-secondary">Booked 2 Dec</p>
        </Card>

        <Card title="Buttons">
          <div className="flex flex-col gap-3">
            <Button>Book a visit</Button>
            <Button variant="secondary">Change</Button>
            <Button variant="danger">Cancel visit</Button>
            <Button variant="text">Message Yoyo</Button>
            <Button disabled>Disabled</Button>
            <a href="#top" className={buttonClasses('secondary')}>
              A link styled as a button
            </a>
            <a href="#top">A plain link</a>
          </div>
        </Card>

        <Card title="Fields">
          <form className="flex flex-col gap-4">
            <Field label="Your name" autoComplete="name" />
            <Field label="Phone number" type="tel" autoComplete="tel" placeholder="(555) 555-0100" />
            <Field
              label="Code"
              inputMode="numeric"
              autoComplete="one-time-code"
              hint="We texted it to you."
              error="That code didn't work. Try again."
            />
          </form>
        </Card>

        <Card title="Tokens">
          <ul className="grid grid-cols-2 gap-2 text-caption">
            {TOKENS.map((t) => (
              <li key={t} className="flex items-center gap-2">
                <span className="size-6 rounded-control border border-border" style={{ background: `var(--color-${t})` }} />
                {t}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-success">Paid</p>
          <p className="text-warning">Unpaid</p>
          <p className="text-faint">Placeholder text only</p>
          <p className="mt-2 rounded-control bg-accent-wash px-3 py-2 text-accent-ink">Selected chip</p>
        </Card>
      </Screen>
    </div>
  )
}
