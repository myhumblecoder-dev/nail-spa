#!/usr/bin/env node
/**
 * PreToolUse guard for Claude Code's Bash tool.
 *
 * Nail Spa has no branch protection: the repo is private on GitHub's free
 * plan, where neither protection nor rulesets exist (ADR 0061,
 * docs/architecture.md §12). A push to `main` deploys at once and runs
 * `prisma db push --accept-data-loss` against production. So the guard lives
 * on the machine instead of on GitHub. Adapted from Roughly (nutrition-coach).
 *
 * - deny: anything that pushes to `main`; `--no-verify` on any push and any
 *   change to core.hooksPath (the ways past `.githooks/pre-push`, which blocks
 *   the same pushes for every tool); dispatching or re-running iOS CD (it
 *   spends a TestFlight build number for good: the owner runs it); a schema
 *   push where any inline DATABASE_URL is plainly not localhost; Prisma's
 *   AI-consent variable anywhere (that gate is the owner's alone).
 * - ask: actions that cannot be taken back or are seen by the public — a
 *   workflow the guard cannot identify, a merge whose base is not `develop`,
 *   App Store Connect writes, a schema push whose database it cannot see.
 *
 * Guard rails for well-meaning agents, not a security boundary. It errs
 * towards asking: a false "ask" costs one prompt, a false "allow" can cost
 * production. The pre-push hook is the second layer for pushes.
 *
 * Time matters: Claude Code runs the command anyway when its hook times out
 * (30s in .claude/settings.json). So each `gh` lookup gets at most 3s, all of
 * them share a 20s budget, none run once an "ask" is decided, and a lookup
 * that does not answer asks. The one local git lookup (the current branch)
 * runs regardless, with a 1.5s timeout, because it can still turn into a deny. If the guard itself crashes it exits 0 with no
 * output (allow): exit 2 would block every command, including the fix.
 */
import { execSync } from 'node:child_process'

const started = Date.now()
const LOOKUP_MS = 3000
const BUDGET_MS = 20000

const emit = (permissionDecision, permissionDecisionReason) => {
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision, permissionDecisionReason },
  }))
  process.exit(0)
}

// A deny ends the check at once. An ask is held so a later segment can still
// deny; the first ask's reason is the one shown.
let pendingAsk = null
const decide = (permissionDecision, reason) => {
  if (permissionDecision === 'deny') emit('deny', reason)
  pendingAsk ??= reason
}

/**
 * A lookup's output, or '' if it fails or runs out of time.
 *
 * A network (`gh`) lookup also returns '' once an ask stands or the budget is
 * spent: an unanswered lookup only ever asks, so skipping it costs nothing.
 * A local git lookup can turn an ask into a deny (am I on main?), so it skips
 * that gate and gets its own short timeout instead.
 */
const LOCAL_LOOKUP_MS = 1500
const run = (cmd, { local = false } = {}) => {
  const left = local ? LOCAL_LOOKUP_MS : Math.min(LOOKUP_MS, BUDGET_MS - (Date.now() - started))
  if (!local && (pendingAsk !== null || left <= 0)) return ''
  try {
    return execSync(cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: left }).trim()
  } catch {
    return ''
  }
}

/** Shell-ish words: quotes removed, so `'main'` and `"HEAD:main"` read as written. */
const words = (text) => {
  const out = []
  let word = null
  let quote = null
  for (const ch of text) {
    if (quote) {
      if (ch === quote) quote = null
      else word += ch
    } else if (ch === '"' || ch === "'") {
      quote = ch
      word ??= ''
    } else if (/\s/.test(ch)) {
      if (word !== null) out.push(word)
      word = null
    } else {
      word = (word ?? '') + ch
    }
  }
  if (word !== null) out.push(word)
  return out
}

/**
 * Splits on && || & ; | and newlines that are outside quotes.
 *
 * Heredoc bodies are skipped: they are data (a commit message, a file being
 * written), and an apostrophe in one would otherwise open a quote that
 * swallows the real command after it. Unquoted `# comments` are skipped too.
 */
