/**
 * Layer one of owner-only data (ADR 0036): every handler in every route.ts
 * under this directory opens with the requireOwner idiom. A static read of the
 * TypeScript AST (src/lib/routeGuards.ts), so a new owner route that forgets the guard
 * fails CI before it can leak anything. Passes vacuously until the first owner
 * route exists.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { routeFiles, unguardedHandlers } from '@/lib/routeGuards'

const OWNER_DIR = dirname(fileURLToPath(import.meta.url))

describe('owner routes', () => {
  const files = routeFiles(OWNER_DIR)

  it.each(files.length ? files.map((f) => [relative(OWNER_DIR, f), f]) : [['(no owner routes yet)', '']])(
    '%s: every exported handler opens with requireOwner',
    (_name, file) => {
      if (!file) return
      expect(unguardedHandlers(readFileSync(file, 'utf8'), ['requireOwner'], { fileName: file })).toEqual([])
    }
  )
})
