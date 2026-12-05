// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { ESLint } from 'eslint'
import { fileURLToPath } from 'node:url'

// The provider seam (ADR 0056) is only as strong as the lint rules behind it:
// this proves they bite outside src/lib/providers/** and push.ts, and stay
// quiet inside them.
const eslint = new ESLint({ cwd: fileURLToPath(new URL('.', import.meta.url)) })

const BOUNDARY_RULES = new Set(['no-restricted-imports', 'no-restricted-syntax'])

async function boundaryErrors(code: string, filePath: string) {
  const [result] = await eslint.lintText(code, { filePath })
  // A snippet that doesn't parse would report no boundary errors and pass
  // vacuously; fail loudly instead.
  const fatal = result.messages.filter((m) => m.fatal)
  if (fatal.length) throw new Error(`snippet did not parse: ${fatal[0].message}`)
  return result.messages.filter((m) => m.ruleId && BOUNDARY_RULES.has(m.ruleId))
}

const SDK_IMPORTS = [
  "import { connect } from 'node:http2'\nvoid connect\n",
  "import { connect } from 'http2'\nvoid connect\n",
]

const SDK_REQUIRES_AND_DYNAMIC_IMPORTS = [
  "const h = require('node:http2')\nvoid h\n",
  "const h = require('http2')\nvoid h\n",
  "export const load = () => import('node:http2')\n",
  "export const load = () => import('http2')\n",
]

const PUSH_IMPORTS = [
  "import { sendPushNotification } from '@/lib/push'\nvoid sendPushNotification\n",
  "import { sendPushNotification } from './push'\nvoid sendPushNotification\n",
  "import { sendPushNotification } from '../lib/push'\nvoid sendPushNotification\n",
  "export const load = () => import('@/lib/push')\n",
]

const OUTSIDE = ['src/lib/notify.ts', 'src/app/api/v1/cron/tick/route.ts']

// Email (ADR 0114): Resend is reached with fetch, so there is no SDK import to
// ban; what stays inside the seam is the real sender, Resend's URL and any
// Resend SDK someone might add later. The host is assembled here so this
// file doesn't itself hold the string the rule bans.
const RESEND_HOST = ['api', 'resend', 'com'].join('.')
const EMAIL_LEAKS = [
  "import { resendEmail } from '@/lib/providers/resend'\nvoid resendEmail\n",
  "import { resendEmail } from './providers/resend'\nvoid resendEmail\n",
  "import { Resend } from 'resend'\nvoid Resend\n",
  "export const load = () => import('@/lib/providers/resend')\n",
  "import { resendEmail } from '@/lib/providers/resend.ts'\nvoid resendEmail\n",
  "import { resendEmail } from './providers/resend.js'\nvoid resendEmail\n",
  "export const load = () => import('@/lib/providers/resend.js')\n",
  `export const go = () => fetch('https://${RESEND_HOST}/emails', { method: 'POST' })\n`,
  `const base = '${RESEND_HOST}'\nexport const go = () => fetch(\`https://\${base}/emails\`)\n`,
  `export const go = () => fetch(\`https://${RESEND_HOST}/emails\`)\n`,
]

describe('eslint provider boundary', () => {
  it.each([...SDK_IMPORTS, ...SDK_REQUIRES_AND_DYNAMIC_IMPORTS, ...PUSH_IMPORTS])(
    'rejects %j outside the providers',
    async (code) => {
      for (const filePath of OUTSIDE) expect(await boundaryErrors(code, filePath)).toHaveLength(1)
    },
    60_000
  )

  it.each(['src/lib/providers/real.ts', 'src/lib/providers/fake/push.ts', 'src/lib/push.ts'])(
    'allows the SDKs in %s',
    async (filePath) => {
      for (const code of [...SDK_IMPORTS, ...SDK_REQUIRES_AND_DYNAMIC_IMPORTS]) {
        expect(await boundaryErrors(code, filePath)).toEqual([])
      }
    },
    60_000
  )

  it.each(['src/lib/providers/apns.ts', 'src/lib/providers/fake/push.test.ts'])(
    'allows the APNs sender in %s',
    async (filePath) => {
      expect(await boundaryErrors(PUSH_IMPORTS[0], filePath)).toEqual([])
    },
    60_000
  )

  it('lets push.test.ts import ./push but still not the SDKs', async () => {
    expect(await boundaryErrors(PUSH_IMPORTS[1], 'src/lib/push.test.ts')).toEqual([])
    expect(await boundaryErrors(SDK_IMPORTS[0], 'src/lib/push.test.ts')).toHaveLength(1)
    expect(await boundaryErrors(SDK_REQUIRES_AND_DYNAMIC_IMPORTS[0], 'src/lib/push.test.ts')).toHaveLength(1)
  }, 60_000)

  it.each(EMAIL_LEAKS)(
    'keeps email inside the providers: rejects %j outside them',
    async (code) => {
      for (const filePath of [...OUTSIDE, 'src/lib/reports.ts', 'src/lib/email.ts']) {
        expect(await boundaryErrors(code, filePath)).toHaveLength(1)
      }
    },
    60_000
  )

  it.each(EMAIL_LEAKS)(
    'allows %j inside src/lib/providers',
    async (code) => {
      for (const filePath of ['src/lib/providers/resend.ts', 'src/lib/providers/index.ts']) {
        expect(await boundaryErrors(code, filePath)).toEqual([])
      }
    },
    60_000
  )

  it('leaves unrelated requires and dynamic imports alone', async () => {
    const code = "const fs = require('node:fs')\nvoid fs\nexport const load = () => import('zod')\n"
    expect(await boundaryErrors(code, 'src/lib/notify.ts')).toEqual([])
  }, 60_000)
})
