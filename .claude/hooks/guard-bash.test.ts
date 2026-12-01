// @vitest-environment node
/**
 * The guard's decisions, pinned. Each case runs the real hook as Claude Code
 * would, with stub `git` and `gh` on PATH so "which branch am I on", "what is
 * this PR's base" and "which workflow was run N" have fixed answers: PR 2 and
 * run 9 point at main and iOS CD; other numbered PRs and the current branch's
 * PR at develop; anything else fails to resolve, as it would for real. PR 7
 * is develop only in other/repo; PR 8's lookup hangs.
 */
import { describe, it, expect } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const hook = join(dirname(fileURLToPath(import.meta.url)), 'guard-bash.mjs')

const stubs = (branch: string) => {
  const dir = mkdtempSync(join(tmpdir(), 'guard-'))
  writeFileSync(join(dir, 'git'), `#!/bin/sh\n[ "$1" = symbolic-ref ] && echo ${branch}\n`)
  writeFileSync(
    join(dir, 'gh'),
    [
      '#!/bin/sh',
      'case "$*" in',
      '  "pr view 2 "*) echo main ;;',
      // PR 7 targets develop in other/repo but main here, so the lookup must carry -R.
      '  "pr view 7 -R other/repo "*) echo develop ;;',
      '  "pr view 7 "*) echo main ;;',
      // PR 8's lookup hangs, as gh can on a bad network.
      '  "pr view 8 "*) exec sleep 10 ;;',
      '  "pr view 99999 "*) exit 1 ;;',
      '  "pr view --json"*) echo develop ;;',
      '  "pr view "[0-9]*) echo develop ;;',
      '  "pr view "*) exit 1 ;;',
      '  "run view 9 "*) echo "iOS CD" ;;',
      '  "run view "*) echo CI ;;',
      'esac',
    ].join('\n') + '\n',
  )
  chmodSync(join(dir, 'git'), 0o755)
  chmodSync(join(dir, 'gh'), 0o755)
  return dir
}
const PATHS = { feature: stubs('chore/x'), main: stubs('main') }

type Decision = 'allow' | 'ask' | 'deny'
const decide = (command: string, on: keyof typeof PATHS = 'feature'): Decision => {
  const out = execFileSync('node', [hook], {
    input: JSON.stringify({ tool_name: 'Bash', tool_input: { command } }),
    env: { ...process.env, PATH: `${PATHS[on]}:${process.env.PATH}` },
    encoding: 'utf8',
  })
  return out ? JSON.parse(out).hookSpecificOutput.permissionDecision : 'allow'
}

const REMOTE = 'postgresql://user:pw@ep-cool-123.neon.tech/neondb?sslmode=require'
const LOCAL = 'postgresql://postgres:postgres@localhost:5433/nail_spa?schema=public'

