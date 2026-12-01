// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { EventEmitter } from 'node:events'

const spawn = vi.fn()
vi.mock('node:child_process', () => ({ spawn: (...args: unknown[]) => spawn(...args) }))

import { simctlPush } from './simctl'

function fakeChild(exitCode: number, stderr = '') {
  const child = Object.assign(new EventEmitter(), {
    stdin: { end: vi.fn() },
    stderr: new EventEmitter(),
  })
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
    const child = Object.assign(new EventEmitter(), { stdin: { end: vi.fn() }, stderr: new EventEmitter() })
    spawn.mockReturnValue(child)
    setTimeout(() => child.emit('error', new Error('spawn xcrun ENOENT')), 0)

    await expect(simctlPush('dev.myhumblecoder.nailspa', {})).rejects.toThrow('ENOENT')
  })
})
