// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { ESLint } from 'eslint'
import { fileURLToPath } from 'node:url'

// The provider seam (ADR 0056) is only as strong as the lint rule behind it:
// this proves the rule bites outside src/lib/providers/** and push.ts, and
// stays quiet inside them.
const eslint = new ESLint({ cwd: fileURLToPath(new URL('.', import.meta.url)) })

async function restrictedImportErrors(code: string, filePath: string) {
  const [result] = await eslint.lintText(code, { filePath })
  return result.messages.filter((m) => m.ruleId === 'no-restricted-imports')
}

describe('eslint provider boundary', () => {
  it.each([
    "import twilio from 'twilio'\nvoid twilio\n",
    "import Anthropic from '@anthropic-ai/sdk'\nvoid Anthropic\n",
    "import type { Message } from '@anthropic-ai/sdk/resources'\nexport type M = Message\n",
    "import { connect } from 'node:http2'\nvoid connect\n",
    "import { connect } from 'http2'\nvoid connect\n",
  ])('rejects %j outside the providers', async (code) => {
    expect(await restrictedImportErrors(code, 'src/lib/notify.ts')).toHaveLength(1)
    expect(await restrictedImportErrors(code, 'src/app/api/v1/cron/tick/route.ts')).toHaveLength(1)
  }, 60_000)

  it.each(['src/lib/providers/twilio.ts', 'src/lib/providers/fake/push.ts', 'src/lib/push.ts'])(
    'allows them in %s',
    async (filePath) => {
      const code =
        "import twilio from 'twilio'\nimport Anthropic from '@anthropic-ai/sdk'\nimport { connect } from 'node:http2'\nvoid twilio; void Anthropic; void connect\n"
      expect(await restrictedImportErrors(code, filePath)).toEqual([])
    },
    60_000
  )
})
