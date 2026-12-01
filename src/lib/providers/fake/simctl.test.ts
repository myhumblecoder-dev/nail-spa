// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { EventEmitter } from 'node:events'

const spawn = vi.fn()
vi.mock('node:child_process', () => ({ spawn: (...args: unknown[]) => spawn(...args) }))

import { simctlPush, SIMCTL_TIMEOUT_MS } from './simctl'

// stdin is a real EventEmitter: emitting 'error' on one with no listener
// throws, exactly like an unhandled EPIPE on a real pipe.
function silentChild() {
  return Object.assign(new EventEmitter(), {
    stdin: Object.assign(new EventEmitter(), { end: vi.fn() }),
    stderr: new EventEmitter(),
    kill: vi.fn(),
  })
}

function fakeChild(exitCode: number, stderr = '') {
  const child = silentChild()
  setTimeout(() => {
    if (stderr) child.stderr.emit('data', Buffer.from(stderr))
    child.emit('close', exitCode)
  }, 0)
  return child
}

beforeEach(() => spawn.mockReset())

describe('simctlPush', () => {
  it('runs `xcrun simctl push booted <bundle> -` with the payload on stdin', async () => {
    const child = fakeChild(0)
    spawn.mockReturnValue(child)
    const payload = { aps: { alert: { title: 't', body: 'b' } }, route: '/messages' }

    await simctlPush('dev.myhumblecoder.nailspa', payload)

    expect(spawn).toHaveBeenCalledWith(
      'xcrun',
      ['simctl', 'push', 'booted', 'dev.myhumblecoder.nailspa', '-'],
      expect.anything()
    )
    expect(child.stdin.end).toHaveBeenCalledWith(JSON.stringify(payload))
  })

  it("rejects with simctl's stderr on failure", async () => {
    spawn.mockReturnValue(fakeChild(149, 'No devices are booted.'))

    await expect(simctlPush('dev.myhumblecoder.nailspa', {})).rejects.toThrow('No devices are booted.')
  })

  it('rejects when xcrun cannot be started (not a Mac)', async () => {
    const child = silentChild()
    spawn.mockReturnValue(child)
    setTimeout(() => child.emit('error', new Error('spawn xcrun ENOENT')), 0)

    await expect(simctlPush('dev.myhumblecoder.nailspa', {})).rejects.toThrow('ENOENT')
  })

  it('turns an EPIPE on stdin into a rejection, not an uncaught exception', async () => {
    const child = silentChild()
    spawn.mockReturnValue(child)
    setTimeout(() => {
      // simctl exits early (e.g. bad bundle id) and the payload write hits a closed pipe.
      child.stdin.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }))
      child.emit('close', 1)
    }, 0)

    await expect(simctlPush('dev.myhumblecoder.nailspa', {})).rejects.toThrow(/EPIPE|exited 1/)
  })

  it(`kills a simctl that hangs, after ${SIMCTL_TIMEOUT_MS} ms`, async () => {
    vi.useFakeTimers()
    try {
      const child = silentChild()
      spawn.mockReturnValue(child)

      const pending = simctlPush('dev.myhumblecoder.nailspa', {})
      const assertion = expect(pending).rejects.toThrow(/timed out/)
      await vi.advanceTimersByTimeAsync(SIMCTL_TIMEOUT_MS - 1)
      expect(child.kill).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)

      expect(child.kill).toHaveBeenCalled()
      await assertion
    } finally {
      vi.useRealTimers()
    }
  })

  it('clears the kill timer once simctl exits', async () => {
    vi.useFakeTimers()
    try {
      const child = silentChild()
      spawn.mockReturnValue(child)

      const pending = simctlPush('dev.myhumblecoder.nailspa', {})
      child.emit('close', 0)
      await pending
      await vi.advanceTimersByTimeAsync(SIMCTL_TIMEOUT_MS * 2)

      expect(child.kill).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })
})
