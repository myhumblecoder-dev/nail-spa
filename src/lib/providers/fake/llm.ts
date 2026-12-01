import type { LlmProvider } from '../types'

// Rough, but deterministic: the fake's usage rows only need to be plausible.
const tokens = (text: string) => Math.max(1, Math.ceil(text.length / 4))

/**
 * When the prompt is JSON with a `facts` list of strings (the facts-in-code
 * shape, ADR 0053), the fake "narrates" them by joining them; otherwise it
 * echoes the prompt. Either way the same input gives the same text and no
 * network is touched. `AiUsage` is written by the caller (S7.3), with model
 * `fake`.
 */
function narrate(prompt: string): string {
  try {
    const parsed: unknown = JSON.parse(prompt)
    const facts = (parsed as { facts?: unknown } | null)?.facts
    if (Array.isArray(facts) && facts.every((f) => typeof f === 'string')) return facts.join(' ')
  } catch {
    // Not JSON: fall through to echo.
  }
  return prompt.trim()
}

export const fakeLlm: LlmProvider = {
  async complete(_purpose, input) {
    const text = narrate(input.prompt)
    return {
      text,
      model: 'fake',
      inputTokens: tokens(input.system) + tokens(input.prompt),
      outputTokens: tokens(text),
    }
  },
}
