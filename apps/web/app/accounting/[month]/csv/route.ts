import { monthSchema } from '@kvartplata/contracts'
import { cookies } from 'next/headers'
import { BOM, csvRows } from '../../../../src/features/accounting/csv.ts'
import { LOCALE_COOKIE, toLocale, translateCode, translator } from '../../../../src/lib/i18n.ts'
import { call } from '../../../../src/server/api.ts'
import { ui } from '../../../../src/server/session.ts'

/** Plain text with the status the API gave: a download has no page to redirect to. */
async function refusal(status: number, code: string): Promise<Response> {
  // The language of the cookie: asking for the user fails when the API is what refused.
  const t = translator(toLocale((await cookies()).get(LOCALE_COOKIE)?.value))
  return new Response(translateCode(t, 'error', code), {
    status,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  })
}

export async function GET(
  _: Request,
  context: { params: Promise<{ month: string }> },
): Promise<Response> {
  const month = monthSchema.safeParse((await context.params).month)
  if (!month.success) return refusal(404, 'not-found')
  // The API decides who may read the receipts.
  const result = await call('period', { params: { month: month.data } })
  if (!result.ok) return refusal(result.status, result.code)
  const { t } = await ui()
  const { period, receipts } = result.data
  const closed = period.status === 'closed'
  const rows = csvRows(receipts, t)
  const encoder = new TextEncoder()
  let prefix = BOM
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const next = rows.next()
      if (next.done) {
        controller.close()
        return
      }
      controller.enqueue(encoder.encode(prefix + next.value))
      prefix = ''
    },
  })
  const name = `receipts-${month.data}${closed ? '' : '-preliminary'}.csv`
  return new Response(body, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${name}"`,
      'cache-control': 'private, no-store',
    },
  })
}
