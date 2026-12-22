// CSV of the receipts of a month: one row per account, amounts as exact decimals.
import type { ReceiptLineView, ReceiptView } from '@kvartplata/contracts'
import type { Translate } from '../../lib/i18n.ts'
import { scaledText } from '../../lib/numbers.ts'
import { named } from '../../lib/named.ts'

/** The service of a charge or the type of another line: a column holds several months. */
function columnName(line: ReceiptLineView, t: Translate): string {
  if (line.type === 'penalty') return t('receipt.penalty')
  if (line.type === 'recalculation') return t('period.csv.recalculation')
  if (line.type !== 'charge') return line.type
  const service = named(t, 'receipt.service', line.service ?? '')
  return line.kind === 'true-up' ? t('period.csv.trueUp', { service }) : service
}

/** Lets a spreadsheet recognise UTF-8. */
export const BOM = '\uFEFF'

const quoted = (value: string): string => `"${value.replaceAll('"', '""')}"`

/** A spreadsheet runs a text that starts like a formula; the apostrophe keeps it a text. */
export const textCell = (value: string): string =>
  quoted(/^[=+\-@\t\r\n]/.test(value) ? `'${value}` : value)

/** A number of our own, a negative one included, stays a number. */
const moneyCell = (kopiykas: number): string => quoted(scaledText(kopiykas, 2))

const row = (cells: readonly string[]): string => `${cells.join(',')}\r\n`

const KNOWN = [
  'charge/maintenance/service',
  'charge/water_cold/service',
  'charge/water_hot/service',
  'charge/waste/service',
  'charge/heat/service',
  'charge/water_cold/true-up',
  'charge/water_hot/true-up',
  'charge/heat/true-up',
  'penalty//',
  'recalculation//',
]

const columnOf = (line: ReceiptLineView): string =>
  line.type === 'charge'
    ? `charge/${line.service ?? ''}/${line.kind ?? ''}`
    : `${line.type}//`

const rank = (column: string): number => {
  const at = KNOWN.indexOf(column)
  return at === -1 ? KNOWN.length : at
}

/** The lines of the file, header first; a column per kind of line that any receipt has. */
export function* csvRows(receipts: readonly ReceiptView[], t: Translate): Generator<string> {
  const names = new Map<string, string>()
  for (const receipt of receipts) {
    for (const line of receipt.lines) names.set(columnOf(line), columnName(line, t))
  }
  const columns = [...names.keys()].sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : 1))
  yield row(
    [
      t('period.csv.month'),
      t('period.csv.account'),
      t('period.csv.owner'),
      t('period.csv.address'),
      t('period.csv.apartment'),
      t('period.csv.state'),
      t('period.openingDebt'),
      t('period.payments'),
      ...columns.map((column) => names.get(column) ?? column),
      t('period.total'),
      t('period.csv.estimated'),
    ].map(textCell),
  )
  for (const receipt of receipts) {
    const amounts = new Map<string, number>()
    for (const line of receipt.lines) {
      const column = columnOf(line)
      amounts.set(column, (amounts.get(column) ?? 0) + line.amount)
    }
    const estimated = receipt.lines.some((line) => line.estimated === true)
    yield row([
      textCell(receipt.month),
      textCell(receipt.accountNumber),
      textCell(receipt.ownerName),
      textCell(receipt.address),
      textCell(String(receipt.apartment)),
      textCell(t(receipt.closed ? 'period.csv.closed' : 'period.csv.preliminary')),
      moneyCell(receipt.openingDebt),
      moneyCell(receipt.payments),
      // A receipt without such a line has an empty cell, not a zero.
      ...columns.map((column) => {
        const amount = amounts.get(column)
        return amount === undefined ? quoted('') : moneyCell(amount)
      }),
      moneyCell(receipt.total),
      textCell(t(estimated ? 'period.yes' : 'period.no')),
    ])
  }
}
