import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { Button, buttonClasses } from './Button'

describe('Button', () => {
  it('is a native button that does not submit forms unless asked', () => {
    render(<Button>Book</Button>)
    const button = screen.getByRole('button', { name: 'Book' })
    expect(button.tagName).toBe('BUTTON')
    expect(button).toHaveAttribute('type', 'button')
  })

  it('can be a submit button', () => {
    render(<Button type="submit">Send</Button>)
    expect(screen.getByRole('button', { name: 'Send' })).toHaveAttribute('type', 'submit')
  })

  it('is at least 44px tall with a 2px accent focus ring offset by 2px (ux §7)', () => {
    render(<Button>Book</Button>)
    const cls = screen.getByRole('button').className
    expect(cls).toMatch(/\bmin-h-tap\b/)
    expect(cls).toMatch(/\bfocus-visible:outline-2\b/)
    expect(cls).toMatch(/\bfocus-visible:outline-offset-2\b/)
    expect(cls).toMatch(/\bfocus-visible:outline-accent\b/)
  })

  it('primary is the full-width 50px accent button', () => {
    render(<Button>Book</Button>)
    const cls = screen.getByRole('button').className
    expect(cls).toMatch(/\bbg-accent\b/)
    expect(cls).toMatch(/\btext-on-accent\b/)
    expect(cls).toMatch(/\bmin-h-button\b/)
    expect(cls).toMatch(/\bw-full\b/)
  })

  it.each([
    ['secondary', /\bborder-accent\b/],
    ['text', /\btext-accent\b/],
    ['danger', /\bbg-danger\b/],
  ] as const)('%s variant has its own look', (variant, pattern) => {
    render(<Button variant={variant}>Go</Button>)
    const cls = screen.getByRole('button').className
    expect(cls).toMatch(pattern)
    expect(cls).not.toMatch(/\bbg-accent\b/)
  })

  it('text variant is at least 44px wide too, so a short label is still easy to tap', () => {
    render(<Button variant="text">OK</Button>)
    expect(screen.getByRole('button').className).toMatch(/\bmin-w-tap\b/)
  })

  it('passes disabled through so it is announced and not clickable', () => {
    render(<Button disabled>Book</Button>)
    expect(screen.getByRole('button', { name: 'Book' })).toBeDisabled()
  })

  it('merges a caller className instead of replacing the variant', () => {
    render(<Button className="mt-4">Book</Button>)
    const cls = screen.getByRole('button').className
    expect(cls).toMatch(/\bmt-4\b/)
    expect(cls).toMatch(/\bbg-accent\b/)
  })

  it('shares its classes with links styled as buttons', () => {
    expect(buttonClasses('primary')).toMatch(/\bbg-accent\b/)
    expect(buttonClasses('primary')).toMatch(/\bmin-h-tap\b/)
  })
})
