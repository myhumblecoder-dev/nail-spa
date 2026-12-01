import { CircleAlert, Info, WifiOff } from 'lucide-react'
import type { ReactNode } from 'react'

export type BannerVariant = 'info' | 'error' | 'offline'

const styles: Record<BannerVariant, string> = {
  info: 'bg-accent-wash text-accent-ink border-accent-wash',
  error: 'bg-card text-danger border-danger',
  offline: 'bg-card text-ink border-border',
}
const icons = { info: Info, error: CircleAlert, offline: WifiOff }

type Props = { variant?: BannerVariant; children?: ReactNode }

export function Banner({ variant = 'info', children }: Props) {
  const Icon = icons[variant]
  return (
    // An error interrupts (alert); info and offline wait their turn (status).
    // Every banner says it in words; the icon and colour only back it up.
    <div
      role={variant === 'error' ? 'alert' : 'status'}
      className={`flex items-start gap-3 rounded-control border px-4 py-3 text-body ${styles[variant]}`}
    >
      <Icon aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
      <div>{children ?? (variant === 'offline' ? "You're offline. We'll try again when you're back." : null)}</div>
    </div>
  )
}
