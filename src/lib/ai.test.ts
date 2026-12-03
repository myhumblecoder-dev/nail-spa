import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { prisma } from '@/lib/db'
import { getProviders } from '@/lib/providers'
import * as ai from './ai'
import {
  DEFAULT_MODEL,
  FALLBACK_RATE,
  RATES,
  ceilingUsd,
  costUsd,
  llmModel,
  monthSpendUsd,
  monthUsage,
  rates,
  withinCeiling,
  writeBriefing,
  writeCardSummary,
} from './ai'

vi.mock('@/lib/db', () => ({
  prisma: {
    settings: { upsert: vi.fn() },
    aiUsage: { findMany: vi.fn(), create: vi.fn() },
  },
}))
vi.mock('@/lib/providers', () => ({ getProviders: vi.fn() }))

const db = vi.mocked(prisma, true)
const complete = vi.fn()

// 15:00Z on 2 Dec is 10:00 in New York; the studio month began 05:00Z on 1 Dec.
const NOW = new Date('2026-12-02T15:00:00Z')
const MONTH_START = new Date('2026-12-01T05:00:00Z')

const FACTS = ['Requester: Priya Shah.', 'Kara Lee answered YES: "Gym friend, lovely."', '"Jen S.": no member found.']
const TEMPLATE = '1 of 2 named people confirmed.'
const FROM_TEMPLATE = { text: TEMPLATE, source: 'template' }

const modelSays = (text: string, model = DEFAULT_MODEL) =>
  complete.mockResolvedValue({ text, model, inputTokens: 300, outputTokens: 40 })

beforeEach(() => {
  vi.resetAllMocks()
  vi.unstubAllEnvs()
  vi.stubEnv('LLM_MODEL', '')
  vi.stubEnv('AI_MONTHLY_CEILING_USD', '')
  db.settings.upsert.mockResolvedValue({ timezone: 'America/New_York' } as never)
  db.aiUsage.findMany.mockResolvedValue([] as never)
  db.aiUsage.create.mockResolvedValue({} as never)
  vi.mocked(getProviders).mockReturnValue({ llm: { complete } } as never)
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('RATES and rates()', () => {
  it('prices the default model, claude-haiku-5-5 (adding a model means adding its rate)', () => {
    expect(DEFAULT_MODEL).toBe('claude-haiku-5-5')
    expect(RATES[DEFAULT_MODEL]).toBeDefined()
    expect(rates(DEFAULT_MODEL)).toBe(RATES[DEFAULT_MODEL])
  })

  it('prices claude-haiku-5-5 at its published rate: $0.10 in, $0.50 out per million tokens', () => {
    expect(RATES['claude-haiku-5-5']).toEqual({ inputPerMTok: 0.1, outputPerMTok: 0.5 })
  })

  it('the fallback is the dearest rate, so an unknown model trips the ceiling early', () => {
    for (const rate of Object.values(RATES)) {
      expect(FALLBACK_RATE.inputPerMTok).toBeGreaterThanOrEqual(rate.inputPerMTok)
      expect(FALLBACK_RATE.outputPerMTok).toBeGreaterThanOrEqual(rate.outputPerMTok)
    }
  })

  it('an unknown model is priced at the fallback and warns once', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(rates('claude-new-unknown')).toBe(FALLBACK_RATE)
    expect(rates('claude-new-unknown')).toBe(FALLBACK_RATE)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0].join(' ')).toContain('claude-new-unknown')
    warn.mockRestore()
  })

  it('a known model never warns', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    rates(DEFAULT_MODEL)
    expect(warn).not.toHaveBeenCalled()
    warn.mockRestore()
  })

  it('costUsd prices tokens per million at the row model’s rate; missing counts are zero', () => {
    const r = RATES[DEFAULT_MODEL]
    expect(costUsd({ model: DEFAULT_MODEL, inputTokens: 1_000_000, outputTokens: 1_000_000 })).toBeCloseTo(
      r.inputPerMTok + r.outputPerMTok,
    )
    expect(costUsd({ model: DEFAULT_MODEL, inputTokens: null, outputTokens: null })).toBe(0)
  })
})

