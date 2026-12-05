import { afterEach, describe, expect, it, vi } from 'vitest'
import { appRoute, isAppRoute, link, webPath } from './links'

afterEach(() => vi.unstubAllEnvs())

describe('link', () => {
  it('joins LINK_BASE and a path for the dev scheme without a third slash', () => {
    vi.stubEnv('LINK_BASE', 'nailspa://')
    expect(link('/i/ABC')).toBe('nailspa://i/ABC')
  })

  it('joins an https base with or without a trailing slash', () => {
    vi.stubEnv('LINK_BASE', 'https://nails.example.com')
    expect(link('/i/ABC')).toBe('https://nails.example.com/i/ABC')
    vi.stubEnv('LINK_BASE', 'https://nails.example.com/')
    expect(link('/i/ABC')).toBe('https://nails.example.com/i/ABC')
  })

  it('falls back to APP_URL when LINK_BASE is unset', () => {
    vi.stubEnv('LINK_BASE', '')
    vi.stubEnv('APP_URL', 'https://nails.example.com')
    expect(link('/i/ABC')).toBe('https://nails.example.com/i/ABC')
  })

  it('refuses a path that is not absolute, so a typo cannot build a broken link', () => {
    vi.stubEnv('LINK_BASE', 'nailspa://')
    expect(() => link('i/ABC')).toThrow()
  })

  it('throws when neither LINK_BASE nor APP_URL is set rather than sharing a bare path', () => {
    vi.stubEnv('LINK_BASE', '')
    vi.stubEnv('APP_URL', '')
    expect(() => link('/i/ABC')).toThrow()
  })
})

describe('appRoute', () => {
  it('builds every route in the table (architecture §9)', () => {
    expect(appRoute.ownerRequest('req_1')).toBe('/owner/requests/req_1')
    expect(appRoute.ownerCalendar('2026-12-04')).toBe('/owner/calendar/2026-12-04')
    expect(appRoute.ownerThread('u_1')).toBe('/owner/threads/u_1')
    expect(appRoute.ownerBriefing('2026-12-04')).toBe('/owner/briefing/2026-12-04')
    expect(appRoute.ownerToday).toBe('/owner/today')
    expect(appRoute.booking('bk_1')).toBe('/bookings/bk_1')
    expect(appRoute.messages).toBe('/messages')
    expect(appRoute.confirmation('conf_1')).toBe('/confirmations/conf_1')
  })

  it('encodes ids so a stray character cannot change the route', () => {
    expect(appRoute.booking('a/b')).toBe('/bookings/a%2Fb')
  })

  it('isAppRoute accepts exactly the table', () => {
    expect(isAppRoute('/owner/requests/req_1')).toBe(true)
    expect(isAppRoute('/owner/calendar/2026-12-04')).toBe(true)
    expect(isAppRoute('/owner/today')).toBe(true)
    expect(isAppRoute('/messages')).toBe(true)
    expect(isAppRoute('/confirmations/c1')).toBe(true)
    expect(isAppRoute('/owner/calendar/tomorrow')).toBe(false)
    expect(isAppRoute('/bookings/')).toBe(false)
    expect(isAppRoute('/somewhere')).toBe(false)
    expect(isAppRoute('https://evil.example/messages')).toBe(false)
  })
})

describe('webPath', () => {
  it('is the invite link only: the one website path that opens the app (ADR 0110)', () => {
    expect(Object.keys(webPath)).toEqual(['invite'])
    expect(webPath.invite('ABC')).toBe('/i/ABC')
  })

  it('encodes the code so it stays one path segment', () => {
    expect(webPath.invite('a/b')).toBe('/i/a%2Fb')
  })
})
