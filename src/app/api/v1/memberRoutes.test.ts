/**
 * Every /api/v1 handler outside owner/ opens with one of the three guards
 * (architecture §3: "nothing else decides access"), read by the TypeScript
 * AST in src/lib/routeGuards.ts. The few handlers a signed-out caller must
 * reach are exempted here by file AND method, so adding one is a visible,
 * reviewed change. owner/ has its own, stricter walk.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { routeFiles, unguardedHandlers } from '@/lib/routeGuards'

const V1_DIR = dirname(fileURLToPath(import.meta.url))

// Architecture §4, caller "—": sign-in itself, and the invite preview a
// signed-out friend opens from a shared link.
const EXEMPT: Record<string, string[]> = {
  'auth/apple/route.ts': ['POST'],
  'invites/preview/route.ts': ['POST'],
}

const files = routeFiles(V1_DIR)
  .map((f) => relative(V1_DIR, f).split(sep).join('/'))
  .filter((f) => !f.startsWith('owner/'))

describe('member and signed-in routes', () => {
  it('finds the routes it is meant to check', () => {
    expect(files).toEqual(expect.arrayContaining(['me/route.ts', 'auth/signout/route.ts', 'bookings/[id]/address/route.ts']))
  })

  it('has no phone step any more (ADR 0110)', () => {
    expect(files.filter((f) => f.startsWith('phone/'))).toEqual([])
  })

  it.each(files)('%s: every exported handler opens with requireMember, requireSignedIn or requireOwner', (file) => {
    const source = readFileSync(join(V1_DIR, file), 'utf8')
    const exempt = EXEMPT[file] ?? []
    const unguarded = unguardedHandlers(source, ['requireMember', 'requireSignedIn', 'requireOwner'], { fileName: file })
    expect(unguarded.filter((method) => !exempt.includes(method))).toEqual([])
  })
})
