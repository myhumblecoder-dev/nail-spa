type Props = {
  /** From `appStoreLink()`; null until the app is listed. */
  href: string | null
}

function AppleLogo() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="size-7 shrink-0 fill-current">
      <path d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701" />
    </svg>
  )
}

// Apple's badge is black on light pages and white on dark ones; ink on bg is
// exactly that pair in both themes, so it stays inside the tokens (ADR 0072).
const badge =
  'inline-flex h-14 min-w-44 items-center gap-2.5 rounded-control bg-ink pr-5 pl-4 text-bg no-underline select-none'

function Label() {
  return (
    <>
      <AppleLogo />
      <span className="flex flex-col items-start leading-none">
        <span className="text-[0.6875rem] tracking-wide">Download on the</span>
        <span className="mt-0.5 text-[1.375rem] font-semibold tracking-tight">App Store</span>
      </span>
    </>
  )
}

/**
 * The "Download on the App Store" call to action. A link once the app is
 * listed; until then the same badge, dimmed and inert, with words saying so
 * (state is never colour or opacity alone, ux §2.1).
 */
export function AppStoreBadge({ href }: Props) {
  if (href) {
    return (
      <a
        href={href}
        aria-label="Download on the App Store"
        // An invite or confirmation link is in this page's URL; it must not
        // ride along to Apple as the Referer.
        referrerPolicy="no-referrer"
        rel="noreferrer"
        className={
          badge +
          ' transition-opacity hover:opacity-85 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent'
        }
      >
        <Label />
      </a>
    )
  }
  return (
    <div className="flex flex-col items-start gap-2">
      <div role="img" aria-label="Download on the App Store (coming soon)" className={badge + ' cursor-not-allowed opacity-40'}>
        <Label />
      </div>
      <p className="text-caption text-secondary">Coming soon to the App Store</p>
    </div>
  )
}
