import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { BottomNav } from './BottomNav'

const pathname = vi.hoisted(() => ({ current: '/' }))
vi.mock('next/navigation', () => ({ usePathname: () => pathname.current }))

describe('BottomNav', () => {
  beforeEach(() => {
    pathname.current = '/'
  })

  it('is one labelled navigation landmark with the client tabs, in app order', () => {
    render(<BottomNav showInvite />)
    const nav = screen.getByRole('navigation', { name: 'Main' })
    const links = within(nav).getAllByRole('link')
    expect(links.map((l) => l.textContent)).toEqual(['Visit', 'Messages', 'Invite', 'Account'])
    expect(links.map((l) => l.getAttribute('href'))).toEqual(['/', '/messages', '/invite', '/account'])
  })

  it('leaves Invite out entirely for level-2 clients (ADR 0066)', () => {
    render(<BottomNav showInvite={false} />)
    expect(screen.queryByRole('link', { name: 'Invite' })).toBeNull()
    expect(screen.getAllByRole('link')).toHaveLength(3)
  })

  it('marks the current tab with aria-current="page"', () => {
    pathname.current = '/messages'
    render(<BottomNav showInvite />)
    expect(screen.getByRole('link', { name: 'Messages' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Visit' })).not.toHaveAttribute('aria-current')
  })

  it('keeps a tab current on its nested pages, but Visit only on its own pages', () => {
    pathname.current = '/account/delete'
    render(<BottomNav showInvite />)
    expect(screen.getByRole('link', { name: 'Account' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Visit' })).not.toHaveAttribute('aria-current')
  })

  it('treats /book as part of Visit, since booking is a flow from the home (ADR 0064)', () => {
    pathname.current = '/book'
    render(<BottomNav showInvite />)
    expect(screen.getByRole('link', { name: 'Visit' })).toHaveAttribute('aria-current', 'page')
  })

  it('hides icons from assistive tech so each tab reads as its word', () => {
    const { container } = render(<BottomNav showInvite />)
    const icons = container.querySelectorAll('svg')
    expect(icons).toHaveLength(4)
    for (const svg of icons) expect(svg).toHaveAttribute('aria-hidden', 'true')
  })

  it('sits at the bottom on phones and moves to the top at 768px', () => {
    render(<BottomNav showInvite />)
    const cls = screen.getByRole('navigation').className
    expect(cls).toMatch(/\bbottom-0\b/)
    expect(cls).toMatch(/\bmd:top-0\b/)
    expect(cls).toMatch(/\bmd:bottom-auto\b/)
  })

  it('gives every tab a 44px tap target', () => {
    render(<BottomNav showInvite />)
    for (const link of screen.getAllByRole('link')) expect(link.className).toMatch(/\bmin-h-tap\b/)
  })
})
