#!/usr/bin/env node
/**
 * Files docs/epics.md as GitHub issues: one per story, one per epic (with a
 * task list linking its stories).
 *
 * Idempotent by title: an issue whose title already exists is left alone and
 * reused, so re-running after an edit to epics.md only files what is new. It
 * never edits or closes issues it did not create in this run — epics.md is the
 * plan, the issues are the work, and once work has started the issue is the
 * place to change it.
 *
 * Two passes, because a story may depend on a LATER story (S3.2 → S5.1): first
 * every story is created, then the bodies of the stories created in this run
 * are rewritten (`gh issue edit --body-file`) so every dependency is a #link.
 *
 * Usage: node scripts/create-issues.mjs [--dry-run]
 */
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const REPO = 'myhumblecoder-dev/nail-spa'
const dryRun = process.argv.includes('--dry-run')
const text = readFileSync(new URL('../docs/epics.md', import.meta.url), 'utf8')

const gh = (args) => execFileSync('gh', args, { encoding: 'utf8' })

// Split into epics ("## E<n> — …") and their stories ("### S<n>.<m> — …").
const epics = []
for (const block of text.split(/^## (?=E\d+ )/m).slice(1)) {
  const [headLine, ...rest] = block.split('\n')
  const body = rest.join('\n')
  const id = headLine.match(/^(E\d+)/)[1]
  const stories = body.split(/^### (?=S\d+\.\d+ )/m).slice(1).map((s) => {
    const [title, ...lines] = s.split('\n')
    const meta = lines.join('\n').match(/<!-- issue: milestone="([^"]*)" labels="([^"]*)" depends="([^"]*)" -->/)
    if (!meta) throw new Error(`story without issue metadata: ${title}`)
    const storyBody = lines.join('\n').replace(meta[0], '').trim()
    return {
      id: title.match(/^(S\d+\.\d+)/)[1],
      title: title.trim(),
      milestone: meta[1],
      labels: meta[2].split(',').map((l) => l.trim()).filter(Boolean),
      depends: meta[3].split(',').map((d) => d.trim()).filter(Boolean),
      body: storyBody.split(/^---\s*$/m)[0].trim(),
    }
  })
  const intro = body.split(/^### /m)[0].trim()
  epics.push({ id, title: headLine.trim(), intro, stories })
}

const existing = new Map(
  JSON.parse(gh(['issue', 'list', '-R', REPO, '--state', 'all', '--limit', '500', '--json', 'number,title']))
    .map((i) => [i.title, i.number]),
)

const dir = mkdtempSync(join(tmpdir(), 'issues-'))
const created = new Set() // issue numbers (or dry-run placeholders) made by this run

function file(title, body, labels, milestone) {
  if (existing.has(title)) return existing.get(title)
  if (dryRun) {
    const placeholder = `?${title.split(' ')[0]}`
    console.log(`would create: ${title} [${labels}] (${milestone})`)
    created.add(placeholder)
    return placeholder
  }
  const path = join(dir, 'body.md')
  writeFileSync(path, body)
  const args = ['issue', 'create', '-R', REPO, '--title', title, '--body-file', path]
  for (const l of labels) args.push('--label', l)
  if (milestone) args.push('--milestone', milestone)
  const url = gh(args).trim()
  const number = Number(url.split('/').pop())
  existing.set(title, number)
  created.add(number)
  console.log(`#${number} ${title}`)
  return number
}

function edit(number, title, body) {
  if (dryRun) {
    console.log(`would edit body: ${title}`)
    return
  }
  const path = join(dir, 'body.md')
  writeFileSync(path, body)
  gh(['issue', 'edit', String(number), '-R', REPO, '--body-file', path])
  console.log(`#${number} body updated (dependency links)`)
}

const numbers = new Map()
// A real issue number becomes "#12 (S3.2)"; a dry-run placeholder shows as
// "?S3.2 (S3.2)" so the second pass is visible; not yet numbered stays "S3.2".
const ref = (d) => {
  const n = numbers.get(d)
  return typeof n === 'number' ? `#${n}` : n
}
const link = (d) => (numbers.has(d) ? `${ref(d)} (${d})` : d)
const storyBody = (epic, s) =>
  [
    `Part of **${epic.title}**. Source: \`docs/epics.md\` › ${s.id}.`,
    s.depends.length ? `**Depends on:** ${s.depends.map(link).join(', ')}` : '**Depends on:** nothing',
    '',
    s.body,
  ].join('\n')

// Pass 1: create every story, in file order. Dependencies on stories not yet
// numbered are written as plain ids for now.
const firstBodies = new Map()
for (const epic of epics) {
  for (const s of epic.stories) {
    const body = storyBody(epic, s)
    firstBodies.set(s.id, body)
    numbers.set(s.id, file(s.title, body, s.labels, s.milestone))
  }
}

// Pass 2: every story now has a number, so rewrite the bodies of the stories
// this run created wherever a dependency was still a plain id.
for (const epic of epics) {
  for (const s of epic.stories) {
    const number = numbers.get(s.id)
    if (!created.has(number)) continue
    const body = storyBody(epic, s)
    if (body !== firstBodies.get(s.id)) edit(number, s.title, body)
  }
}

for (const epic of epics) {
  const tasks = epic.stories.map((s) => `- [ ] ${ref(s.id)} ${s.title}`).join('\n')
  const milestone = epic.stories[0]?.milestone
  file(`Epic ${epic.title}`, `${epic.intro}\n\n## Stories\n${tasks}\n`, ['epic'], milestone)
}
