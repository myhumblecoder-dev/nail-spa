import { describe, expect, it } from 'vitest'
import { APP_BUNDLE_ID, aasaFor } from './aasa'

describe('aasaFor', () => {
  it('lists the app for invite links /i/* only (ADR 0110)', () => {
    expect(aasaFor('ABCDE12345')).toEqual({
      applinks: {
        details: [
          {
            appIDs: ['ABCDE12345.dev.myhumblecoder.nailspa'],
            components: [{ '/': '/i/*', comment: 'Invite links' }],
          },
        ],
      },
    })
  })

  it("uses the app target's bundle ID", () => {
    expect(APP_BUNDLE_ID).toBe('dev.myhumblecoder.nailspa')
  })

  it('trims surrounding whitespace from the team ID', () => {
    expect(aasaFor('  ABCDE12345\n')?.applinks.details[0].appIDs).toEqual(['ABCDE12345.dev.myhumblecoder.nailspa'])
  })

  it('is null without a team ID, so no file is served rather than a wrong one', () => {
    expect(aasaFor(undefined)).toBeNull()
    expect(aasaFor('')).toBeNull()
    expect(aasaFor('   ')).toBeNull()
  })

  it('is null for anything that is not a 10-character Apple team ID', () => {
    expect(aasaFor('abcde12345')).toBeNull()
    expect(aasaFor('ABCDE1234')).toBeNull()
    expect(aasaFor('ABCDE123456')).toBeNull()
    expect(aasaFor('ABCDE.2345')).toBeNull()
    expect(aasaFor('<TEAMID>')).toBeNull()
  })

  it('never lists a confirmation path: /m/* is gone', () => {
    expect(JSON.stringify(aasaFor('ABCDE12345'))).not.toContain('/m/')
  })
})
