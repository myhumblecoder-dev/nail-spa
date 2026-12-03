import type { LlmProvider } from '../types'

// Rough, but deterministic: the fake's usage rows only need to be plausible.
const tokens = (text: string) => Math.max(1, Math.ceil(text.length / 4))

/**
 * When the prompt is JSON with a `facts` list of strings (the facts-in-code
 * shape, ADR 0053), the fake "narrates" them by joining them; otherwise it
 * echoes the prompt. Either way the same input gives the same text and no
 * network is touched. It answers as model `fake`, but ai.ts records and
 * prices usage as the model it sent (LLM_MODEL), as with the real API.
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
    // A structured request gets the one shape ai.ts asks for, `{summary}`, so
    // the local card shows this narration rather than the template.
    const narration = narrate(input.prompt)
    const text = input.schema ? JSON.stringify({ summary: narration }) : narration
    return {
      text,
      model: 'fake',
      inputTokens: tokens(input.system) + tokens(input.prompt),
      outputTokens: tokens(text),
    }
  },
}
