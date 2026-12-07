import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

// There is no model (ADR 0111): the request card summary and the evening
// briefing are templates over facts computed in code, and nothing is sent to
// an AI provider. These checks keep it that way: a model SDK, a narration
// call or an AiUsage write coming back fails here, not in App Review.

const ROOT = join(__dirname, '..', '..')
const SELF = relative(ROOT, __filename)

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (name === 'node_modules' || name.startsWith('.')) return []
    if (statSync(path).isDirectory()) return sourceFiles(path)
    return /\.(ts|tsx|mjs|js|cjs)$/.test(name) ? [path] : []
  })
}

const files = ['src', 'scripts', 'prisma']
  .flatMap((dir) => sourceFiles(join(ROOT, dir)))
  .concat([join(ROOT, 'eslint.config.mjs')])
  .filter((f) => relative(ROOT, f) !== SELF)

/** Model SDKs, by package name; built from parts so this file never matches itself. */
const SDKS = ['@anthropic-ai', 'openai', '@google/generative-ai', '@google/genai', '@ai-sdk', '@mistralai', 'cohere-ai']
const IMPORT_OF = (pkg: string) =>
  new RegExp(`(from|import\\(|require\\()\\s*['"]${pkg.replace(/[/.]/g, '\\$&')}(/[^'"]*)?['"]`)

const offenders = (pattern: RegExp) => files.filter((f) => pattern.test(readFileSync(f, 'utf8'))).map((f) => relative(ROOT, f))

describe('there is no model (ADR 0111)', () => {
  it('no module imports a model SDK', () => {
    for (const sdk of SDKS) expect(offenders(IMPORT_OF(sdk)), sdk).toEqual([])
  })

  it('no model SDK is a dependency', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as Record<string, Record<string, string>>
    const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })
    expect(deps.filter((d) => SDKS.some((sdk) => d === sdk || d.startsWith(`${sdk}/`)) || d === 'ai')).toEqual([])
  })

  it('nothing calls a narration function or an LLM provider, or imports the old AI module', () => {
    expect(offenders(/\b(writeCardSummary|writeBriefing|narrate)\s*\(/)).toEqual([])
    expect(offenders(/\.llm\b|LlmProvider|from\s+['"]@\/lib\/ai['"]/)).toEqual([])
  })

  it('nothing writes AiUsage (the table stays, unused)', () => {
    expect(offenders(/aiUsage\s*\.\s*(create|createMany|upsert|update)/)).toEqual([])
  })

  it('the AI module, the Anthropic provider, its fake and the AI spend route are gone', () => {
    for (const path of [
      'src/lib/ai.ts',
      'src/lib/providers/anthropic.ts',
      'src/lib/providers/fake/llm.ts',
      'src/app/api/v1/owner/ai-usage/route.ts',
    ]) {
      expect(existsSync(join(ROOT, path)), path).toBe(false)
    }
  })

  it('.env.example asks for no model key, model, provider or spend ceiling', () => {
    const env = readFileSync(join(ROOT, '.env.example'), 'utf8')
    for (const name of ['ANTHROPIC_API_KEY', 'LLM_MODEL', 'LLM_PROVIDER', 'AI_MONTHLY_CEILING_USD']) {
      expect(env, name).not.toContain(name)
    }
  })
})
