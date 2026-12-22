import { describe, expect, it } from 'vitest'
import { formatter } from '../../lib/format.ts'
import { translator } from '../../lib/i18n.ts'
import { notificationView } from './notification-view.ts'

const accountId = '00000000-0000-4000-8000-000000000001'
const view = (kind: string, data: Record<string, string | number>) =>
  notificationView(translator('en'), formatter('en'), kind, data, new Map())

describe('notification', () => {
  it('links a ready receipt', () => {
    expect(view('receipt-ready', { month: '2026-11', accountId }).href).toBe(
      `/account/2026-11?account=${accountId}`,
    )
  })

  it('does not fail on broken data or an unknown kind', () => {
    for (const [kind, data] of [
      ['receipt-ready', { month: '2026-13', accountId }],
      ['receipt-ready', { month: '2026-11', accountId: '../x' }],
      ['reading-reminder', {}],
      ['payment-received', { amount: '12' }],
      ['payment-received', { amount: 1.5 }],
      ['something-new', {}],
    ] as const) {
      expect(view(kind, data).href).toBeNull()
    }
  })
})
