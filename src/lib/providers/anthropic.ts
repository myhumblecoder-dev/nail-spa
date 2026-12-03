import Anthropic from '@anthropic-ai/sdk'
import type { LlmProvider } from './types'

// The only file that imports the Anthropic SDK (ADR 0056). It sends what
// ai.ts hands it and returns the text and measured tokens; the ceiling, the
// usage row, schema validation and the template fallback are all ai.ts's.

// The card summary and the briefing are a few sentences. A cap keeps one bad
// call from costing more than a handful of good ones.
const MAX_TOKENS = 512
// The card is built after the response (after()), so a slow model delays
// Yoyo's push, never a member. The SDK retries 429/5xx and timeouts itself.
const TIMEOUT_MS = 20_000
const MAX_RETRIES = 2

let client: Anthropic | null = null

function getClient(): Anthropic {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim()
  // Thrown before any request, so the caller falls back to its template.
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY is not set')
  client ??= new Anthropic({ apiKey, maxRetries: MAX_RETRIES, timeout: TIMEOUT_MS })
  return client
}

/** Tests only: forget the cached client so a new key or mock is picked up. */
export function resetAnthropicClient(): void {
  client = null
}

export const anthropicLlm: LlmProvider = {
  async complete(_purpose, input) {
    const message = await getClient().messages.create({
      model: input.model,
      max_tokens: MAX_TOKENS,
      system: input.system,
      messages: [{ role: 'user', content: input.prompt }],
      ...(input.schema ? { output_config: { format: { type: 'json_schema' as const, schema: input.schema } } } : {}),
    })
    const text = message.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('')
    return {
      text,
      model: message.model,
      inputTokens: message.usage.input_tokens,
      outputTokens: message.usage.output_tokens,
    }
  },
}