const segments = (text) => {
  const out = []
  let current = ''
  let quote = null
  const heredocs = []
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    // A heredoc, but not a `<<<` here-string and not a shift inside `$(( ))`.
    const inArithmetic = (current.match(/\(\(/g) ?? []).length > (current.match(/\)\)/g) ?? []).length
    if (!quote && ch === '<' && text[i + 1] === '<' && text[i + 2] !== '<' && text[i - 1] !== '<' && !inArithmetic) {
      const m = text.slice(i).match(/^<<(-?)\s*(['"]?)([A-Za-z_][\w-]*)\2/)
      if (m) {
        heredocs.push({ delimiter: m[3], tabs: m[1] === '-' })
        current += m[0]
        i += m[0].length - 1
        continue
      }
    }
    // A comment starts at an unescaped space: `a\ #` is the word "a #".
    if (!quote && ch === '#' && (current === '' || (/\s$/.test(current) && !/\\\s$/.test(current)))) {
      while (i + 1 < text.length && text[i + 1] !== '\n') i++
      continue
    }
    if (!quote && ch === '\n' && heredocs.length) {
      // Consume each pending heredoc body, up to its delimiter line.
      // The delimiter line is exact; only `<<-` lets it be indented, and only with tabs.
      for (const { delimiter, tabs } of heredocs.splice(0)) {
        const end = text.slice(i + 1).search(new RegExp(`^${tabs ? '\\t*' : ''}${delimiter}$`, 'm'))
        if (end === -1) { i = text.length; break }
        const after = text.indexOf('\n', i + 1 + end)
        i = after === -1 ? text.length : after - 1
        i++
      }
      out.push(current)
      current = ''
      continue
    }
    if (quote) {
      if (ch === quote) quote = null
      current += ch
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      current += ch
      continue
    }
    if (ch === ';' || ch === '\n' || ch === '|' || (ch === '&' && text[i - 1] !== '>' && text[i + 1] !== '>')) {
      out.push(current)
      current = ''
      if (text[i + 1] === ch) i++
      continue
    }
    current += ch
  }
  out.push(current)
  return out.map((s) => s.trim()).filter(Boolean)
}

/** Drops what can stand in front of a command: `(`, `{`, VAR=val, env, command, time, nohup. */
const stripPrefixes = (tokens) => {
  let i = 0
  while (i < tokens.length) {
    const t = tokens[i]
    if (['(', '{', '!', 'if', 'then', 'else', 'elif', 'do', 'while', 'until', 'env', 'command', 'time', 'nohup', 'exec', 'sudo', 'eval'].includes(t) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(t)) i++
    else if (t === 'timeout' || t === 'nice') {
      // Their own options (some with a value), then timeout's duration.
      i++
      while (/^-/.test(tokens[i] ?? '')) i += ['-s', '-k', '--signal', '--kill-after', '-n', '--adjustment'].includes(tokens[i]) ? 2 : 1
      if (t === 'timeout' && /^\d/.test(tokens[i] ?? '')) i++
    }
    else if (/^-/.test(t) && ['sudo', 'env'].includes(tokens[i - 1] ?? '')) {
      // sudo -u root, env -u VAR: skip the value too, and stay on the prefix.
      const takesValue = ['-u', '-g', '-h', '-p', '-C', '-U', '-r', '-t', '-D'].includes(t)
      tokens.splice(i, takesValue ? 2 : 1)
      continue
    }
    else if (/^[({]/.test(t)) return [t.slice(1), ...tokens.slice(i + 1)]
    else break
  }
  return tokens.slice(i)
}

// symbolic-ref rather than rev-parse: it also answers on a branch with no commits yet.
// Asked once per command: every push in it sees the same answer, and a long
// chain of pushes cannot add up to the hook timeout.
let branch = null
const currentBranch = () => (branch ??= run('git symbolic-ref --short HEAD', { local: true }))

/** git options that take a separate value, before the subcommand and after `push`. */
const GIT_GLOBAL_WITH_VALUE = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path'])
const PUSH_WITH_VALUE = new Set(['-o', '--push-option', '--repo', '--receive-pack', '--exec'])

/** git accepts any unambiguous prefix of a long option: `--no-verif` is `--no-verify`. */
const isLongOption = (arg, full, shortestUnique) => {
  const name = arg.split('=')[0]
  return name.length >= shortestUnique.length && name.startsWith(shortestUnique) && full.startsWith(name)
}

const HOOKS_PATH = /^core\.hookspath(=|$)/i
const HOOKS_PATH_DENIED = 'Changing core.hooksPath disables the pre-push hook that stops pushes to main.'
// Flags that make `git config` read. Not --show-origin/--show-scope: they
// only decorate a read, and `git config --show-scope core.hooksPath x` writes.
const CONFIG_READS = new Set(['--get', '--get-all', '--get-regexp', '--list', '-l', 'get', 'list'])
const CONFIG_WRITES = new Set(['--unset', '--unset-all', '--replace-all', '--add', 'set', 'unset', '--rename-section', '--remove-section'])

const checkGitPush = (tokens, envTokens = []) => {
  // Config can also arrive by environment or --config-env.
  if (envTokens.some((t) => /^GIT_CONFIG_KEY_\d+=core\.hookspath$/i.test(t)) || tokens.some((t) => /^--config-env=core\.hookspath=/i.test(t))) {
    decide('deny', HOOKS_PATH_DENIED)
  }
  let i = 1
  while (i < tokens.length && tokens[i].startsWith('-')) {
    // `git -c core.hooksPath=… <anything>` runs with the hook switched off.
    if (tokens[i] === '-c' && HOOKS_PATH.test(tokens[i + 1] ?? '')) decide('deny', HOOKS_PATH_DENIED)
    i += GIT_GLOBAL_WITH_VALUE.has(tokens[i]) ? 2 : 1
  }
  // `git config core.hooksPath x` writes it; `--get`, a commit message or a grep only mention it.
  if (tokens[i] === 'config') {
    const args = tokens.slice(i + 1)
    const key = args.findIndex((a) => HOOKS_PATH.test(a))
    if (key !== -1) {
      const reads = args.some((a) => CONFIG_READS.has(a))
      const writes = args.some((a) => CONFIG_WRITES.has(a)) || args[key].includes('=') || args.slice(key + 1).some((a) => !a.startsWith('-'))
      // Pointing it at .githooks is what `pnpm install`'s prepare script does:
      // it turns the hook on, never off.
      const value = args[key].includes('=') ? args[key].split('=').slice(1).join('=') : args[key + 1]
      const enables = args.length === key + 2 && value === '.githooks' && !args.some((a) => a.startsWith('-'))
      // Bare `git config core.hooksPath` is the old-style read; an explicit
      // write flag wins over any read flag beside it.
      if (!enables && ((writes && !reads) || args.some((a) => CONFIG_WRITES.has(a)))) decide('deny', HOOKS_PATH_DENIED)
    }
  }
  if (tokens[i] !== 'push') return

  const args = tokens.slice(i + 1)
  if (args.some((a) => isLongOption(a, '--no-verify', '--no-v'))) {
    decide('deny', '--no-verify skips the pre-push hook that stops pushes to main. Push without it.')
  }
  if (args.some((a) => isLongOption(a, '--all', '--al') || isLongOption(a, '--branches', '--br') || isLongOption(a, '--mirror', '--mi'))) {
    decide('deny', '--all/--branches/--mirror would push main. Push one branch.')
  }

  const positional = []
  for (let j = 0; j < args.length; j++) {
    if (PUSH_WITH_VALUE.has(args[j])) j++
    else if (!args[j].startsWith('-')) positional.push(args[j])
  }
  const refspecs = positional.slice(1)
  const onMain = () => currentBranch() === 'main'
  if (refspecs.length === 0 && onMain()) {
    decide('deny', 'You are on main, so this pushes main. Switch to a feature branch.')
  }
  for (const raw of refspecs) {
    // `main>/tmp/log` and `main)` carry shell syntax glued to the ref. Cut it
    // from each side after splitting: `main^{}:main` has a brace in its source.
    const spec = raw.replace(/^\+/, '')
    const cut = (ref) => ref.replace(/[)}<>&].*$/, '')
    const colon = spec.indexOf(':')
    const [src, dst] = colon === -1 ? [cut(spec), cut(spec)] : [cut(spec.slice(0, colon)), cut(spec.slice(colon + 1))]
    const dest = dst.replace(/^(refs\/)?heads\//, '')
    // `:` alone pushes every matching branch, main included; a glob may match it.
    if (spec === ':' || dest.includes('*') || dest === 'main' || ((dest === 'HEAD' || dest === '@') && src === dst && onMain())) {
      decide('deny', 'Pushing to main deploys to production and pushes the schema to the production database. Open a develop → main release PR instead (see AGENTS.md).')
    }
  }
}

const methodOf = (tokens) => {
  const k = tokens.findIndex((t) => t === '-X' || t === '--method')
  if (k !== -1) return tokens[k + 1] ?? ''
  const glued = tokens.find((t) => /^-X./.test(t))
  if (glued) return glued.slice(2)
  return tokens.find((t) => t.startsWith('--method='))?.slice(9) ?? (tokens.some((t) => /^-[fF]$|^--(raw-)?field$|^--input$/.test(t)) ? 'POST' : '')
}

// iOS CD uploads to TestFlight and spends a build number for good. It is on
// AGENTS.md's "Ask first" list, and the owner runs it by hand.
const IOS_CD = ['ios-cd.yml', 'iOS CD']
const IOS_CD_DENIED = 'iOS CD uploads to TestFlight and spends a build number for good. Only the owner runs it (AGENTS.md, "Ask first").'

const checkGh = (tokens, segment) => {
  const [, area, action] = tokens
  // Only the two CI workflows are free to dispatch. Anything else, including
  // a numeric id, may be iOS CD, which spends a build number for good.
  let workflow = ''
  for (let k = 3; k < tokens.length; k++) {
    if (['-r', '--ref', '-f', '--raw-field', '-F', '--field', '-R', '--repo'].includes(tokens[k])) k++
    else if (!tokens[k].startsWith('-')) { workflow = tokens[k]; break }
  }
  if (area === 'workflow' && action === 'run') {
    if (IOS_CD.includes(workflow)) decide('deny', IOS_CD_DENIED)
    if (!['ci.yml', 'ios.yml', 'CI', 'iOS'].includes(workflow)) {
      decide('ask', 'This may be iOS CD, which uploads to TestFlight and spends a build number that can never be reused.')
    }
  }
  if (area === 'run' && action === 'rerun') {
    const id = (tokens.slice(3).find((a) => /^\d+$/.test(a)) ?? '')
    const name = id ? run(`gh run view ${id} --json workflowName --jq .workflowName`) : ''
    if (IOS_CD.includes(name)) decide('deny', IOS_CD_DENIED)
    if (!['CI', 'iOS'].includes(name)) {
      decide('ask', `Re-running ${name || 'an unresolved workflow'}. If it is iOS CD, it spends a build number.`)
    }
  }
  if (area === 'pr' && action === 'edit' && tokens.some((t, k) => t === '--base=main' || ((t === '--base' || t === '-B') && tokens[k + 1] === 'main'))) {
    decide('ask', 'Retargeting a PR at main makes its merge a production deploy.')
  }
  if (area === 'pr' && action === 'merge') {
    // Merging into develop is delegated (AGENTS.md, "Who may merge"); into
    // main it is a production deploy. Anything not resolvable to develop asks.
    // Skip flag values, so `--subject 1 2` resolves PR 2, not PR 1.
    const WITH_VALUE = new Set(['-t', '--subject', '-b', '--body', '-F', '--body-file', '-A', '--author-email', '--match-head-commit', '-R', '--repo'])
    let target = ''
    let repo = ''
    for (let k = 3; k < tokens.length; k++) {
      if (tokens[k] === '-R' || tokens[k] === '--repo') repo = tokens[k + 1] ?? ''
      else if (tokens[k].startsWith('--repo=')) repo = tokens[k].slice(7)
      else if (/^-R./.test(tokens[k])) repo = tokens[k].slice(2)
      if (WITH_VALUE.has(tokens[k])) k++
      else if (!target && !tokens[k].startsWith('-')) target = tokens[k]
    }
    // Both reach a shell: keep only what a PR number, URL, branch or owner/repo uses.
    target = target.replace(/[^\w#/:.-]/g, '')
    repo = repo.replace(/[^\w/.-]/g, '')
    // Look the PR up in the repository gh will merge it in.
    const base = run(`gh pr view ${target}${repo ? ` -R ${repo}` : ''} --json baseRefName --jq .baseRefName`)
    if (base !== 'develop') {
      decide('ask', `Merging into ${base || 'an unresolved base'}${base === 'main' ? ', which deploys to production' : ''}. Only develop merges are delegated.`)
    }
  }
  if (area === 'api' && /ios-cd\.yml\/dispatches\b/.test(segment)) decide('deny', IOS_CD_DENIED)
  if (area === 'api' && (/\/merges?\b|mergePullRequest|\/dispatches\b/.test(segment) || /git\/refs\/heads\/main\b/.test(segment) && !/^(GET)?$/i.test(methodOf(tokens)))) {
    decide('ask', 'A merge, ref update or workflow dispatch through the GitHub API. Only develop merges are delegated; confirm what this changes.')
  }
}

const checkSegment = (segment, depth = 0) => {
  const all = words(segment)
  const tokens = stripPrefixes([...all])
  if (tokens.length === 0) return
  const program = tokens[0].split('/').pop()

  // `sh -c "…"`: check what the inner shell will run.
  if (['sh', 'bash', 'zsh'].includes(program) && depth < 3) {
    // `bash -c`, `bash -lc`, `bash -e -c`: the command string follows the
    // option cluster that holds the c.
    let k = 1
    while (/^[-+]/.test(tokens[k] ?? '') && !/^-[a-z]*c[a-z]*$/.test(tokens[k])) k += ['-o', '+o', '-O', '+O', '--rcfile', '--init-file'].includes(tokens[k]) ? 2 : 1
    if (/^-[a-z]*c[a-z]*$/.test(tokens[k] ?? '') && tokens[k + 1]) {
      for (const inner of segments(tokens[k + 1])) checkSegment(inner, depth + 1)
      return
    }
  }

  if (program === 'git') checkGitPush([program, ...tokens.slice(1)], all.slice(0, all.length - tokens.length))
  if (program === 'gh') checkGh(tokens, segment)

  // By file name, not path: `cd scripts && node asc-listing.mjs --push` and
  // `pnpm exec node ./asc-submit-update.mjs` write just the same.
  if (/(^|[\s/])(asc-listing|upload-screenshots|asc-submit-update)\.mjs\b/.test(segment) && /--push|--submit/.test(segment)) {
    decide('ask', 'This writes to App Store Connect.')
  }
  // Only as a command (prisma, npx/pnpm/yarn/bunx prisma, the db:push script),
  // so a grep for the phrase does not ask. db:reset and db:seed refuse a
  // remote host themselves (src/lib/localDbGuard.ts).
  const runner = ['npx', 'pnpm', 'yarn', 'bunx', 'pnpx', 'npm'].includes(program)
  // Anywhere in the runner's arguments: `pnpm --filter web prisma db push`.
  const runsPrisma = program === 'prisma' || (runner && tokens.slice(1).includes('prisma'))
  const runsDbPush = runner && tokens.slice(1).includes('db:push')
  if (runsDbPush || (runsPrisma && /\bprisma\s+(db\s+(push|execute)|migrate\s+(reset|deploy|dev))\b/.test(segment))) {
    // The URL may be set inline or exported earlier in the same command, and
    // more than once. The guard cannot tell which one wins, so every one must
    // be local. `\b` keeps MY_DATABASE_URL= out.
    const hosts = [...command.matchAll(/\bDATABASE_URL=("[^"]*"|'[^']*'|\S+)/g)].map((m) => hostOf(words(m[1]).join('')))
    if (hosts.length === 0) {
      decide('ask', 'A schema command whose database comes from .env.local. Make sure this is not the production database.')
    }
    const remote = hosts.find((host) => !LOCAL_HOSTS.includes(host))
    if (remote !== undefined) {
      decide('deny', `A schema command against ${remote || 'an unreadable DATABASE_URL'}. Schema pushes run only against the local Docker database (AGENTS.md, "Ask first").`)
    }
  }
}

const LOCAL_HOSTS = ['localhost', '127.0.0.1']

/**
 * The URL's host, or '' if it cannot be read. A `host` or `hostaddr` query
 * parameter overrides the authority in libpq and Prisma, so one makes the
 * host unreadable, as src/lib/localDbGuard.ts treats it.
 */
const hostOf = (url) => {
  try {
    const parsed = new URL(url)
    if ([...parsed.searchParams.keys()].some((k) => /^host(addr)?$/i.test(k))) return ''
    return parsed.hostname.toLowerCase()
  } catch {
    return ''
  }
}

let command = ''
try {
  let input = ''
  for await (const chunk of process.stdin) input += chunk
  // A backslash-newline joins lines in bash, so `git push origin \` + `main`
  // is one command and must be read as one.
  command = String(JSON.parse(input || '{}')?.tool_input?.command ?? '').replace(/\\\r?\n/g, ' ')
  // Prisma's AI-consent gate lets a destructive command run without its
  // prompt. Opening it is the owner's call, so any mention is refused.
  if (command.includes('PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION')) {
    decide('deny', "Prisma's AI-consent variable is the owner's to set, never an agent's (AGENTS.md, \"Ask first\").")
  }
  for (const segment of segments(command)) checkSegment(segment)
  if (pendingAsk !== null) emit('ask', pendingAsk)
} catch {
  // Fail open: allow, with nothing on stdout and exit 0.
}
process.exit(0)