const cases: Record<'deny' | 'denyOnMain' | 'allow' | 'allowOnMain' | 'ask', string[]> = {
  deny: [
    // Pushes to main, however spelled.
    'git push origin main', 'git push origin +main', "git push origin 'main'", 'git push origin "HEAD:main"',
    'git push origin develop:refs/heads/main', 'git push origin HEAD:heads/main', 'git push origin :',
    'git push origin "refs/heads/*"', 'git push --signed origin main', 'git push origin main>/tmp/log',
    'git push --all', 'git push --al origin', 'git push --mirr origin', 'git push --branches origin', 'git push --bran origin',
    'git -C . push --force origin main', 'git push origin \\\n  main',
    // Skipping or disabling the pre-push hook.
    'git push --no-verify origin main', 'git push --no-verify -u origin HEAD', 'git push --no-verif origin chore/x',
    'git -c core.hooksPath=/dev/null push origin chore/x', 'git config core.hooksPath /dev/null',
    'git config --global core.hooksPath /dev/null', 'git config --unset core.hooksPath', 'git config core.hooksPath=/dev/null',
    'git config --show-scope core.hooksPath /dev/null', 'git --config-env=core.hooksPath=V push origin chore/x',
    'GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.hooksPath GIT_CONFIG_VALUE_0=/dev/null git push origin chore/x',
    // Wrapped in something.
    'GIT_TRACE=1 git push origin main', 'env git push origin main', 'command git push origin main',
    'time git push origin main', 'timeout 120 git push origin main', 'timeout -s KILL 60 git push origin main',
    'sudo -E git push origin main', 'sudo -u root git push origin main', '/usr/bin/git push origin main',
    'sh -c "git push origin main"', "bash -lc 'cd x && git push origin main'", 'bash -e -c "git push origin main"',
    'bash -o pipefail -c "git push origin main"', '(git push origin main)', '{ git push origin main; }',
    'if true; then git push origin main; fi', '! git push origin main', 'sleep 1 & git push origin main',
    // Hidden behind heredocs, here-strings, arithmetic and comments.
    "cat > f <<EOF\nDon't\nEOF\ngit push origin main", "cat > f <<EOF\n  EOF\nDon't\nEOF\ngit push origin main",
    'cat <<< hello\ngit push origin main', 'git commit -F - <<<"msg"\ngit push origin main',
    'echo $((1<<n))\ngit push origin main', '((y = x<<n))\ngit push origin main', 'echo a\\ #; git push origin main',
    // iOS CD spends a TestFlight build number for good (AGENTS.md, "Ask first"): the owner runs it.
    'gh workflow run ios-cd.yml', 'gh workflow run ios-cd.yml --ref develop', 'gh workflow run -R o/r ios-cd.yml',
    'gh workflow run "iOS CD"', 'gh run rerun 9', 'gh api -X POST repos/o/r/actions/workflows/ios-cd.yml/dispatches',
    // A schema push aimed somewhere that is plainly not the local Docker database.
    `DATABASE_URL=${REMOTE} pnpm prisma db push`, `DATABASE_URL="${REMOTE}" npx prisma db push --force-reset`,
    `DATABASE_URL=${REMOTE} pnpm exec prisma db push`, `export DATABASE_URL=${REMOTE} && prisma db push`,
    'DATABASE_URL=postgresql://x@db.example.com/x pnpm db:push',
    'DATABASE_URL=postgresql://localhost:pw@evil.example.com/db pnpm prisma db push',
    // Every DATABASE_URL counts, not just the first; MY_DATABASE_URL is not one.
    `export DATABASE_URL=${LOCAL} && DATABASE_URL=${REMOTE} pnpm prisma db push`,
    `DATABASE_URL=${LOCAL} DATABASE_URL=${REMOTE} pnpm prisma db push`,
    `MY_DATABASE_URL=${LOCAL} DATABASE_URL=${REMOTE} pnpm prisma db push`,
    // A host query parameter overrides the authority (libpq, Prisma).
    'DATABASE_URL=postgresql://u:p@localhost:5433/db?host=ep-x.neon.tech pnpm prisma db push',
    // prisma anywhere in the runner's arguments.
    `DATABASE_URL=${REMOTE} pnpm --filter web prisma db push`, `DATABASE_URL=${REMOTE} pnpm --filter web db:push`,
    // The Prisma AI-consent gate is the owner's to open.
    `PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION=yes DATABASE_URL=${LOCAL} pnpm prisma db push --force-reset`,
    'export PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION=1', 'env PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION=y pnpm db:reset',
    // The refspec is split on ':' before shell syntax is cut from the destination.
    'git push origin main^{}:main', 'git push origin HEAD^{}:refs/heads/main', 'git push origin chore/x:main)',
  ],
  denyOnMain: [
    'git push origin HEAD', 'git push -u origin HEAD', 'git push --set-upstream origin @', 'git push', 'git push origin',
    // An earlier ask (an unresolvable merge, an unknown workflow) must not
    // stop the guard learning it is on main: the push still denies.
    'gh pr merge 99999 --squash && git push', 'gh pr merge 99999 --squash && git push origin HEAD',
    'gh workflow run deploy.yml; git push -u origin HEAD',
    'git push -o ci.skip origin',
  ],
  allow: [
    'git push -u origin chore/x', 'git push', 'git push origin maintenance', 'git push origin chore/x && echo main',
    'git push origin chore/x # not main', 'git commit -m "Deny push origin main by default"',
    "git commit -F - <<'EOF'\nfix: x\n\ngit push origin main is now denied\nEOF",
    'gh pr create --base develop --body "never git push origin main; ok"', 'git log main..HEAD', 'git diff main...',
    'git fetch origin main', 'git rebase origin/main', 'git push origin --delete chore/old', 'ls', '',
    'gh workflow run ci.yml', 'gh workflow run --ref chore/x ci.yml', 'gh workflow run ios.yml',
    'gh pr merge 424 --squash', 'gh pr merge', 'gh run rerun 5', 'gh api repos/o/r/pulls/1',
    'gh api repos/o/r/git/refs/heads/main', 'grep -rn "prisma db push" docs/', 'grep -rn ios-cd.yml docs/',
    `DATABASE_URL=${LOCAL} pnpm prisma db push`, 'DATABASE_URL=postgresql://localhost:5433/nail_spa pnpm prisma db push',
    'DATABASE_URL=postgresql://postgres@127.0.0.1:5433/nail_spa npx prisma db push',
    `export DATABASE_URL=${LOCAL} && pnpm db:push`, `DATABASE_URL=${LOCAL} pnpm db:push`,
    // db:reset and db:seed refuse a remote host themselves (src/lib/localDbGuard.ts).
    'pnpm db:reset', 'pnpm db:seed',
    'git commit -m "fix: deny core.hooksPath changes"', 'git config --get core.hooksPath', 'git config core.hooksPath',
    'git config --show-origin --get core.hooksPath', 'git grep -n core.hooksPath', 'git log -S core.hooksPath --oneline',
    'pnpm build > log 2>&1 &', "cat <<-EOF\n\tbody\n\tEOF\necho done", 'git push -u origin \\\n  chore/x',
    'echo $((1<<2)) && git push origin chore/x', 'git config core.hooksPath .githooks',
    // Merges into develop in a named repository resolve there.
    'gh pr merge 5 -R other/repo', 'gh pr merge -R other/repo 5 --squash', 'gh pr merge 7 -R other/repo',
    'gh pr merge 7 --repo other/repo --squash --delete-branch', 'gh pr merge 7 --repo=other/repo', 'gh pr merge 7 -Rother/repo',
    `DATABASE_URL=${LOCAL} pnpm --filter web prisma db push`, 'MY_DATABASE_URL=x echo hi',
    // Everyday work is never in the way.
    'git push -u origin fix/guard-hardening', 'gh pr create --base develop --title x --body-file /tmp/b',
    'pnpm lint && pnpm build && pnpm typecheck && pnpm exec vitest run', 'docker compose up -d',
    'cd ios && xcodegen generate', 'xcodebuild test -project NailSpa.xcodeproj -scheme NailSpa CODE_SIGNING_ALLOWED=NO',
    'pnpm db:reset && pnpm dev',
  ],
  allowOnMain: ['git log --grep push origin/main', 'git push origin HEAD:chore/x'],
  ask: [
    // A workflow the guard cannot identify may be iOS CD.
    'gh workflow run 123456', 'gh workflow run deploy.yml', 'gh run rerun',
    // Merges and retargets that are not plainly into develop.
    'gh pr merge 2 --merge', 'gh pr merge --subject 1 2', 'gh pr merge 99999', 'gh pr merge 2 -R other/repo',
    'gh pr merge 7', 'gh pr merge 8',
    'gh pr edit 12 --base main', 'gh pr edit 12 --base=main', 'gh api -X PUT repos/o/r/pulls/1/merge',
    'gh api repos/o/r/merges -f base=main -f head=develop',
    'gh api graphql -f query="mutation { mergePullRequest(input: {}) { clientMutationId } }"',
    'gh api -X PATCH repos/o/r/git/refs/heads/main -f sha=abc', 'gh api -XDELETE repos/o/r/git/refs/heads/main',
    'gh pr merge $(touch /tmp/guard-pwned)',
    // A schema command whose database the guard cannot see (it comes from .env.local).
    'npx prisma db push', 'pnpm prisma db push', 'pnpm db:push', 'npx prisma migrate reset',
    'echo localhost; prisma db push --accept-data-loss', `MY_DATABASE_URL=${LOCAL} pnpm prisma db push`,
    'pnpm --filter web prisma db push', 'pnpm --filter web db:push',
    // App Store Connect writes (scripts arrive in M5).
    'node scripts/asc-listing.mjs --push', 'cd scripts && node asc-submit-update.mjs --version 1.2 --push',
  ],
}

