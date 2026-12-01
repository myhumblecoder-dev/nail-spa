import { useId, type InputHTMLAttributes } from 'react'

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'id'> & {
  /** Always visible: never rely on a placeholder as the label (ux §7). */
  label: string
  hint?: string
  error?: string
}

export function Field({ label, hint, error, className, ...input }: Props) {
  const id = useId()
  const hintId = `${id}-hint`
  const errorId = `${id}-error`
  const describedBy = [hint && hintId, error && errorId].filter(Boolean).join(' ') || undefined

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
        {...input}
      />
      {error && (
        <p id={errorId} role="alert" className="text-caption text-danger">
          {error}
        </p>
      )}
    </div>
  )
}
