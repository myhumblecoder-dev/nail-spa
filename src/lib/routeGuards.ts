import { existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

// A static reader for route handlers, used by the tests that walk api/v1
// (ownerRoutes.test.ts, memberRoutes.test.ts). It is deliberately strict: a
// handler passes only if its own body opens with the guard idiom
//
//   const user = await requireOwner(request)
//   if (user instanceof Response) return user
//
// and anything it cannot read counts as unguarded. A false alarm costs a
// reviewer a minute; a false pass leaks owner-only data.

const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']
const METHOD = `(${METHODS.join('|')})`

/** Every route file under `dir`, or none if it does not exist yet. */
export function routeFiles(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return routeFiles(path)
    return /^route\.(ts|tsx|js|mjs)$/.test(name) ? [path] : []
  })
}

/**
 * The source with comments blanked out and strings kept, line breaks intact.
 * A guard in a comment must never count.
 */
export function stripComments(source: string): string {
  let out = ''
  let i = 0
  while (i < source.length) {
    const c = source[i]
    const next = source[i + 1]
    if (c === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') i++
    } else if (c === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2)
      const stop = end === -1 ? source.length : end + 2
      out += source.slice(i, stop).replace(/[^\n]/g, '')
      i = stop
    } else if (c === '"' || c === "'" || c === '`') {
      const start = i++
      while (i < source.length && source[i] !== c) i += source[i] === '\\' ? 2 : 1
      out += source.slice(start, ++i)
    } else {
      out += c
      i++
    }
  }
  return out
}

// Bracket depth at the start of each line, ignoring brackets inside strings.
function depthAtLineStarts(source: string): number[] {
  const depths = [0]
  let depth = 0
  let quote: string | null = null
  for (let i = 0; i < source.length; i++) {
    const c = source[i]
    if (quote) {
      if (c === '\\') i++
      else if (c === quote) quote = null
      if (c === '\n') depths.push(depth)
      continue
    }
    if (c === '"' || c === "'" || c === '`') quote = c
    else if ('([{'.includes(c)) depth++
    else if (')]}'.includes(c)) depth--
    else if (c === '\n') depths.push(depth)
  }
  return depths
}

// A top-level statement runs until the next line that starts a new one: at
// bracket depth 0, in column 0, and not a closing bracket. So a helper
// declared below a handler is never read as part of it.
function statementAt(lines: string[], depths: number[], first: number): string {
  let last = first
  while (
    last + 1 < lines.length &&
    !(depths[last + 1] === 0 && /^[^\s)\]}]/.test(lines[last + 1]))
  ) {
    last++
  }
  return lines.slice(first, last + 1).join('\n')
}

function opensWithGuard(body: string, guards: string[]): boolean {
  const call = new RegExp(`\\bconst\\s+(\\w+)\\s*(?::[^=]+)?=\\s*await\\s+(?:${guards.join('|')})\\s*\\(`)
  const m = call.exec(body)
  if (!m) return false
  // Nothing may be awaited before the guard: no data is read for a caller
  // who has not been let in.
  const guardAwait = m.index + m[0].indexOf('await')
  if (body.search(/\bawait\b/) !== guardAwait) return false

  // `return user`, or a response built from it (`return withCookie(user)`):
  // either way a refusal ends the handler.
  const name = m[1]
  const check = new RegExp(
    `\\bif\\s*\\(\\s*${name}\\s+instanceof\\s+Response\\s*\\)\\s*return\\s+[^\\n;]*\\b${name}\\b`
  )
  return check.test(body.slice(m.index + m[0].length))
}

/**
 * The HTTP handlers in `source` that do not open with one of `guards` in the
 * idiom above. Handlers exported as `let`/`var`, through `export { }`, or via
 * a re-export cannot be read from here and are reported too (`*` for
 * `export *`).
 */
export function unguardedHandlers(source: string, guards: string[]): string[] {
  const src = stripComments(source)
  const lines = src.split('\n')
  const depths = depthAtLineStarts(src)
  const unguarded: string[] = []

  const declared = new RegExp(`^export\\s+(?:async\\s+)?(?:function\\s*\\*?\\s*|const\\s+)${METHOD}\\b`)
  lines.forEach((line, index) => {
    const m = declared.exec(line)
    if (m && !opensWithGuard(statementAt(lines, depths, index), guards)) unguarded.push(m[1])
  })

  for (const m of src.matchAll(new RegExp(`^\\s*export\\s+(?:let|var)\\s+${METHOD}\\b`, 'gm'))) unguarded.push(m[1])
  for (const m of src.matchAll(/\bexport\s*(?:type\s+)?\{([^}]*)\}/g)) {
    for (const spec of m[1].split(',')) {
      const exported = spec.trim().split(/\s+as\s+/).pop()
      if (exported && METHODS.includes(exported)) unguarded.push(exported)
    }
  }
  if (/\bexport\s*\*/.test(src)) unguarded.push('*')
  return unguarded
}
