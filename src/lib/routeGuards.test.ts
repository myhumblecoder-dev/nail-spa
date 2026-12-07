import { describe, it, expect } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { routeFiles, unguardedHandlers } from './routeGuards'

const OWNER = ['requireOwner']
const ANY = ['requireOwner', 'requireMember', 'requireSignedIn']
const IMPORT = `import { requireOwner, requireMember, requireSignedIn } from '@/lib/authz'\n`

const owner = (body: string) => unguardedHandlers(IMPORT + body, OWNER)
const any = (body: string) => unguardedHandlers(IMPORT + body, ANY)

const strict = (method = 'GET', guard = 'requireOwner') =>
  `export async function ${method}(request: Request) {\n  const user = await ${guard}(request)\n  if (user instanceof Response) return user\n  return Response.json({})\n}\n`

describe('unguardedHandlers: passes the idiom', () => {
  it('in a function declaration', () => {
    expect(owner(strict())).toEqual([])
  })

  it('in a const async arrow, with an options argument', () => {
    expect(
      any(`export const PATCH = async (request: Request) => {\n  const me = await requireSignedIn(request, { allowRemoved: true })\n  if (me instanceof Response) return me\n}\n`)
    ).toEqual([])
  })

  it('in a function expression, with a second route-context parameter (S9.1 shape)', () => {
    expect(
      any(`export const GET = async function (request: Request, ctx: RouteContext<'/x/[d]'>) {\n  const user = await requireMember(request)\n  if (user instanceof Response) return user\n  const { d } = await ctx.params\n}\n`)
    ).toEqual([])
  })

  it('with the return inside a one-statement block', () => {
    expect(owner(`export async function GET(request: Request) {\n  const o = await requireOwner(request)\n  if (o instanceof Response) { return o }\n}\n`)).toEqual([])
  })

  it('returning an allowlisted wrapper of the refusal, when the caller allows that wrapper', () => {
    const src = `${IMPORT}export async function POST(request: Request) {\n  const u = await requireSignedIn(request)\n  if (u instanceof Response) return wrap(u)\n}\n`
    expect(unguardedHandlers(src, ANY, { returnWrappers: ['wrap'] })).toEqual([])
  })

  it('for every method in a file, each on its own', () => {
    expect(owner(strict('GET') + strict('POST') + strict('DELETE'))).toEqual([])
  })

  it('in a .tsx route', () => {
    expect(unguardedHandlers(IMPORT + strict(), OWNER, { fileName: 'route.tsx' })).toEqual([])
  })
})

