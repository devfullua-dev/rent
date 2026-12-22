import { monthSchema, type ReceiptLineView, type ReceiptView } from '@kvartplata/contracts'
import type { Format } from './format.ts'
import type { Translate } from './i18n.ts'
import { named } from './named.ts'

export interface ReceiptRow {
  label: string
  notes: string[]
  amount: number
}

interface Words {
  t: Translate
  format: Format
}

/** A service, `penalty`, or `service:month` of a true-up. */
function subjectName({ t, format }: Words, subject: string): string {
  const [code = '', source] = subject.split(':')
  if (code === 'penalty') return t('receipt.penalty')
  const service = named(t, 'receipt.service', code)
  const month = monthSchema.safeParse(source)
  return month.success
    ? t('receipt.trueUp', { service, month: format.month(month.data) })
    : service
}

function chargeLabel(words: Words, line: ReceiptLineView): string {
  const { t, format } = words
  const service = named(t, 'receipt.service', line.service ?? '')
  if (line.kind === undefined || line.kind === 'service') return service
  if (line.kind === 'true-up' && line.sourceMonth !== undefined) {
    return t('receipt.trueUp', { service, month: format.month(line.sourceMonth) })
  }
  return t('receipt.otherKind', { service, kind: line.kind })
}

function row(words: Words, line: ReceiptLineView): ReceiptRow {
  const { t, format } = words
  const month = line.month === undefined ? undefined : format.month(line.month)
  const references = line.references ?? []
  const { amount } = line
  switch (line.type) {
    case 'charge':
      return {
        label: chargeLabel(words, line),
        notes: line.estimated === true ? [t('receipt.estimated')] : [],
        amount,
      }
    case 'penalty':
      return {
        label: month === undefined ? t('receipt.penalty') : t('receipt.penaltyFor', { month }),
        notes: [],
        amount,
      }
    case 'recalculation': {
      const subject = subjectName(words, line.subject ?? '')
      // A penalty is recalculated because of payments, anything else because of corrections.
      const source = line.subject === 'penalty' ? 'receipt.byPayment' : 'receipt.byCorrection'
      return {
        label:
          month === undefined
            ? t('receipt.recalculation', { subject })
            : t('receipt.recalculationFor', { subject, month }),
        notes: references.map((id) => t(source, { id })),
        amount,
      }
    }
    default: {
      const details = [
        line.service === undefined ? undefined : named(t, 'receipt.service', line.service),
        month,
      ]
      return {
        label: t('receipt.otherLine', { type: line.type }),
        notes: details.filter((detail) => detail !== undefined),
        amount,
      }
    }
  }
}

/** Services, debt at the start, payments, then everything else; they add up to the total. */
export function receiptRows(t: Translate, format: Format, receipt: ReceiptView): ReceiptRow[] {
  const words = { t, format }
  const charges = receipt.lines.filter((line) => line.type === 'charge')
  const others = receipt.lines.filter((line) => line.type !== 'charge')
  return [
    ...charges.map((line) => row(words, line)),
    { label: t('receipt.openingDebt'), notes: [], amount: receipt.openingDebt },
    { label: t('receipt.payments'), notes: [], amount: -receipt.payments },
    ...others.map((line) => row(words, line)),
  ]
}
