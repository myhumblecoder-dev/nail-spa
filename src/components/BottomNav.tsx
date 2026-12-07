'use client'

import { Calendar, CircleUser, MessageCircle, UserPlus, type LucideIcon } from 'lucide-react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'

type Tab = { href: string; label: string; icon: LucideIcon; also?: string[] }

// The iOS client tabs (ux §3.3), same order and words. Booking is a flow
// from the home, so /book belongs to Visit (ADR 0064).
const TABS: Tab[] = [
  { href: '/', label: 'Visit', icon: Calendar, also: ['/book'] },
  { href: '/messages', label: 'Messages', icon: MessageCircle },
  { href: '/invite', label: 'Invite', icon: UserPlus },
  { href: '/account', label: 'Account', icon: CircleUser },
]

const under = (path: string, root: string) => path === root || path.startsWith(`${root}/`)

function isCurrent(path: string, tab: Tab): boolean {
  // '/' would prefix everything, so Visit matches only itself and its flows.
  if (tab.href === '/') return path === '/' || (tab.also ?? []).some((r) => under(path, r))
  return under(path, tab.href)
}

type Props = {
  /** Level-1 clients only. For level 2 the tab is absent, not disabled (ADR 0066). */
  showInvite: boolean
}

/**
 * The client's main navigation: a bottom tab bar on phones, a top bar from
 * 768px (ux §3.2). One landmark that moves, not two copies, so screen readers
 * meet it once. Pages under it need bottom padding on phones (pb-20 md:pb-0)
 * and top padding from 768px (md:pt-16) to stay clear of it.
 */
export function BottomNav({ showInvite }: Props) {
  const path = usePathname()
  const tabs = showInvite ? TABS : TABS.filter((t) => t.href !== '/invite')

  return (
    <nav
      aria-label="Main"
      className={
        'fixed inset-x-0 bottom-0 z-10 border-t border-border bg-card pb-[env(safe-area-inset-bottom)] ' +
        'md:top-0 md:bottom-auto md:border-t-0 md:border-b md:pb-0'
      }
    >
      <ul className="mx-auto flex max-w-content md:justify-end md:gap-2 md:px-gutter">
        {tabs.map((tab) => {
          const current = isCurrent(path, tab)
          const Icon = tab.icon
          return (
            <li key={tab.href} className="flex-1 md:flex-none">
              <Link
                href={tab.href}
                aria-current={current ? 'page' : undefined}
                className={
                  'flex min-h-tap flex-col items-center justify-center gap-0.5 px-3 py-1.5 text-caption no-underline ' +
                  'md:flex-row md:gap-2 md:text-body ' +
                  // Deliberate deviation from ux §7's 2px *outer* offset: the bar is
                  // edge-to-edge, so an outer ring would be clipped by the screen
                  // edge; the ring sits 2px inside the tab instead.
                  'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ' +
                  (current ? 'font-semibold text-accent' : 'text-secondary')
                }
              >
                <Icon aria-hidden="true" className="size-6 md:size-5" />
                {tab.label}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