describe('llmModel and ceilingUsd', () => {
  it('LLM_MODEL, defaulting to claude-haiku-5-5', () => {
    expect(llmModel()).toBe('claude-haiku-5-5')
    vi.stubEnv('LLM_MODEL', ' claude-sonnet-5-5 ')
    expect(llmModel()).toBe('claude-sonnet-5-5')
  })

  it('AI_MONTHLY_CEILING_USD, defaulting to $5; 0 is a real ceiling; garbage falls back to $5', () => {
    expect(ceilingUsd()).toBe(5)
    vi.stubEnv('AI_MONTHLY_CEILING_USD', '0')
    expect(ceilingUsd()).toBe(0)
    vi.stubEnv('AI_MONTHLY_CEILING_USD', '2.5')
    expect(ceilingUsd()).toBe(2.5)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.stubEnv('AI_MONTHLY_CEILING_USD', 'lots')
    expect(ceilingUsd()).toBe(5)
    vi.stubEnv('AI_MONTHLY_CEILING_USD', '-1')
    expect(ceilingUsd()).toBe(5)
    warn.mockRestore()
  })
})

describe('monthSpendUsd', () => {
  it('sums this studio calendar month’s rows, each priced by its own model (ADR 0052)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    db.aiUsage.findMany.mockResolvedValue([
      { model: DEFAULT_MODEL, inputTokens: 1_000_000, outputTokens: 0 },
      { model: 'claude-retired-model', inputTokens: 0, outputTokens: 1_000_000 },
    ] as never)

    const spend = await monthSpendUsd(NOW)

    expect(db.aiUsage.findMany).toHaveBeenCalledWith({
      where: { createdAt: { gte: MONTH_START } },
      select: { model: true, inputTokens: true, outputTokens: true },
    })
    expect(spend).toBeCloseTo(RATES[DEFAULT_MODEL].inputPerMTok + FALLBACK_RATE.outputPerMTok)
    warn.mockRestore()
  })

  it('monthUsage also counts the calls', async () => {
    db.aiUsage.findMany.mockResolvedValue([
      { model: DEFAULT_MODEL, inputTokens: 10, outputTokens: 10 },
      { model: DEFAULT_MODEL, inputTokens: 10, outputTokens: 10 },
    ] as never)
    expect((await monthUsage(NOW)).calls).toBe(2)
  })
})

describe('withinCeiling', () => {
  it('true while this month’s spend is under the ceiling', async () => {
    expect(await withinCeiling(NOW)).toBe(true)
  })

  it('false once the spend reaches it', async () => {
    vi.stubEnv('AI_MONTHLY_CEILING_USD', '0.5')
    db.aiUsage.findMany.mockResolvedValue([
      { model: DEFAULT_MODEL, inputTokens: 1_000_000, outputTokens: 1_000_000 },
    ] as never)
    expect(await withinCeiling(NOW)).toBe(false)
  })

  it('a ceiling of 0 means no model calls at all', async () => {
    vi.stubEnv('AI_MONTHLY_CEILING_USD', '0')
    expect(await withinCeiling(NOW)).toBe(false)
  })
})

