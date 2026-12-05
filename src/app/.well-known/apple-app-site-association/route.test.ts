import { afterEach, describe, expect, it, vi } from 'vitest'
import { GET } from './route'

afterEach(() => vi.unstubAllEnvs())

describe('GET /.well-known/apple-app-site-association', () => {
  it('serves the applinks JSON for /i/* with the team ID from APNS_TEAM_ID', async () => {
    vi.stubEnv('APNS_TEAM_ID', 'ABCDE12345')

    const res = await GET()
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toMatch(/^application\/json/)
    await expect(res.json()).resolves.toEqual({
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

  it('is a plain 404 with no body when the team ID is unset', async () => {
    vi.stubEnv('APNS_TEAM_ID', '')

    const res = await GET()
    expect(res.status).toBe(404)
    expect(await res.text()).toBe('')
  })

  it('is a 404 when the team ID is malformed, never a file with a wrong app ID', async () => {
    vi.stubEnv('APNS_TEAM_ID', 'not-a-team')

    const res = await GET()
    expect(res.status).toBe(404)
  })
})
