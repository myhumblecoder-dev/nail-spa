import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { Screen } from './Screen'
import { Card } from './Card'

describe('Screen and Card', () => {
  it('Screen gives the page one h1 and a main landmark', () => {
    render(
      <Screen title="Your visit">
        <p>Body</p>
      </Screen>
    )
    expect(screen.getByRole('heading', { level: 1, name: 'Your visit' })).toBeInTheDocument()
    expect(screen.getByRole('main')).toHaveTextContent('Body')
  })

  it('Card with a title is a labelled region with an h2', () => {
    render(<Card title="Your next visit">Thu 4 Dec</Card>)
    expect(screen.getByRole('region', { name: 'Your next visit' })).toHaveTextContent('Thu 4 Dec')
    expect(screen.getByRole('heading', { level: 2, name: 'Your next visit' })).toBeInTheDocument()
  })

  it('Card without a title is just a box, not a landmark', () => {
    render(<Card>Plain</Card>)
    expect(screen.queryByRole('region')).toBeNull()
    expect(screen.getByText('Plain')).toBeInTheDocument()
  })
})
