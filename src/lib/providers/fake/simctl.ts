import { spawn } from 'node:child_process'

/**
 * Delivers a push payload to the booted iOS Simulator, so a fake push shows a
 * real banner and a tap exercises the app's routing (ADR 0057).
 *
 * Its own module so tests mock this one function instead of child_process.
 * The payload goes in on stdin (`-`), which avoids a temp file.
 */
export function simctlPush(bundleId: string, payload: object): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('xcrun', ['simctl', 'push', 'booted', bundleId, '-'], {
      stdio: ['pipe', 'ignore', 'pipe'],
    })

    let stderr = ''
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString()
    })
    child.on('error', reject)
    child.on('close', (code: number | null) => {
      if (code === 0) resolve()
      else reject(new Error(`simctl push exited ${code}: ${stderr.trim()}`))
    })

    child.stdin?.end(JSON.stringify(payload))
  })
}
