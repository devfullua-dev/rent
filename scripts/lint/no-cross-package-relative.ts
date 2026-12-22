import { dirname, relative, resolve, sep } from 'node:path'
import type { Rule } from 'eslint'

function packageOf(root: string, file: string): string {
  const [top, name] = relative(root, file).split(sep)
  return (top === 'apps' || top === 'packages') && name !== undefined ? `${top}/${name}` : '.'
}

/** Packages reach each other by name only, so that the boundary rules can see the import. */
export const noCrossPackageRelative: Rule.RuleModule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: { cross: 'Relative import leaves the package; import it by package name.' },
  },
  create(context) {
    const check = (node: { source?: unknown }): void => {
      const source = node.source as { type?: string; value?: unknown } | null | undefined
      if (source?.type !== 'Literal' || typeof source.value !== 'string') return
      if (!source.value.startsWith('.')) return
      const target = resolve(dirname(context.filename), source.value)
      if (packageOf(context.cwd, target) !== packageOf(context.cwd, context.filename)) {
        context.report({ node: node as Rule.Node, messageId: 'cross' })
      }
    }
    return {
      ImportDeclaration: check,
      ExportNamedDeclaration: check,
      ExportAllDeclaration: check,
      ImportExpression: check,
    }
  },
}
