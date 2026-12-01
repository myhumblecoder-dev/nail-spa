import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { Banner } from './Banner'

describe('Banner', () => {
  it('an error interrupts screen readers (role=alert)', () => {
    render(<Banner variant="error">That day's taken.</Banner>)
    expect(screen.getByRole('alert')).toHaveTextContent("That day's taken.")
  })

  it.each(['info', 'offline'] as const)('%s is a polite status', (variant) => {
    render(<Banner variant={variant}>Hello</Banner>)
    expect(screen.getByRole('status')).toHaveTextContent('Hello')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('offline has default copy, and its icon is decoration only', () => {
    const { container } = render(<Banner variant="offline" />)
    expect(screen.getByRole('status')).toHaveTextContent(/offline/i)
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  })
})
