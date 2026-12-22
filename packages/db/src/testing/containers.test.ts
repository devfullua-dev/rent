import { describe, expect, it } from 'vitest'
import { onSlowPorts } from './containers.ts'

const slow = new Error('Timed out after 30000ms while waiting for container ports to be bound to the host')

const failing = (error: Error, times: number) => {
  let calls = 0
  return () => {
    calls += 1
    return calls > times ? Promise.resolve(calls) : Promise.reject(error)
  }
}

describe('starting a test container', () => {
  it('tries again when Docker was slow to bind the ports, but not for ever', async () => {
    await expect(onSlowPorts(failing(slow, 2))).resolves.toBe(3)
    await expect(onSlowPorts(failing(slow, 3))).rejects.toBe(slow)
  })

  it('reports any other failure at once', async () => {
    const other = new Error('no Docker')
    const start = failing(other, 1)
    await expect(onSlowPorts(start)).rejects.toBe(other)
    await expect(start()).resolves.toBe(2)
  })
})
