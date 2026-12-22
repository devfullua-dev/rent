/** The two versions of one compose project: an export of the old ref and the working tree. */
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const PROJECT = 'kvartplata-upgrade'
const PORTS = [3000, 3001, 3011, 3012]

export type Version = 'old' | 'new'

export interface Stack {
  compose(version: Version, ...args: string[]): Promise<string>
  address(service: string): Promise<string>
  remove(): Promise<void>
}

async function command(file: string, args: string[], cwd: string): Promise<string> {
  const { stdout } = await run(file, args, { cwd, maxBuffer: 256 * 1024 * 1024 })
  return stdout
}

async function commitOf(root: string, ref: string): Promise<string> {
  try {
    const args = ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]
    return (await command('git', args, root)).trim()
  } catch {
    throw new Error(`the git ref "${ref}" does not exist: pass one as \`pnpm upgrade-check <ref>\``)
  }
}

const isFree = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const server = createServer()
    server.once('error', () => {
      resolve(false)
    })
    server.listen(port, '127.0.0.1', () => {
      server.close(() => {
        resolve(true)
      })
    })
  })

export async function openStack(root: string, ref: string): Promise<Stack> {
  const commit = await commitOf(root, ref)
  const work = await mkdtemp(join(tmpdir(), 'kvartplata-upgrade-'))
  const old = join(work, 'old')
  await mkdir(old)
  const archive = ['-c', 'core.autocrlf=false', 'archive', '-o', join(work, 'old.tar'), commit]
  await command('git', archive, root)
  // A relative name: some builds of tar read `C:` as a remote host.
  await command('tar', ['-xf', 'old.tar', '-C', 'old'], work)
  for (const version of ['old', 'new']) {
    const images = [
      `UPGRADE_SERVER_IMAGE=kvartplata-upgrade-server:${version}`,
      `UPGRADE_WEB_IMAGE=kvartplata-upgrade-web:${version}`,
    ]
    await writeFile(join(work, `${version}.env`), `${images.join('\n')}\n`)
  }

  const compose = (version: Version, ...args: string[]): Promise<string> => {
    const source = version === 'old' ? old : root
    const files = [
      join(source, 'compose.yaml'),
      join(source, 'infra', 'compose.e2e.yaml'),
      join(root, 'infra', 'compose.upgrade.yaml'),
    ].flatMap((file) => ['-f', file])
    const env = ['--env-file', join(work, `${version}.env`)]
    return command('docker', ['compose', '-p', PROJECT, ...env, ...files, ...args], source)
  }
  const down = (): Promise<string> => compose('new', 'down', '--volumes', '--remove-orphans')

  await down()
  for (const port of PORTS) {
    if (!(await isFree(port))) throw new Error(`port ${String(port)} is taken, free it first`)
  }
  return {
    compose,
    async address(service) {
      const id = (await compose('new', 'ps', '-q', service)).trim()
      const format = '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}'
      return (await command('docker', ['inspect', '-f', format, id], root)).trim()
    },
    async remove() {
      await down()
      await rm(work, { recursive: true, force: true })
    },
  }
}
