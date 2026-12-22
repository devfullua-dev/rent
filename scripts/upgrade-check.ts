/**
 * `pnpm upgrade-check [ref]`: brings the stack of `ref` (v1.0.0) up, works on it, moves it to the
 * working tree copy by copy under requests, and checks what stage two promises. Needs Docker and
 * free ports 3000, 3001, 3011 and 3012.
 */
import { join } from 'node:path'
import { METERED, ownerOf, signInAll, SMALL } from './upgrade/actions.ts'
import { COPIES, expectStatus } from './upgrade/http.ts'
import { expectFrozen, freezeClosed, makeOldData, OPEN, receiptOf } from './upgrade/old-data.ts'
import { replaceWeb, rollOut } from './upgrade/rollout.ts'
import { openStack, type Stack } from './upgrade/stack.ts'
import { startTraffic } from './upgrade/traffic.ts'
import { verifyNewRules } from './upgrade/verify.ts'

/** What the balancer saw: a 5xx, or a request it had to send twice. */
function badLines(log: string): string[] {
  return log
    .split('\n')
    .filter((line) => /"status":5\d\d|"upstream":"[^"]*,/.test(line))
    .slice(0, 20)
}

async function check(stack: Stack): Promise<void> {
  console.log('building the old version')
  await stack.compose('old', 'build', 'setup', 'web')
  console.log('starting the old version')
  await stack.compose('old', 'up', '-d', '--wait')
  const sessions = await signInAll()
  console.log('working on the old version')
  await makeOldData(sessions)
  const frozen = await freezeClosed(sessions)
  const oldSmall = await receiptOf(sessions, SMALL, OPEN)
  console.log('building the new version')
  await stack.compose('new', 'build', 'setup', 'web')

  console.log('upgrading under requests')
  const traffic = await startTraffic(sessions, frozen, OPEN)
  try {
    await rollOut(stack, sessions, traffic, COPIES['api-1'])
  } finally {
    const { sent, problems } = await traffic.stop()
    console.log(`${String(sent)} requests answered, ${String(problems.length)} problems`)
    if (problems.length > 0) {
      process.exitCode = 1
      console.error(problems.slice(0, 40).join('\n'))
    }
  }
  const owner = ownerOf(sessions, METERED).cookie
  await replaceWeb(stack, sessions, owner)
  for (const port of Object.values(COPIES)) await expectFrozen(frozen, port)
  // Once more without the cache the old version filled.
  await stack.compose('new', 'exec', '-T', 'redis', 'redis-cli', 'flushall')
  await expectFrozen(frozen)
  await expectStatus(200, '/auth/me', { cookie: owner })
  console.log('checking the new rules')
  await verifyNewRules(sessions, oldSmall)
  await expectFrozen(frozen)

  const bad = badLines(await stack.compose('new', 'logs', '--no-log-prefix', 'balancer'))
  if (bad.length > 0) throw new Error(`the balancer log has failures:\n${bad.join('\n')}`)
}

const root = join(import.meta.dirname, '..')
const [ref = 'v1.0.0'] = process.argv.slice(2)

try {
  const stack = await openStack(root, ref)
  const interrupted = (): void => {
    void stack.remove().finally(() => process.exit(130))
  }
  process.once('SIGINT', interrupted)
  try {
    await check(stack)
  } catch (error) {
    const logs = await stack.compose('new', 'logs', '--no-color', '--tail', '40')
    console.error(logs)
    throw error
  } finally {
    await stack.remove()
  }
  if (process.exitCode === undefined) console.log('upgrade check passed')
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
}
