import { describe, it, expect } from 'vitest'
import { fakeLlm } from './llm'

describe('fake llm', () => {
  it('narrates the facts it was handed, deterministically, as model "fake"', async () => {
    const input = {
      model: 'claude-haiku-5-5',
      system: 'You summarise vouches.',
      prompt: JSON.stringify({ facts: ['Kara Lee confirmed.', 'Jen S.: no member found.'] }),
    }

    const first = await fakeLlm.complete('request_summary', input)
    const second = await fakeLlm.complete('request_summary', input)

    expect(first).toEqual(second)
    expect(first.text).toBe('Kara Lee confirmed. Jen S.: no member found.')
    expect(first.model).toBe('fake')
    expect(first.inputTokens).toBeGreaterThan(0)
    expect(first.outputTokens).toBeGreaterThan(0)
  })

  it('answers a structured request as {"summary"} JSON, so the caller’s schema check passes', async () => {
    const result = await fakeLlm.complete('card', {
      model: 'claude-haiku-5-5',
      system: 's',
      prompt: JSON.stringify({ facts: ['Kara Lee confirmed.', 'Jen S.: no member found.'] }),
      schema: { type: 'object' },
    })
    expect(JSON.parse(result.text)).toEqual({ summary: 'Kara Lee confirmed. Jen S.: no member found.' })
    expect(result.model).toBe('fake')
  })

  it('echoes a plain prompt when it has no facts list', async () => {
    const result = await fakeLlm.complete('briefing', { model: 'claude-haiku-5-5', system: 's', prompt: 'Two visits tomorrow.' })
    expect(result.text).toBe('Two visits tomorrow.')
  })

  it('makes no network call', async () => {
    const fetchSpy = globalThis.fetch
    let called = false
    globalThis.fetch = (async () => {
      called = true
      throw new Error('network')
    }) as typeof fetch
    try {
      await fakeLlm.complete('briefing', { model: 'claude-haiku-5-5', system: 's', prompt: 'x' })
    } finally {
      globalThis.fetch = fetchSpy
    }
    expect(called).toBe(false)
  })
})
