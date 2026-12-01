import Link from 'next/link'
import type { ReactNode } from 'react'
import { AppStoreBadge } from '@/components/AppStoreBadge'
import { StudioMark } from '@/components/StudioMark'

// The website is a landing page for the iOS app (ADR 0091). Every public page
// shares this frame: the studio's name and mark, a footer with the pages
// Apple requires, and soft accent shapes behind it (tokens only, ADR 0072).

/** The studio name and mark, linking home. */
export function SiteHeader({ studioName }: { studioName: string }) {
  return (
    <header className="flex items-center py-5 md:py-8">
      <Link href="/" className="flex min-h-tap items-center gap-2.5 rounded-control text-ink no-underline">
        <StudioMark className="size-9" />
        <span className="text-heading tracking-tight">{studioName}</span>
      </Link>
    </header>
  )
}

export function SiteFooter({ studioName }: { studioName: string }) {
  return (
    <footer className="mt-auto flex flex-col gap-3 border-t border-border py-8 text-caption text-secondary md:flex-row md:items-center md:justify-between">
      <p>{studioName} · A one-chair nail studio, by invitation.</p>
      <nav aria-label="Legal">
        <ul className="flex gap-1">
          {[
            ['/terms', 'Terms'],
            ['/privacy', 'Privacy'],
            ['/support', 'Support'],
          ].map(([href, label]) => (
            <li key={href}>
              <Link href={href} className="inline-flex min-h-tap items-center px-2 text-secondary first:pl-0">
                {label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </footer>
  )
}

/** Soft rose shapes behind the page: depth without images. */
function Backdrop() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
      <div className="absolute -top-32 -right-24 size-[28rem] rounded-full bg-accent-wash blur-3xl md:-top-40 md:right-[8%] md:size-[36rem]" />
      <div className="absolute top-[55%] -left-40 size-80 rounded-full bg-accent-wash opacity-70 blur-3xl md:size-[30rem]" />
    </div>
  )
}

/** The page frame: header, content, footer, max 64rem wide on desktop. */
export function SiteFrame({ studioName, children }: { studioName: string; children: ReactNode }) {
  return (
    <div className="relative isolate min-h-dvh">
      <Backdrop />
      <div className="mx-auto flex min-h-dvh w-full max-w-5xl flex-col px-gutter md:px-10">
        <SiteHeader studioName={studioName} />
        {children}
        <SiteFooter studioName={studioName} />
      </div>
    </div>
  )
}

type Step = { title: string; body: string }

export function HowItWorks({ steps }: { steps: Step[] }) {
  return (
    <section
      aria-labelledby="how-it-works"
      className="rounded-card border border-border bg-card p-6 md:p-8"
    >
      <h2 id="how-it-works" className="text-caption font-semibold tracking-[0.12em] text-accent-ink uppercase">
        How it works
      </h2>
      <ol className="mt-5 flex flex-col gap-6">
        {steps.map((step, i) => (
          <li key={step.title} className="flex gap-4">
            <span
              aria-hidden="true"
              className="flex size-9 shrink-0 items-center justify-center rounded-full bg-accent-wash text-emphasis text-accent-ink tabular-nums"
            >
              {i + 1}
            </span>
            <div>
              <h3 className="text-emphasis text-ink">{step.title}</h3>
              <p className="mt-1 text-secondary">{step.body}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  )
}

type LandingProps = {
  studioName: string
  /** Small line above the title. */
  eyebrow?: string
  title: string
  lead: string
  appStoreUrl: string | null
  /** A line under the badge ("After installing, tap your link again."). */
  after?: ReactNode
  steps: Step[]
}

/** The landing layout: one message, the download badge, and how it works. */
export function Landing({ studioName, eyebrow, title, lead, appStoreUrl, after, steps }: LandingProps) {
  return (
    <SiteFrame studioName={studioName}>
      <main className="grid flex-1 content-center gap-10 pt-6 pb-14 md:grid-cols-[1.15fr_1fr] md:items-center md:gap-16 md:py-16">
        <div className="flex flex-col items-start">
          {eyebrow && (
            <p className="mb-4 text-caption font-semibold tracking-[0.12em] text-accent-ink uppercase">{eyebrow}</p>
          )}
          <h1 className="text-[2.25rem] leading-[1.1] font-bold tracking-tight text-balance text-ink md:text-[3.25rem]">
            {title}
          </h1>
          <p className="mt-5 max-w-[34ch] text-[1.1875rem] leading-relaxed text-pretty text-secondary">{lead}</p>
          <div className="mt-8">
            <AppStoreBadge href={appStoreUrl} />
          </div>
          {after && <div className="mt-5 max-w-[38ch] text-secondary">{after}</div>}
        </div>
        <HowItWorks steps={steps} />
      </main>
    </SiteFrame>
  )
}

/** The three steps, worded for this studio. */
export function stepsFor(studioName: string): Step[] {
  return [
    {
      title: 'A friend invites you',
      body: 'Every client is a friend of a friend. When someone invites you, a personal link arrives by text.',
    },
    {
      title: 'Get the app',
      body: `Download ${studioName} for iPhone, sign in with Apple or Google, and confirm your number.`,
    },
    {
      title: 'Book your visit',
      body: 'Pick a day that suits you. One chair, one client a day, so nothing is ever rushed.',
    },
  ]
}
