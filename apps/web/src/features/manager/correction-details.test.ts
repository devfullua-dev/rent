import { describe, expect, it } from 'vitest'
import { formatter } from '../../lib/format.ts'
import { correctionDetails } from './correction-details.ts'

const context = {
  t: (key: string) => key,
  format: formatter('en'),
  names: {
    serials: new Map([['m', 'C-0001']]),
    owners: new Map<string, string>(),
    accounts: new Map<string, string>(),
  },
}

const shown = (details: Record<string, string | number>) =>
  correctionDetails(details, context).map(({ key, value }) => [key, value])

describe('correction details', () => {
  it('formats recorded values and resolves ids', () => {
    expect(shown({ value: 1500, meterId: 'm', validFrom: '2026-03-18' })).toEqual([
      ['meterId', 'C-0001'],
      ['value', '1.500'],
      ['validFrom', context.format.date('2026-03-18')],
    ])
  })

  it('shows as recorded what it cannot resolve or format', () => {
    expect(shown({ ownerId: 'x', month: 'soon', area: 'wide', validFrom: '2026-02-30' })).toEqual([
      ['month', 'soon'],
      ['area', 'wide'],
      ['ownerId', 'x'],
      ['validFrom', '2026-02-30'],
    ])
  })
})
