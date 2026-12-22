import type { Rule } from 'eslint'

/** Attributes, and properties of our components, whose value is read by a person. */
const TEXT_ATTRIBUTES = new Set([
  'alt',
  'aria-description',
  'aria-label',
  'aria-placeholder',
  'aria-roledescription',
  'aria-valuetext',
  'fieldLabel',
  'formName',
  'hint',
  'label',
  'placeholder',
  'submitLabel',
  'title',
])

interface Part {
  type: string
  value?: unknown
  operator?: string
  name?: { name?: unknown }
  parent?: Part
  expression?: Part
  consequent?: Part
  alternate?: Part
  left?: Part
  right?: Part
  quasis?: { value: { raw: string } }[]
}

// A key of the dictionaries passed to a component, which the types check: not a text.
const MESSAGE_KEY = /^[a-z][\w-]*(\.[\w-]+)+$/

const worded = (value: unknown): boolean => typeof value === 'string' && value.trim() !== ''

/** Whether the expression can put its own words on the page. A call, such as `t(…)`, cannot. */
function hasWords(node: Part | undefined): boolean {
  switch (node?.type) {
    case 'Literal':
      return worded(node.value)
    case 'TemplateLiteral':
      return node.quasis?.some((quasi) => worded(quasi.value.raw)) === true
    case 'ConditionalExpression':
      return hasWords(node.consequent) || hasWords(node.alternate)
    case 'LogicalExpression':
      // What stands before `&&` is a condition, never shown.
      return (node.operator !== '&&' && hasWords(node.left)) || hasWords(node.right)
    case 'BinaryExpression':
      // Only `+` builds a text; a comparison shows neither side.
      return node.operator === '+' && (hasWords(node.left) || hasWords(node.right))
    default:
      return false
  }
}

// ESLint types only plain JavaScript nodes: a JSX node is recognised by its shape.
const isPart = (node: object): node is Part => 'type' in node

/** The texts of the interface live in the dictionaries only. */
export const noJsxStrings: Rule.RuleModule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: { text: 'Put the text into messages/uk.json and en.json and show it with t().' },
  },
  create(context) {
    const check = (broken: (part: Part) => boolean) => (node: Rule.Node) => {
      if (isPart(node) && broken(node)) context.report({ node, messageId: 'text' })
    }
    return {
      JSXText: check((part) => worded(part.value)),
      JSXExpressionContainer: check((part) => {
        const inside = part.parent?.type
        return (inside === 'JSXElement' || inside === 'JSXFragment') && hasWords(part.expression)
      }),
      JSXAttribute: check((part) => {
        const name = part.name?.name
        if (typeof name !== 'string' || !TEXT_ATTRIBUTES.has(name)) return false
        const value = part.value as Part | null | undefined
        const shown = value?.type === 'JSXExpressionContainer' ? value.expression : value
        if (shown?.type === 'Literal' && MESSAGE_KEY.test(String(shown.value))) return false
        return hasWords(shown ?? undefined)
      }),
    }
  },
}
