/**
 * Every /api/v1 handler outside owner/ opens with one of the three guards
 * (architecture §3: "nothing else decides access"). The few routes a
 * signed-out caller must reach are listed here by path, so adding one is a
 * visible, reviewed change. owner/ has its own, stricter walk.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { routeFiles, unguardedHandlers } from '@/lib/routeGuards'

const V1_DIR = dirname(fileURLToPath(import.meta.url))

// Architecture §4, caller "—": sign-in itself, and the invite preview a
// signed-out friend opens from a text.
const PUBLIC = new Set(['auth/apple/route.ts', 'auth/google/route.ts', 'invites/preview/route.ts'])

const files = routeFiles(V1_DIR)
  .map((f) => relative(V1_DIR, f).split(sep).join('/'))
  .filter((f) => !f.startsWith('owner/') && !PUBLIC.has(f))

describe('member and signed-in routes', () => {
  it('finds the routes it is meant to check', () => {
    expect(files).toEqual(expect.arrayContaining(['me/route.ts', 'auth/signout/route.ts']))
  })

  it.each(files)('%s: every exported handler opens with requireMember, requireSignedIn or requireOwner', (file) => {
    const source = readFileSync(join(V1_DIR, file), 'utf8')
    expect(unguardedHandlers(source, ['requireMember', 'requireSignedIn', 'requireOwner'])).toEqual([])
  })
})
