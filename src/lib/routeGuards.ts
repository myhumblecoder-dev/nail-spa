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
// where the guard is imported by that exact name from '@/lib/authz' and
// neither it nor `Response` is bound anywhere else in the file. Everything
// else is reported: any export form whose body cannot be seen, any exported
// statement the loop does not recognise, and any later write to a method name
// (assignment, destructuring, ++/--, CommonJS exports). Fail closed: a false
// alarm costs a reviewer a minute; a false pass leaks owner-only data.
//
// This guards against honest mistakes, not against someone who can write
// route files: they could import an unguarded handler from elsewhere and call
// it, or patch a module at run time. Known passes, all harmless because
// Next.js never calls them as handlers: `export default …`, type-only exports
// (`export type`, `export interface`), and exports whose names are not HTTP
// methods.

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
  // A local Response makes `instanceof Response` mean nothing: no guard counts.
  if (declared.has('Response')) return new Set()
  return new Set(allowed.filter((g) => imported.has(g) && declared.get(g) === 1))
}

// Identifiers an assignment target binds: `GET = …`, `({ GET } = …)`,
// `({ a: GET } = …)`, `({ GET = x } = …)`, `[GET, ...rest] = …`. A property
// access (`routes.GET = …`) binds nothing.
function assignedNames(target: ts.Expression): string[] {
  if (ts.isParenthesizedExpression(target)) return assignedNames(target.expression)
  if (ts.isIdentifier(target)) return [target.text]
  if (ts.isBinaryExpression(target) && target.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
    return assignedNames(target.left)
  }
  if (ts.isSpreadElement(target)) return assignedNames(target.expression)
  if (ts.isArrayLiteralExpression(target)) return target.elements.flatMap(assignedNames)
  if (ts.isObjectLiteralExpression(target)) {
    return target.properties.flatMap((p) => {
      if (ts.isShorthandPropertyAssignment(p)) return [p.name.text]
      if (ts.isPropertyAssignment(p)) return assignedNames(p.initializer)
      if (ts.isSpreadAssignment(p)) return assignedNames(p.expression)
      return []
    })
  }
  return []
}

// HTTP-method names written to anywhere in the file after their declaration:
// assignment (plain, compound, destructuring), ++/--, for-in/of targets. A
// guarded handler that is later replaced is unguarded.
function reassignedMethods(sf: ts.SourceFile): Set<string> {
  const names = new Set<string>()
  const add = (list: string[]) => list.filter((n) => METHODS.has(n)).forEach((n) => names.add(n))
  const visit = (node: ts.Node) => {
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
      node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
    ) {
      add(assignedNames(node.left))
      // CommonJS: exports.GET = …, module.exports.GET = …, module.exports = …
      const left = node.left
      if (ts.isPropertyAccessExpression(left)) {
        const owner = left.expression.getText(sf)
        if ((owner === 'exports' || owner === 'module.exports') && METHODS.has(left.name.text)) names.add(left.name.text)
        if (left.getText(sf) === 'module.exports') names.add('*')
      }
    } else if (
      (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
      (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken)
    ) {
      add(assignedNames(node.operand))
    } else if ((ts.isForOfStatement(node) || ts.isForInStatement(node)) && !ts.isVariableDeclarationList(node.initializer)) {
      add(assignedNames(node.initializer))
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return names
}

// Exported declarations that are erased at run time, so cannot be handlers.
function typeOnly(st: ts.Statement) {
  return ts.isTypeAliasDeclaration(st) || ts.isInterfaceDeclaration(st)
}

function exportedName(st: ts.Statement): string {
  const name = (st as { name?: ts.Node }).name
  if (name && (ts.isIdentifier(name) || ts.isStringLiteral(name))) return name.text
  return `?${ts.SyntaxKind[st.kind]}`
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
    } else if (isExported(st) && !typeOnly(st) && !ts.isFunctionDeclaration(st) && !ts.isVariableStatement(st)) {
      // Anything else exported (export import X = …, class, namespace, enum,
      // or a form this loop does not know) is reported by name.
      unguarded.push(exportedName(st))
    }
  }
  unguarded.push(...reassignedMethods(sf))
  return [...new Set(unguarded)]
}