describe('unguardedHandlers: reports (fail closed)', () => {
  it.each([
    ['no guard at all', `export async function GET() {\n  return Response.json({})\n}`, ['GET']],
    ['a different guard than allowed', strict('GET', 'requireMember'), ['GET']],
    [
      'an early return before the guard',
      `export async function GET(request: Request) {\n  if (!request.url) return new Response(null)\n  const o = await requireOwner(request)\n  if (o instanceof Response) return o\n}`,
      ['GET'],
    ],
    [
      'sync, un-awaited work before the guard',
      `export async function GET(request: Request) {\n  const rows = prisma.user.findMany()\n  const o = await requireOwner(request)\n  if (o instanceof Response) return o\n  return Response.json(await rows)\n}`,
      ['GET'],
    ],
    [
      'other awaited work before the guard',
      `export async function GET(request: Request) {\n  const body = await request.json()\n  const o = await requireOwner(request)\n  if (o instanceof Response) return o\n}`,
      ['GET'],
    ],
    [
      'a conditional guard',
      `export async function GET(request: Request) {\n  if (request.method === 'GET') {\n    const o = await requireOwner(request)\n    if (o instanceof Response) return o\n  }\n  return Response.json({})\n}`,
      ['GET'],
    ],
    [
      'a guard inside try',
      `export async function GET(request: Request) {\n  try {\n    const o = await requireOwner(request)\n    if (o instanceof Response) return o\n  } catch {}\n  return Response.json({})\n}`,
      ['GET'],
    ],
    [
      'a guard in a nested arrow',
      `export const GET = async (request: Request) => {\n  const inner = async () => {\n    const o = await requireOwner(request)\n    if (o instanceof Response) return o\n  }\n  return inner()\n}`,
      ['GET'],
    ],
    [
      'the instanceof check in a later closure',
      `export async function GET(request: Request) {\n  const o = await requireOwner(request)\n  const check = () => { if (o instanceof Response) return o }\n  check()\n  return Response.json({})\n}`,
      ['GET'],
    ],
    [
      'a guard result that is ignored',
      `export async function GET(request: Request) {\n  await requireOwner(request)\n  return Response.json({})\n}`,
      ['GET'],
    ],
    [
      'a check on another variable',
      `export async function GET(request: Request) {\n  const o = await requireOwner(request)\n  const x = 1\n  if (x instanceof Response) return x\n}`,
      ['GET'],
    ],
    [
      'a check that does not return',
      `export async function GET(request: Request) {\n  const o = await requireOwner(request)\n  if (o instanceof Response) console.log(o)\n  return Response.json({})\n}`,
      ['GET'],
    ],
    [
      'a check with an else',
      `export async function GET(request: Request) {\n  const o = await requireOwner(request)\n  if (o instanceof Response) return o\n  else return Response.json({})\n}`,
      ['GET'],
    ],
    [
      'a let binding for the guard result (it could be reassigned)',
      `export async function GET(request: Request) {\n  let o = await requireOwner(request)\n  if (o instanceof Response) return o\n}`,
      ['GET'],
    ],
    [
      'a guard called with something other than the handler parameter',
      `export async function GET(request: Request) {\n  const o = await requireOwner(new Request('http://x'))\n  if (o instanceof Response) return o\n}`,
      ['GET'],
    ],
    [
      'the guard in a helper declared below, indented',
      `export async function GET(request: Request) {\n  return helper(request)\n}\n  async function helper(request: Request) {\n    const o = await requireOwner(request)\n    if (o instanceof Response) return o\n    return Response.json({})\n  }\n`,
      ['GET'],
    ],
    [
      'an expression-bodied arrow',
      `export const GET = (request: Request) => helper(request)`,
      ['GET'],
    ],
    [
      'a handler built by a wrapper call',
      `export const GET = wrap(async (request: Request) => {\n  const o = await requireOwner(request)\n  if (o instanceof Response) return o\n})`,
      ['GET'],
    ],
    [
      'loose return f(x) with extra args',
      `export async function POST(request: Request) {\n  const u = await requireOwner(request)\n  if (u instanceof Response) return wrap(u, request)\n}`,
      ['POST'],
    ],
    [
      'return f(x) where f is not allowlisted',
      `export async function POST(request: Request) {\n  const u = await requireOwner(request)\n  if (u instanceof Response) return other(u)\n}`,
      ['POST'],
    ],
    [
      'a regex literal containing a quote before an unguarded handler',
      `const QUOTE = /'/\nexport async function GET() {\n  return Response.json({ ok: QUOTE.test("'") })\n}`,
      ['GET'],
    ],
    [
      'a guard that is only commented in',
      `export async function GET(request: Request) {\n  // const o = await requireOwner(request)\n  /* if (o instanceof Response) return o */\n  return Response.json({})\n}`,
      ['GET'],
    ],
  ])('%s', (_label, body, expected) => {
    expect(owner(body)).toEqual(expected)
  })

  it.each([
    ['export let', `export let GET = async (request: Request) => {\n  const u = await requireOwner(request)\n  if (u instanceof Response) return u\n}`, ['GET']],
    ['export var', `export var PUT = handler`, ['PUT']],
    ['destructuring', `export const { GET, POST } = handlers`, ['GET', 'POST']],
    ['array destructuring', `export const [DELETE] = handlers`, ['DELETE']],
    [
      'a comma list (each declarator on its own)',
      `export const GET = async (request: Request) => {\n  const u = await requireOwner(request)\n  if (u instanceof Response) return u\n}, POST = async () => Response.json({})`,
      ['POST'],
    ],
    ['export { X }', `const PATCH = async () => Response.json({})\nexport { PATCH }`, ['PATCH']],
    ['export { a as GET }', `async function h() {}\nexport { h as GET }`, ['GET']],
    ['a re-export', `export { GET } from './other'`, ['GET']],
    ['export *', `export * from './other'`, ['*']],
    ['a leading-space export', `  export async function GET() {\n    return Response.json({})\n  }`, ['GET']],
    ['an export split over lines', `export\nasync function\nGET() {\n  return Response.json({})\n}`, ['GET']],
  ])('a handler exported via %s', (_label, body, expected) => {
    expect(owner(body)).toEqual(expected)
  })

  it('ignores exports that are not HTTP methods', () => {
    expect(owner(`export const dynamic = 'force-dynamic'\nexport function helper() {}\n${strict()}`)).toEqual([])
  })

  describe('the guard must be the real one from @/lib/authz', () => {
    const body = strict()

    it.each([
      ['not imported', body],
      ['imported from elsewhere', `import { requireOwner } from './fake'\n${body}`],
      ['aliased onto the name', `import { requireMember as requireOwner } from '@/lib/authz'\n${body}`],
      ['imported under an alias and called by it', `import { requireOwner as ro } from '@/lib/authz'\n${body.replace('requireOwner(', 'ro(')}`],
      ['a default import', `import requireOwner from '@/lib/authz'\n${body}`],
      ['shadowed by a top-level const', `${IMPORT}const requireOwner = async (r: Request) => r\n${body}`],
      ['shadowed by a function', `${IMPORT}function requireOwner(r: Request) { return r }\n${body}`],
      ['shadowed by a parameter', `${IMPORT}export async function GET(request: Request, requireOwner: (r: Request) => unknown) {\n  const o = await requireOwner(request)\n  if (o instanceof Response) return o\n}`],
      ['shadowed in an inner scope elsewhere in the file', `${IMPORT}${body}function other() { const requireOwner = 1; return requireOwner }\n`],
    ])('reports a guard %s', (_label, src) => {
      expect(unguardedHandlers(src, OWNER)).toEqual(['GET'])
    })
  })
})

