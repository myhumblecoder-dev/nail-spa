import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const create = vi.fn()
const ctor = vi.fn()

vi.mock('@anthropic-ai/sdk', () => ({
  default: class {
    messages = { create }
    constructor(opts: unknown) {
      ctor(opts)
    }
  },
}))

const { anthropicLlm, resetAnthropicClient } = await import('./anthropic')

const SCHEMA = { type: 'object', properties: { summary: { type: 'string' } }, required: ['summary'], additionalProperties: false }
const INPUT = { model: 'claude-haiku-5-5', system: 'Narrate only.', prompt: '{"facts":["a"]}', schema: SCHEMA }

const reply = {
  model: 'claude-haiku-5-5',
  content: [{ type: 'text', text: '{"summary":"a"}' }],
  usage: { input_tokens: 120, output_tokens: 9 },
}

beforeEach(() => {
  vi.resetAllMocks()
  resetAnthropicClient()
  vi.stubEnv('ANTHROPIC_API_KEY', 'sk-test-not-real')
  create.mockResolvedValue(reply)
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('anthropicLlm', () => {
  it('sends the model, system, the prompt as the one user turn, and the JSON schema as output format', async () => {
    await anthropicLlm.complete('card', INPUT)
    expect(create).toHaveBeenCalledTimes(1)
    const params = create.mock.calls[0][0]
    expect(params).toMatchObject({
      model: 'claude-haiku-5-5',
      system: 'Narrate only.',
      messages: [{ role: 'user', content: '{"facts":["a"]}' }],
      output_config: { format: { type: 'json_schema', schema: SCHEMA } },
    })
    expect(params.max_tokens).toBeGreaterThan(0)
    expect(params.max_tokens).toBeLessThanOrEqual(1024)
  })

  it('returns the text, the model that answered and the measured tokens', async () => {
    expect(await anthropicLlm.complete('card', INPUT)).toEqual({
      text: '{"summary":"a"}',
      model: 'claude-haiku-5-5',
      inputTokens: 120,
      outputTokens: 9,
    })
  })

  it('no schema: plain text, no output_config', async () => {
    await anthropicLlm.complete('briefing', { model: 'claude-haiku-5-5', system: 's', prompt: 'p' })
    expect(create.mock.calls[0][0].output_config).toBeUndefined()
  })

  it('joins several text blocks and ignores anything else', async () => {
    create.mockResolvedValue({
      ...reply,
      content: [
        { type: 'thinking', thinking: 'hm' },
        { type: 'text', text: '{"summary":' },
        { type: 'text', text: '"a"}' },
      ],
    })
    expect((await anthropicLlm.complete('card', INPUT)).text).toBe('{"summary":"a"}')
  })

  it('builds one client, with the key, bounded retries and a timeout', async () => {
    await anthropicLlm.complete('card', INPUT)
    await anthropicLlm.complete('card', INPUT)
    expect(ctor).toHaveBeenCalledTimes(1)
    const opts = ctor.mock.calls[0][0]
    expect(opts.apiKey).toBe('sk-test-not-real')
    expect(opts.maxRetries).toBeGreaterThanOrEqual(1)
    expect(opts.timeout).toBeGreaterThan(0)
    expect(opts.timeout).toBeLessThanOrEqual(30_000)
  })

  it('throws without ANTHROPIC_API_KEY, before any request (the caller falls back to its template)', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', '')
    await expect(anthropicLlm.complete('card', INPUT)).rejects.toThrow(/ANTHROPIC_API_KEY/)
    expect(create).not.toHaveBeenCalled()
  })

  it('lets an SDK error through for the caller to handle', async () => {
    create.mockRejectedValue(new Error('529 overloaded'))
    await expect(anthropicLlm.complete('card', INPUT)).rejects.toThrow('529 overloaded')
  })
})

describe('the SDK seam (ADR 0056)', () => {
  it('no file in src but this provider imports @anthropic-ai/sdk', () => {
    const src = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
    const files = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter((f) => /\.(ts|tsx|mts|js|mjs)$/.test(f))
      .map((f) => join(src, f))
    const importers = files
      .filter((f) => /from\s+['"]@anthropic-ai\/sdk|import\(\s*['"]@anthropic-ai\/sdk|require\(\s*['"]@anthropic-ai\/sdk/.test(readFileSync(f, 'utf8')))
      .map((f) => relative(src, f))
      // This test mocks the module by name; that is not an import.
      .filter((f) => f !== join('lib', 'providers', 'anthropic.test.ts'))
    expect(importers).toEqual([join('lib', 'providers', 'anthropic.ts')])
  })
})
