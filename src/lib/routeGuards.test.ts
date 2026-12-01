import { describe, it, expect } from 'vitest'
import { stripComments, unguardedHandlers } from './routeGuards'

const OWNER = ['requireOwner']
const ANY = ['requireOwner', 'requireMember', 'requireSignedIn']

const guarded = (method = 'GET', guard = 'requireOwner') =>
  `export async function ${method}(request: Request) {\n  const user = await ${guard}(request)\n  if (user instanceof Response) return user\n  return Response.json({})\n}\n`

describe('stripComments', () => {
  it('removes line and block comments but keeps strings, URLs included', () => {
    const src = `const a = 'http://x' // requireOwner(\n/* requireOwner(request) */ const b = "/*not*/"\nconst c = \`// \${a}\``
    const out = stripComments(src)
    expect(out).not.toContain('requireOwner')
    expect(out).toContain(`'http://x'`)
    expect(out).toContain(`"/*not*/"`)
    expect(out).toContain('`// ${a}`')
  })

  it('keeps line breaks, so column-0 structure survives', () => {
    expect(stripComments('a\n/* one\ntwo */\nb').split('\n')).toHaveLength(4)
  })
})

describe('unguardedHandlers', () => {
  it('passes the guard idiom in a function declaration', () => {
    expect(unguardedHandlers(guarded(), OWNER)).toEqual([])
  })

  it('passes the idiom in a const arrow handler, with options', () => {
    const src = `export const PATCH = async (request: Request) => {\n  const me = await requireSignedIn(request, { allowRemoved: true })\n  if (me instanceof Response) return me\n}\n`
    expect(unguardedHandlers(src, ANY)).toEqual([])
  })

  it('flags each unguarded handler, even when a sibling is guarded', () => {
    const src = [
      guarded('GET'),
      `export const POST = async (request: Request) => {\n  return Response.json({})\n}`,
      `export function DELETE() {\n  return new Response(null)\n}`,
    ].join('\n')
    expect(unguardedHandlers(src, OWNER)).toEqual(['POST', 'DELETE'])
  })

  it('does not accept a different guard than the ones allowed', () => {
    expect(unguardedHandlers(guarded('GET', 'requireMember'), OWNER)).toEqual(['GET'])
  })

  // (a) let/var handlers, and any export form it cannot read into.
  it.each([
    ['export let', `export let GET = async (request: Request) => {\n  const u = await requireOwner(request)\n  if (u instanceof Response) return u\n}`, 'GET'],
    ['export var', `export var PUT = handler`, 'PUT'],
    ['export { X }', `const PATCH = h\nexport { PATCH }`, 'PATCH'],
    ['export { X as Y }', `const h = 1\nexport { h as POST }`, 'POST'],
    ['re-export', `export { GET } from './other'`, 'GET'],
    ['export *', `export * from './other'`, '*'],
  ])('flags a handler exported via %s as unguarded', (_label, src, method) => {
    expect(unguardedHandlers(src, OWNER)).toEqual([method])
  })

  // (b) a helper below the handler is not the handler.
  it('does not credit the handler with a guard in a helper declared below it', () => {
    const src = `export async function GET(request: Request) {\n  return load(request)\n}\n\nasync function load(request: Request) {\n  const o = await requireOwner(request)\n  if (o instanceof Response) return o\n  return Response.json({})\n}\n`
    expect(unguardedHandlers(src, OWNER)).toEqual(['GET'])
  })

  it('does not credit a handler with the guard of the handler after it', () => {
    const src = `export async function GET(request: Request) {\n  return Response.json({})\n}\n${guarded('POST')}`
    expect(unguardedHandlers(src, OWNER)).toEqual(['GET'])
  })

  // (c) the idiom: the result is checked and returned.
  it('flags a guard whose result is ignored', () => {
    const src = `export async function GET(request: Request) {\n  await requireOwner(request)\n  return Response.json({})\n}`
    expect(unguardedHandlers(src, OWNER)).toEqual(['GET'])
  })

  it('flags a guard whose result is never checked with instanceof Response', () => {
    const src = `export async function GET(request: Request) {\n  const o = await requireOwner(request)\n  return Response.json({ o })\n}`
    expect(unguardedHandlers(src, OWNER)).toEqual(['GET'])
  })

  it('accepts returning a response built from the refusal', () => {
    const src = `export async function POST(request: Request) {\n  const user = await requireSignedIn(request)\n  if (user instanceof Response) return withDeadCookieCleared(user)\n}`
    expect(unguardedHandlers(src, ANY)).toEqual([])
  })

  it('flags a check that does not return', () => {
    const src = `export async function GET(request: Request) {\n  const o = await requireOwner(request)\n  if (o instanceof Response) console.log(o)\n  return Response.json({})\n}`
    expect(unguardedHandlers(src, OWNER)).toEqual(['GET'])
  })

  it('flags a check on a different variable than the guard result', () => {
    const src = `export async function GET(request: Request) {\n  const o = await requireOwner(request)\n  const x = 1\n  if (x instanceof Response) return x\n}`
    expect(unguardedHandlers(src, OWNER)).toEqual(['GET'])
  })

  it('flags a handler that awaits something else before the guard', () => {
    const src = `export async function GET(request: Request) {\n  const rows = await prisma.user.findMany()\n  const o = await requireOwner(request)\n  if (o instanceof Response) return o\n  return Response.json(rows)\n}`
    expect(unguardedHandlers(src, OWNER)).toEqual(['GET'])
  })

  // (d) comments never count.
  it('does not count a guard that is commented out', () => {
    const src = `export async function GET(request: Request) {\n  // const o = await requireOwner(request)\n  /* if (o instanceof Response) return o */\n  return Response.json({})\n}`
    expect(unguardedHandlers(src, OWNER)).toEqual(['GET'])
  })

  it('does not count a guard mentioned only in an import', () => {
    const src = `import { requireOwner } from '@/lib/authz'\nexport async function GET() {\n  return Response.json({})\n}`
    expect(unguardedHandlers(src, OWNER)).toEqual(['GET'])
  })

  it('reads a handler whose body contains nested braces and a multi-line wrapper call', () => {
    const src = `export const GET = withSomething(async (request: Request) => {\n  const o = await requireOwner(request)\n  if (o instanceof Response) return o\n  if (true) {\n    return Response.json({ a: { b: 1 } })\n  }\n})\n\nfunction other() {}\n`
    expect(unguardedHandlers(src, OWNER)).toEqual([])
  })
})