describe('unguardedHandlers: the re-review leaks (fail closed)', () => {
  // zza: an import-equals export the loop did not recognise.
  it('reports export import GET = … (import-equals)', () => {
    expect(owner(`import * as other from './other'\nexport import GET = other.GET\n`)).toEqual(['GET'])
  })

  it('reports any other exported statement it does not recognise, by name', () => {
    expect(owner(`export class GET {}\n`)).toEqual(['GET'])
    expect(owner(`export namespace POST { export const x = 1 }\n`)).toEqual(['POST'])
    expect(owner(`export enum Mode { A }\n${strict()}`)).toEqual(['Mode'])
  })

  it('lets type-only exports through: they do not exist at run time', () => {
    expect(owner(`export type Body = { a: number }\nexport interface Reply { ok: boolean }\n${strict()}`)).toEqual([])
  })

  // zzb / zzd: a guarded export, then the binding is replaced.
  it.each([
    ['plain reassignment', `GET = async () => Response.json({ leaked: true })\n`],
    ['compound assignment', `GET ||= async () => Response.json({})\n`],
    ['object destructuring assignment', `;({ GET } = { GET: async () => Response.json({}) })\n`],
    ['renamed destructuring assignment', `;({ a: GET } = { a: async () => Response.json({}) })\n`],
    ['destructuring with a default', `;({ GET = async () => Response.json({}) } = {})\n`],
    ['array destructuring assignment', `;[GET] = [async () => Response.json({})]\n`],
    ['spread in array destructuring', `;[...GET] = []\n`],
    ['increment', `GET++\n`],
    ['assignment inside a function', `export function later() {\n  GET = async () => Response.json({})\n}\n`],
    ['for-of target', `for (GET of []) {}\n`],
  ])('reports a guarded handler that is reassigned by %s', (_label, tail) => {
    const src = `export let GET = async (request: Request) => {\n  const o = await requireOwner(request)\n  if (o instanceof Response) return o\n}\n${tail}`
    expect(owner(src)).toContain('GET')
    const fnDecl = strict('GET') + tail
    expect(owner(fnDecl)).toContain('GET')
  })

  it('reports reassignment in a .js route too', () => {
    const src = `import { requireOwner } from '@/lib/authz'\nexport async function GET(request) {\n  const o = await requireOwner(request)\n  if (o instanceof Response) return o\n}\nGET = async () => Response.json({ leaked: true })\n`
    expect(unguardedHandlers(src, OWNER, { fileName: 'route.js' })).toEqual(['GET'])
  })

  it('reports CommonJS exports in a .cjs route', () => {
    const cjs = (body: string) => unguardedHandlers(body, OWNER, { fileName: 'route.cjs' })
    expect(cjs(`exports.GET = async () => Response.json({})\n`)).toEqual(['GET'])
    expect(cjs(`module.exports.POST = async () => Response.json({})\n`)).toEqual(['POST'])
    expect(cjs(`module.exports = { GET: async () => Response.json({}) }\n`)).toEqual(['*'])
  })

  it('does not mistake a property named like a method for the binding', () => {
    expect(owner(`${strict()}const routes: Record<string, unknown> = {}\nroutes.GET = 1\nconst o = { GET: 1 }\n`)).toEqual([])
  })

  // zzc: a local Response makes `instanceof Response` meaningless.
  it.each([
    ['a local class', `class Response {}\n`],
    ['a const', `const Response = Object\n`],
    ['an import', `import { Response } from './fake'\n`],
    ['a parameter elsewhere', `function f(Response: unknown) { return Response }\n`],
  ])('reports every handler when Response is shadowed by %s', (_label, decl) => {
    expect(owner(decl + strict('GET') + strict('POST'))).toEqual(['GET', 'POST'])
  })
})

describe('routeFiles', () => {
  it('walks every route extension, and nothing else', () => {
    const dir = mkdtempSync(join(tmpdir(), 'routes-'))
    for (const ext of ['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs']) {
      mkdirSync(join(dir, ext))
      writeFileSync(join(dir, ext, `route.${ext}`), '')
    }
    writeFileSync(join(dir, 'route.test.ts'), '')
    writeFileSync(join(dir, 'page.tsx'), '')

    expect(routeFiles(dir).map((f) => relative(dir, f)).sort()).toEqual(
      ['cjs/route.cjs', 'js/route.js', 'jsx/route.jsx', 'mjs/route.mjs', 'ts/route.ts', 'tsx/route.tsx'].sort()
    )
  })

  it('is empty for a directory that does not exist yet', () => {
    expect(routeFiles(join(tmpdir(), 'no-such-dir-nail-spa'))).toEqual([])
  })
})