describe('guard-bash', () => {
  it.each(cases.deny)('denies %j', (c) => expect(decide(c)).toBe('deny'))
  it.each(cases.denyOnMain)('denies %j on main', (c) => expect(decide(c, 'main')).toBe('deny'))
  it.each(cases.allow)('allows %j', (c) => expect(decide(c)).toBe('allow'))
  it.each(cases.allowOnMain)('allows %j on main', (c) => expect(decide(c, 'main')).toBe('allow'))
  it.each(cases.ask)('asks before %j', (c) => expect(decide(c)).toBe('ask'))

  it('gives up on a hung gh lookup within 3s and asks', () => {
    const start = Date.now()
    expect(decide('gh pr merge 8')).toBe('ask')
    expect(Date.now() - start).toBeLessThan(5000)
  }, 15000)

  it('stops looking things up after the first ask', () => {
    const start = Date.now()
    expect(decide('gh workflow run deploy.yml; gh pr merge 8; gh pr merge 8; gh pr merge 8')).toBe('ask')
    expect(Date.now() - start).toBeLessThan(2000)
  }, 15000)

  it('still denies after an earlier ask', () => {
    expect(decide('gh workflow run deploy.yml; git push origin main')).toBe('deny')
  })

  it.each(['not json', '{"tool_input":'])('fails open, never exit 2, on malformed input (%j)', (input) => {
    const out = execFileSync('node', [hook], { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] })
    expect(out).toBe('')
  })

  it('names AGENTS.md when it refuses a push to main', () => {
    const out = execFileSync('node', [hook], {
      input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git push origin main' } }),
      env: { ...process.env, PATH: `${PATHS.feature}:${process.env.PATH}` },
      encoding: 'utf8',
    })
    expect(JSON.parse(out).hookSpecificOutput.permissionDecisionReason).toContain('AGENTS.md')
  })
})