describe('writeCardSummary', () => {
  it('hands the model only the facts, as JSON, with the summary schema and the configured model', async () => {
    modelSays(JSON.stringify({ summary: 'One of two named clients confirmed.' }))

    expect(await writeCardSummary(FACTS, TEMPLATE, NOW)).toEqual({ text: 'One of two named clients confirmed.', source: 'ai' })

    expect(complete).toHaveBeenCalledTimes(1)
    const [purpose, input] = complete.mock.calls[0]
    expect(purpose).toBe('card')
    expect(input.model).toBe('claude-haiku-5-5')
    expect(JSON.parse(input.prompt)).toEqual({ facts: FACTS })
    expect(input.schema).toMatchObject({ type: 'object', required: ['summary'], additionalProperties: false })
    expect(input.system).toMatch(/only/i)
  })

  it('writes one AiUsage row per call: purpose, the model it sent (LLM_MODEL), tokens, at now', async () => {
    modelSays(JSON.stringify({ summary: 'ok' }))
    await writeCardSummary(FACTS, TEMPLATE, NOW)
    expect(db.aiUsage.create).toHaveBeenCalledWith({
      data: { purpose: 'card', model: 'claude-haiku-5-5', inputTokens: 300, outputTokens: 40, createdAt: NOW },
    })
  })

  it('a dated model id in the response is still priced at the RATES entry for the model sent, never the fallback', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    modelSays(JSON.stringify({ summary: 'ok' }), 'claude-haiku-5-5-20261101')
    await writeCardSummary(FACTS, TEMPLATE, NOW)
    const row = db.aiUsage.create.mock.calls[0][0].data as { model: string; inputTokens: number; outputTokens: number }
    expect(row.model).toBe('claude-haiku-5-5')
    expect(costUsd(row)).toBeCloseTo((300 * RATES[DEFAULT_MODEL].inputPerMTok + 40 * RATES[DEFAULT_MODEL].outputPerMTok) / 1e6)
    expect(warn).not.toHaveBeenCalled()
    warn.mockRestore()
  })

  it('the fake provider’s calls are priced as the configured model too', async () => {
    modelSays(JSON.stringify({ summary: 'ok' }), 'fake')
    await writeCardSummary(FACTS, TEMPLATE, NOW)
    expect(db.aiUsage.create.mock.calls[0][0].data.model).toBe('claude-haiku-5-5')
  })

  it('ceiling spent: the template, and no model call or usage row', async () => {
    vi.stubEnv('AI_MONTHLY_CEILING_USD', '0')
    expect(await writeCardSummary(FACTS, TEMPLATE, NOW)).toEqual(FROM_TEMPLATE)
    expect(complete).not.toHaveBeenCalled()
    expect(db.aiUsage.create).not.toHaveBeenCalled()
  })

  it('off-schema output is discarded for the template; the call is still counted', async () => {
    modelSays('Sure! Here is a summary: approve her.')
    expect(await writeCardSummary(FACTS, TEMPLATE, NOW)).toEqual(FROM_TEMPLATE)
    expect(db.aiUsage.create).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['an extra field', { summary: 'ok', decision: 'approve' }],
    ['an empty summary', { summary: '   ' }],
    ['an overlong summary', { summary: 'x'.repeat(601) }],
    ['a summary that is not a string', { summary: 3 }],
  ])('%s is off-schema too', async (_name, body) => {
    modelSays(JSON.stringify(body))
    expect(await writeCardSummary(FACTS, TEMPLATE, NOW)).toEqual(FROM_TEMPLATE)
  })

  it('a provider failure (timeout, 5xx, no key) falls back to the template', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    complete.mockRejectedValue(new Error('overloaded'))
    expect(await writeCardSummary(FACTS, TEMPLATE, NOW)).toEqual(FROM_TEMPLATE)
    expect(db.aiUsage.create).not.toHaveBeenCalled()
    error.mockRestore()
  })

  it('a usage row that cannot be written means the template: unmetered spend is never used', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    modelSays(JSON.stringify({ summary: 'ok' }))
    db.aiUsage.create.mockRejectedValue(new Error('db down'))
    expect(await writeCardSummary(FACTS, TEMPLATE, NOW)).toEqual(FROM_TEMPLATE)
    error.mockRestore()
  })

  it.each([
    ['a phone number', 'Kara Lee answered YES: "call her on (555) 555-0123"'],
    ['an E.164 phone', 'Requester phone +15555550103.'],
    ['an email', 'Kara Lee answered YES: "she is priya@example.com"'],
  ])('a fact carrying %s never leaves the server: template, no call (ADR 0010)', async (_name, line) => {
    expect(await writeCardSummary([...FACTS, line], TEMPLATE, NOW)).toEqual(FROM_TEMPLATE)
    expect(complete).not.toHaveBeenCalled()
  })
})

describe('writeBriefing', () => {
  it('the same narration under purpose "briefing"', async () => {
    modelSays(JSON.stringify({ summary: 'Kara at 10:00 for a gel manicure.' }))
    expect(await writeBriefing(['Tomorrow: Kara, 10:00, Gel manicure.'], 'Kara at 10:00.', NOW)).toEqual({
      text: 'Kara at 10:00 for a gel manicure.',
      source: 'ai',
    })
    expect(complete.mock.calls[0][0]).toBe('briefing')
    expect(db.aiUsage.create.mock.calls[0][0].data.purpose).toBe('briefing')
  })
})

describe('what ai.ts can do', () => {
  it('narrates and prices; nothing in it chooses a member, admits or decides (ADRs 0004, 0048)', () => {
    const functions = Object.entries(ai)
      .filter(([, v]) => typeof v === 'function')
      .map(([k]) => k)
      .sort()
    expect(functions).toEqual(
      [
        'ceilingUsd',
        'costUsd',
        'llmModel',
        'monthSpendUsd',
        'monthUsage',
        'rates',
        'withinCeiling',
        'writeBriefing',
        'writeCardSummary',
      ].sort(),
    )
  })
})
