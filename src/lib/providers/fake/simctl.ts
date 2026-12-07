import { spawn } from 'node:child_process'

/** Long enough for a cold Simulator; short enough that a hung simctl can't stall a send. */
export const SIMCTL_TIMEOUT_MS = 5000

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

    let settled = false
    const settle = (error?: Error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (error) reject(error)
      else resolve()
    }

    const timer = setTimeout(() => {
      child.kill()
      settle(new Error(`simctl push timed out after ${SIMCTL_TIMEOUT_MS} ms`))
    }, SIMCTL_TIMEOUT_MS)

    let stderr = ''
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString()
    })
    child.on('error', (error: Error) => settle(error))
    child.on('close', (code: number | null) => {
      settle(code === 0 ? undefined : new Error(`simctl push exited ${code}: ${stderr.trim()}`))
    })
    // If simctl exits before reading the payload, the write fails with EPIPE.
    // Unhandled, that 'error' would be an uncaught exception in the dev
    // server; handled, it is just a failed push (the caller logs and moves on).
    child.stdin?.on('error', (error: Error) => settle(error))

    child.stdin?.end(JSON.stringify(payload))
  })
}
