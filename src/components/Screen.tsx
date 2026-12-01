import type { ReactNode } from 'react'

type Props = { title: string; children: ReactNode }

/** One page: its title (the only h1) and its content, in the main landmark. */
export function Screen({ title, children }: Props) {
  return (
    <main className="flex flex-col gap-4 pt-6 pb-8">
      <h1 className="text-title text-ink">{title}</h1>
      {children}
    </main>
  )
}
