import { existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'

// Reads route handlers with the TypeScript parser, for the tests that walk
// api/v1 (ownerRoutes.test.ts, memberRoutes.test.ts). A handler passes only
// if its body opens with exactly:
//
//   const user = await requireOwner(request)      // first statement
//   if (user instanceof Response) return user      // second statement
//
// where the guard is imported by that exact name from '@/lib/authz' and is
// never rebound anywhere in the file. Everything else, including any export
// form whose body cannot be seen, is reported. Fail closed: a false alarm
// costs a reviewer a minute; a false pass leaks owner-only data.

const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])
const AUTHZ = '@/lib/authz'
const ROUTE_FILE = /^route\.(ts|tsx|js|jsx|mjs|cjs)$/

/** Every route file under `dir`, or none if it does not exist yet. */
export function routeFiles(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return routeFiles(path)
    return ROUTE_FILE.test(name) ? [path] : []
  })
}

function scriptKind(fileName: string) {
  if (fileName.endsWith('.tsx')) return ts.ScriptKind.TSX
  if (fileName.endsWith('.jsx')) return ts.ScriptKind.JSX
  if (/\.[mc]?js$/.test(fileName)) return ts.ScriptKind.JS
  return ts.ScriptKind.TS
}

function bindingNames(name: ts.BindingName): string[] {
  if (ts.isIdentifier(name)) return [name.text]
  return name.elements.flatMap((el) => (ts.isBindingElement(el) ? bindingNames(el.name) : []))
}

// Every name the file declares, with how often: variables (any scope, any
// pattern), parameters, functions, classes, enums and every import binding.
function declaredNames(sf: ts.SourceFile): Map<string, number> {
  const counts = new Map<string, number>()
  const add = (n: string) => counts.set(n, (counts.get(n) ?? 0) + 1)
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) || ts.isParameter(node)) bindingNames(node.name).forEach(add)
    else if (
      (ts.isFunctionDeclaration(node) ||
        ts.isFunctionExpression(node) ||
        ts.isClassDeclaration(node) ||
        ts.isClassExpression(node) ||
        ts.isEnumDeclaration(node)) &&
      node.name
    ) {
      add(node.name.text)
    } else if (ts.isImportClause(node) && node.name) add(node.name.text)
    else if (ts.isNamespaceImport(node) || ts.isImportSpecifier(node)) add(node.name.text)
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return counts
}

// The allowed guards this file may call: imported from @/lib/authz under
// their own name (no alias), and bound nowhere else in the file.
function usableGuards(sf: ts.SourceFile, allowed: string[]): Set<string> {
  const imported = new Set<string>()
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier)) continue
    if (st.moduleSpecifier.text !== AUTHZ || st.importClause?.isTypeOnly) continue
    const named = st.importClause?.namedBindings
    if (!named || !ts.isNamedImports(named)) continue
    for (const el of named.elements) if (!el.propertyName && !el.isTypeOnly) imported.add(el.name.text)
  }
  const declared = declaredNames(sf)
  return new Set(allowed.filter((g) => imported.has(g) && declared.get(g) === 1))
}

function isExported(node: ts.Node) {
  return ts.canHaveModifiers(node) && !!ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
}

type Fn = ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction

function returnsRefusal(stmt: ts.Statement, x: string, wrappers: string[]): boolean {
  const ret =
    ts.isBlock(stmt) && stmt.statements.length === 1 ? stmt.statements[0] : stmt
  if (!ts.isReturnStatement(ret) || !ret.expression) return false
  const e = ret.expression
  if (ts.isIdentifier(e)) return e.text === x
  return (
    ts.isCallExpression(e) &&
    ts.isIdentifier(e.expression) &&
    wrappers.includes(e.expression.text) &&
    e.arguments.length === 1 &&
    ts.isIdentifier(e.arguments[0]) &&
    e.arguments[0].text === x
  )
}

function opensWithGuard(fn: Fn, guards: Set<string>, wrappers: string[]): boolean {
  const param = fn.parameters[0]
  if (!fn.body || !ts.isBlock(fn.body) || !param || !ts.isIdentifier(param.name)) return false
  const [first, second] = fn.body.statements
  if (!first || !second) return false

  // 1. const <x> = await <guard>(<param>, ...)
  if (!ts.isVariableStatement(first)) return false
  const list = first.declarationList
  if (!(list.flags & ts.NodeFlags.Const) || list.declarations.length !== 1) return false
  const decl = list.declarations[0]
  if (!ts.isIdentifier(decl.name) || !decl.initializer || !ts.isAwaitExpression(decl.initializer)) return false
  const call = decl.initializer.expression
  if (!ts.isCallExpression(call) || !ts.isIdentifier(call.expression) || !guards.has(call.expression.text)) return false
  const arg = call.arguments[0]
  if (!arg || !ts.isIdentifier(arg) || arg.text !== param.name.text) return false
  const x = decl.name.text

  // 2. if (<x> instanceof Response) return <x>   (or an allowlisted wrapper of it)
  if (!ts.isIfStatement(second) || second.elseStatement) return false
  const cond = second.expression
  if (
    !ts.isBinaryExpression(cond) ||
    cond.operatorToken.kind !== ts.SyntaxKind.InstanceOfKeyword ||
    !ts.isIdentifier(cond.left) ||
    cond.left.text !== x ||
    !ts.isIdentifier(cond.right) ||
    cond.right.text !== 'Response'
  ) {
    return false
  }
  return returnsRefusal(second.thenStatement, x, wrappers)
}

/**
 * The HTTP-method exports in `source` that do not open with one of `guards`
 * in the idiom above, in source order (`*` for `export *`). `returnWrappers`
 * names functions a handler may return the refusal through, as the only
 * argument; none by default.
 */
export function unguardedHandlers(
  source: string,
  guards: string[],
  { fileName = 'route.ts', returnWrappers = [] }: { fileName?: string; returnWrappers?: string[] } = {}
): string[] {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, scriptKind(fileName))
  const usable = usableGuards(sf, guards)
  const ok = (fn: Fn) => opensWithGuard(fn, usable, returnWrappers)
  const unguarded: string[] = []

  for (const st of sf.statements) {
    if (ts.isFunctionDeclaration(st) && isExported(st) && st.name && METHODS.has(st.name.text)) {
      if (!ok(st)) unguarded.push(st.name.text)
    } else if (ts.isVariableStatement(st) && isExported(st)) {
      for (const decl of st.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name)) {
          unguarded.push(...bindingNames(decl.name).filter((n) => METHODS.has(n)))
          continue
        }
        if (!METHODS.has(decl.name.text)) continue
        const init = decl.initializer
        const isConst = !!(st.declarationList.flags & ts.NodeFlags.Const)
        const fn = init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) ? init : null
        // let/var could be reassigned after the export, so only const counts.
        if (!isConst || !fn || !ok(fn)) unguarded.push(decl.name.text)
      }
    } else if (ts.isExportDeclaration(st)) {
      const clause = st.exportClause
      if (!clause) unguarded.push('*')
      else if (ts.isNamespaceExport(clause)) {
        if (METHODS.has(clause.name.text)) unguarded.push(clause.name.text)
      } else {
        for (const el of clause.elements) if (METHODS.has(el.name.text)) unguarded.push(el.name.text)
      }
    }
  }
  return unguarded
}
