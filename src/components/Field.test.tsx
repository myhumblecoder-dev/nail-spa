import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { Field } from './Field'

describe('Field', () => {
  it('has a visible label tied to its input', () => {
    render(<Field label="Phone number" type="tel" autoComplete="tel" name="phone" />)
    const input = screen.getByRole('textbox', { name: 'Phone number' })
    expect(input).toHaveAttribute('type', 'tel')
    expect(input).toHaveAttribute('autocomplete', 'tel')
    expect(input).toHaveAttribute('name', 'phone')
    expect(screen.getByText('Phone number').tagName).toBe('LABEL')
  })

  it('is valid and has no description when there is no error or hint', () => {
    render(<Field label="Name" />)
    const input = screen.getByRole('textbox', { name: 'Name' })
    expect(input).not.toHaveAttribute('aria-invalid')
    expect(input).not.toHaveAttribute('aria-describedby')
  })

  it('announces an error and links it to the input', () => {
    render(<Field label="Code" error="That code didn't work. Try again." />)
    const input = screen.getByRole('textbox', { name: 'Code' })
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input).toHaveAccessibleDescription("That code didn't work. Try again.")
    expect(screen.getByRole('alert')).toHaveTextContent("That code didn't work. Try again.")
  })

  it('describes the input with its hint, and with the hint and error together', () => {
    render(<Field label="Code" hint="We texted it to you." error="Too short." />)
    expect(screen.getByRole('textbox', { name: 'Code' })).toHaveAccessibleDescription(
      'We texted it to you. Too short.'
    )
  })

  it('gives two fields different ids', () => {
    render(
      <>
        <Field label="First" />
        <Field label="Second" />
      </>
    )
    expect(screen.getByRole('textbox', { name: 'First' }).id).not.toBe(
      screen.getByRole('textbox', { name: 'Second' }).id
    )
  })

  it('is at least 44px tall with the accent focus ring', () => {
    render(<Field label="Name" />)
    const cls = screen.getByRole('textbox').className
    expect(cls).toMatch(/\bmin-h-tap\b/)
    expect(cls).toMatch(/\bfocus-visible:outline-accent\b/)
  })

  it('keeps a caller’s aria-describedby alongside its own hint and error', () => {
    render(
      <>
        <p id="terms-note">See the studio terms.</p>
        <Field label="Code" aria-describedby="terms-note" hint="We texted it to you." error="Too short." />
      </>
    )
    expect(screen.getByRole('textbox', { name: 'Code' })).toHaveAccessibleDescription(
      'See the studio terms. We texted it to you. Too short.'
    )
  })

  it('uses a caller’s aria-describedby on its own when there is no hint or error', () => {
    render(
      <>
        <p id="note">Only Yoyo sees this.</p>
        <Field label="Name" aria-describedby="note" />
      </>
    )
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveAccessibleDescription('Only Yoyo sees this.')
  })

  it('reports invalid from its error, whatever aria-invalid the caller spreads in', () => {
    const stray = { 'aria-invalid': false } as object
    render(<Field label="Code" error="Too short." {...stray} />)
    expect(screen.getByRole('textbox', { name: 'Code' })).toHaveAttribute('aria-invalid', 'true')
  })
})
