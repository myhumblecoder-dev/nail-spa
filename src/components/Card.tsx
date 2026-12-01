import { useId, type ReactNode } from 'react'

type Props = { title?: string; children: ReactNode; className?: string }

/** A white (dark: raised) box for one piece of content, ux §2.3. */
export function Card({ title, children, className }: Props) {
  const headingId = useId()
  const cls = ['rounded-card border border-border bg-card p-4', className].filter(Boolean).join(' ')

  // Titled cards are regions so screen-reader users can jump between them;
  // an untitled box isn't worth a landmark.
  if (!title) return <div className={cls}>{children}</div>
  return (
    <section aria-labelledby={headingId} className={cls}>
      <h2 id={headingId} className="mb-2 text-heading text-ink">
        {title}
      </h2>
      {children}
    </section>
  )
}
