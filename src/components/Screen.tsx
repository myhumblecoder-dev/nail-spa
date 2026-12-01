import type { ReactNode } from 'react'

type Props = { title: string; children: ReactNode }

/**
 * One page: its title (the only h1) and its content, in the main landmark,
 * in the mobile-first column: 480px max, centred, 16px gutter (ux §2.3).
 */
export function Screen({ title, children }: Props) {
  return (
    <main className="mx-auto flex w-full max-w-content flex-col gap-4 px-gutter pt-6 pb-8">
      <h1 className="text-title text-ink">{title}</h1>
      {children}
    </main>
  )
}
