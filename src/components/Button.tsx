import type { ButtonHTMLAttributes } from 'react'

export type ButtonVariant = 'primary' | 'secondary' | 'text' | 'danger'

// ux §7: every control is at least 44px tall and gets a 2px accent ring,
// offset 2px, when focused from the keyboard.
const base =
  'inline-flex min-h-tap items-center justify-center gap-2 rounded-control px-4 text-emphasis ' +
  'no-underline select-none ' +
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ' +
  'disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50'

const variants: Record<ButtonVariant, string> = {
  // The one main action on a screen: full width, 50px (ux §2.3).
  primary: 'w-full min-h-button bg-accent text-on-accent',
  secondary: 'w-full min-h-button border border-accent bg-card text-accent',
  // Not full width, so it also needs the 44px minimum across (ux §7).
  text: 'min-w-tap text-accent underline-offset-2 hover:underline',
  // Filled so a destructive action never reads as colour alone: the label
  // says what it does ("Cancel visit"), the fill says it's serious.
  danger: 'w-full min-h-button bg-danger text-on-accent',
}

/** The classes for a button, for a link that should look like one. */
export function buttonClasses(variant: ButtonVariant = 'primary', className?: string): string {
  return [base, variants[variant], className].filter(Boolean).join(' ')
}

type Props = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }

export function Button({ variant = 'primary', type = 'button', className, ...rest }: Props) {
  // type="button" by default: a bare <button> inside a form submits it.
  return <button type={type} className={buttonClasses(variant, className)} {...rest} />
}
