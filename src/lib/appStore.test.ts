import { describe, expect, it } from 'vitest'
import { appStoreLink } from './appStore'

describe('appStoreLink: the download badge is live only for a real App Store URL', () => {
  it('an apps.apple.com https link is used as given', () => {
    const url = 'https://apps.apple.com/us/app/nail-spa/id1234567890'
    expect(appStoreLink(url)).toBe(url)
  })

  it('trims stray whitespace from the environment value', () => {
    expect(appStoreLink('  https://apps.apple.com/app/id1234567890\n')).toBe('https://apps.apple.com/app/id1234567890')
  })

  it.each([
    ['unset', undefined],
    ['empty', ''],
    ['blank', '   '],
    ['not a URL', 'coming soon'],
    ['http, not https', 'http://apps.apple.com/app/id1'],
    ['another host', 'https://evil.example/app/id1'],
    ['a look-alike host', 'https://apps.apple.com.evil.example/app/id1'],
    ['a javascript: URL', 'javascript:alert(1)'],
    ['credentials in the URL', 'https://user:pass@apps.apple.com/app/id1'],
  ])('%s → null, so the badge shows "Coming soon"', (_, raw) => {
    expect(appStoreLink(raw)).toBeNull()
  })
})
