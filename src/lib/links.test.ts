import { afterEach, describe, expect, it, vi } from 'vitest'
import { appRoute, isAppRoute, link, webPath } from './links'

afterEach(() => vi.unstubAllEnvs())

describe('link', () => {
  it('joins LINK_BASE and a path for the dev scheme without a third slash', () => {
    vi.stubEnv('LINK_BASE', 'nailspa://')
    expect(link('/m/conf_1')).toBe('nailspa://m/conf_1')
  })

  it('joins an https base with or without a trailing slash', () => {
    vi.stubEnv('LINK_BASE', 'https://nails.example.com')
    expect(link('/bookings/bk_1')).toBe('https://nails.example.com/bookings/bk_1')
    vi.stubEnv('LINK_BASE', 'https://nails.example.com/')
    expect(link('/bookings/bk_1')).toBe('https://nails.example.com/bookings/bk_1')
  })

  it('falls back to APP_URL when LINK_BASE is unset', () => {
    vi.stubEnv('LINK_BASE', '')
    vi.stubEnv('APP_URL', 'https://nails.example.com')
    expect(link('/book')).toBe('https://nails.example.com/book')
  })

  it('refuses a path that is not absolute, so a typo cannot build a broken link', () => {
    vi.stubEnv('LINK_BASE', 'nailspa://')
    expect(() => link('book')).toThrow()
  })

  it('throws when neither LINK_BASE nor APP_URL is set rather than texting a bare path', () => {
    vi.stubEnv('LINK_BASE', '')
    vi.stubEnv('APP_URL', '')
    expect(() => link('/book')).toThrow()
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
  it('has the website paths texts link to', () => {
    expect(webPath.invite('ABC')).toBe('/i/ABC')
    expect(webPath.memberConfirmation('conf_1')).toBe('/m/conf_1')
    expect(webPath.book).toBe('/book')
    expect(webPath.booking('bk_1')).toBe('/bookings/bk_1')
    expect(webPath.messages).toBe('/messages')
  })
})
