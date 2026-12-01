type Props = { className?: string }

/**
 * The studio mark: a simple rounded polish bottle (ux §2.3). Decorative,
 * always beside the studio name, so hidden from assistive tech. Colours are
 * tokens, so it follows light and dark mode.
 */
export function StudioMark({ className = 'size-8' }: Props) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" focusable="false" className={className}>
      <rect x="12.5" y="2.5" width="7" height="9" rx="2" className="fill-accent-ink" />
      <rect x="10.5" y="10.5" width="11" height="3.5" rx="1.25" className="fill-accent-ink" />
      <rect x="6.5" y="13" width="19" height="16.5" rx="6.5" className="fill-accent" />
      <rect x="10" y="16.5" width="2.5" height="8" rx="1.25" className="fill-on-accent" opacity="0.45" />
    </svg>
  )
}
