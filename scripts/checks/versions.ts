export interface Manifest {
  path: string
  json: Record<string, unknown>
}

const EXACT = /^(workspace:)?\d+\.\d+\.\d+(-[\w.]+)?$/
const FORBIDDEN =
  /^(prisma|@prisma\/.+|typeorm|@nestjs\/typeorm|axios|moment|moment-timezone|lodash([.-].+)?|@types\/lodash.*|decimal\.js(-light)?|big\.js|class-validator|class-transformer|redux|@reduxjs\/.+|react-redux|zustand|react-query|@tanstack\/(react-)?query.*|swr)$/
const FOREIGN_LOCKFILES = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|bun\.lockb?)$/
const SECTIONS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']

export function checkVersions(manifests: Manifest[], files: string[]): string[] {
  const problems: string[] = []
  for (const { path, json } of manifests) {
    for (const section of SECTIONS) {
      for (const [name, version] of Object.entries(json[section] ?? {})) {
        if (FORBIDDEN.test(name)) problems.push(`${path}: forbidden dependency ${name}`)
        if (!EXACT.test(String(version))) {
          problems.push(`${path}: ${name} has an inexact version "${String(version)}"`)
        }
      }
    }
    if (path === 'package.json' && !(json.packageManager && json.engines)) {
      problems.push(`${path}: packageManager and engines are required`)
    }
  }
  const lockfiles = files.filter((file) => file.endsWith('pnpm-lock.yaml'))
  if (lockfiles.length !== 1 || lockfiles[0] !== 'pnpm-lock.yaml') {
    problems.push('there must be exactly one lockfile, pnpm-lock.yaml in the root')
  }
  for (const file of files.filter((name) => FOREIGN_LOCKFILES.test(name))) {
    problems.push(`${file}: second lockfile`)
  }
  return problems
}
