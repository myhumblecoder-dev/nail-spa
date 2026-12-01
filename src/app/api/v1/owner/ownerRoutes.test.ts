/**
 * Layer one of owner-only data (ADR 0036): every handler in every route.ts
 * under this directory calls requireOwner. A static read of the source, so a
 * new owner route that forgets the guard fails CI before it can leak anything.
 * Passes vacuously until the first owner route exists.
 */
import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const OWNER_DIR = dirname(fileURLToPath(import.meta.url))
const METHODS = 'GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS'

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return routeFiles(path)
    return /^route\.(ts|tsx|js|mjs)$/.test(name) ? [path] : []
  })
}

/**
 * The exported handlers in `source` that never call requireOwner. Each
 * handler's body is taken as the text from its export to the next top-level
 * export. A handler exported any other way (`export { GET }`, a re-export)
 * cannot be checked from here and counts as unguarded.
 */
function unguardedHandlers(source: string): string[] {
  const declared = new RegExp(`^export\\s+(?:async\\s+function\\s+|function\\s+|const\\s+)(${METHODS})\\b`, 'gm')
  const starts = [...source.matchAll(declared)].map((m) => ({ method: m[1], at: m.index! }))
  const exportAt = [...source.matchAll(/^export\s/gm)].map((m) => m.index!)

  const unguarded = starts
    .filter(({ at }) => {
      const end = exportAt.find((e) => e > at) ?? source.length
      return !/\brequireOwner\s*\(/.test(source.slice(at, end))
    })
    .map(({ method }) => method)

  const opaque = new RegExp(`^export\\s*(?:\\{[^}]*\\b(${METHODS})\\b[^}]*\\}|\\*)`, 'gm')
  for (const m of source.matchAll(opaque)) unguarded.push(m[1] ?? '*')
  return unguarded
}

describe('unguardedHandlers (the checker itself)', () => {
  it('passes a handler that calls requireOwner', () => {
    const src = `export async function GET(request: Request) {\n  const owner = await requireOwner(request)\n  if (owner instanceof Response) return owner\n}\n`
    expect(unguardedHandlers(src)).toEqual([])
  })

  it('flags each handler that does not, even when a sibling does', () => {
    const src = [
      `export async function GET(request: Request) {\n  const o = await requireOwner(request)\n}`,
      `export const POST = async (request: Request) => {\n  return Response.json({})\n}`,
      `export function DELETE() {\n  return new Response(null)\n}`,
    ].join('\n')
    expect(unguardedHandlers(src)).toEqual(['POST', 'DELETE'])
  })

  it('does not accept requireMember or a mention in a comment-free import', () => {
    const src = `import { requireOwner } from '@/lib/authz'\nexport async function GET(request: Request) {\n  await requireMember(request)\n}`
    expect(unguardedHandlers(src)).toEqual(['GET'])
  })

  it('counts a handler it cannot see into as unguarded', () => {
    expect(unguardedHandlers(`export { GET } from './other'`)).toEqual(['GET'])
    expect(unguardedHandlers(`const PATCH = h\nexport { PATCH }`)).toEqual(['PATCH'])
    expect(unguardedHandlers(`export * from './other'`)).toEqual(['*'])
  })
})

describe('owner routes', () => {
  const files = routeFiles(OWNER_DIR)

  it.each(files.length ? files.map((f) => [relative(OWNER_DIR, f), f]) : [['(no owner routes yet)', '']])(
    '%s: every exported handler calls requireOwner',
    (_name, file) => {
      if (!file) return
      expect(unguardedHandlers(readFileSync(file, 'utf8'))).toEqual([])
    }
  )
})
