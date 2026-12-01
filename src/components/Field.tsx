import { useId, type InputHTMLAttributes } from 'react'

// aria-invalid comes from `error` only, so the two can never disagree.
type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'id' | 'aria-invalid'> & {
  /** Always visible: never rely on a placeholder as the label (ux §7). */
  label: string
  hint?: string
  error?: string
}

export function Field({ label, hint, error, className, 'aria-describedby': extraDescribedBy, ...input }: Props) {
  const id = useId()
  const hintId = `${id}-hint`
  const errorId = `${id}-error`
  const describedBy =
    [extraDescribedBy, hint && hintId, error && errorId].filter(Boolean).join(' ') || undefined

  return (
    <div className={['flex flex-col gap-1', className].filter(Boolean).join(' ')}>
      <label htmlFor={id} className="text-emphasis text-ink">
        {label}
      </label>
      {hint && (
        <p id={hintId} className="text-caption text-secondary">
          {hint}
        </p>
      )}
      <input
        // Spread first: the id and ARIA wiring below must win over anything
        // passed through.
        {...input}
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        // The border is `secondary`, not `border`: an input's edge must reach
        // 3:1 against the card (WCAG 1.4.11); the decorative border token doesn't.
        className={
          'min-h-tap w-full rounded-control border bg-card px-3 text-body text-ink placeholder:text-faint ' +
          'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ' +
          'disabled:cursor-not-allowed disabled:text-faint ' +
          (error ? 'border-danger' : 'border-secondary')
        }
      />
      {error && (
        <p id={errorId} role="alert" className="text-caption text-danger">
          {error}
        </p>
      )}
    </div>
  )
}
