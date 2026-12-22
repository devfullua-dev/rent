import { describe, expect, it } from 'vitest'
import { accountNumber, parseStatement, STATEMENT_HEADER } from './statement.ts'

const file = (...rows: string[]) => [STATEMENT_HEADER, ...rows].join('\n')
const good = '05.03.2027;1250,50;REF-1;Квартплата ЛС 0123'

describe('accountNumber', () => {
  it.each([
    'ЛС 0123',
    'лс0123',
    'Лс №0123',
    'л/с 0123',
    'Л.С. 0123',
    'л с: 0123',
    'о/р 0123',
    'О/Р№0123',
    'о.р. 0123',
    'ор 0123',
    'особовий рахунок 0123',
    'особ. рах. 0123',
    'лицевой счет 0123',
    'лиц. счёт № 0123',
    'оплата за березень, лс  0123, кв 5',
    'ЛС 0123 та ще раз о/р 0123',
  ])('finds 0123 in "%s"', (purpose) => {
    expect(accountNumber(purpose)).toBe('0123')
  })

  it.each([
    'квартплата за березень',
    'ЛС 123',
    'ЛС 01234',
    'хор 0123',
    '1лс 0123',
    'квартира 0123',
    'ЛС 0123 і ЛС 0124',
  ])('leaves "%s" to a person', (purpose) => {
    expect(accountNumber(purpose)).toBeNull()
  })
})

describe('parseStatement', () => {
  it('reads rows with both decimal marks, quotes and a byte order mark', () => {
    const parsed = parseStatement(
      `﻿${file(good, '29.02.2028;7;2/b;"за ""воду""; ЛС 0007"', '01.03.2027;0.05;c_1;без номера')}\r\n\r\n`,
    )
    expect(parsed).toEqual({
      ok: true,
      rows: [
        {
          line: 2,
          date: '2027-03-05',
          amount: 125_050,
          reference: 'REF-1',
          purpose: 'Квартплата ЛС 0123',
          account: '0123',
        },
        {
          line: 3,
          date: '2028-02-29',
          amount: 700,
          reference: '2/b',
          purpose: 'за "воду"; ЛС 0007',
          account: '0007',
        },
        {
          line: 4,
          date: '2027-03-01',
          amount: 5,
          reference: 'c_1',
          purpose: 'без номера',
          account: null,
        },
      ],
    })
  })

  it.each([
    ['', 'empty-file'],
    [STATEMENT_HEADER, 'empty-file'],
    ['date;amount;reference', 'bad-header'],
  ])('rejects the file "%s"', (text, reason) => {
    expect(parseStatement(text)).toEqual({ ok: false, errors: [{ line: 1, reason }] })
  })

  it.each([
    ['29.02.2027;1;r;p', 'bad-date'],
    ['2027-03-05;1;r;p', 'bad-date'],
    ['5.3.2027;1;r;p', 'bad-date'],
    ['05.03.20270;1;r;p', 'bad-date'],
    ['05.03.2027;0;r;p', 'bad-amount'],
    ['05.03.2027;0,00;r;p', 'bad-amount'],
    ['05.03.2027;-5;r;p', 'bad-amount'],
    ['05.03.2027;1,5;r;p', 'bad-amount'],
    ['05.03.2027;01;r;p', 'bad-amount'],
    ['05.03.2027;1 000;r;p', 'bad-amount'],
    ['05.03.2027;1234567890;r;p', 'bad-amount'],
    ['05.03.2027;1;;p', 'bad-reference'],
    ['05.03.2027;1;-r;p', 'bad-reference'],
    ['05.03.2027;1;r r;p', 'bad-reference'],
    [`05.03.2027;1;${'r'.repeat(65)};p`, 'bad-reference'],
    ['05.03.2027;1;r; ', 'bad-purpose'],
    [`05.03.2027;1;r;${'p'.repeat(501)}`, 'bad-purpose'],
    ['05.03.2027;1;r', 'bad-field-count'],
    ['05.03.2027;1;r;p;x', 'bad-field-count'],
    ['05.03.2027;1;r;"p', 'bad-quoting'],
    ['05.03.2027;1;r;"p"x', 'bad-quoting'],
    ['', 'bad-field-count'],
  ])('rejects the row "%s" as %s', (row, reason) => {
    expect(parseStatement(file(row, good))).toEqual({ ok: false, errors: [{ line: 2, reason }] })
  })

  it('accepts the longest reference and purpose', () => {
    const row = `05.03.2027;999999999,99;${'r'.repeat(64)};${'p'.repeat(500)}`
    expect(parseStatement(file(row)).ok).toBe(true)
  })

  it('lists every broken line', () => {
    expect(parseStatement(file('x', good, 'y;z'))).toEqual({
      ok: false,
      errors: [
        { line: 2, reason: 'bad-field-count' },
        { line: 4, reason: 'bad-field-count' },
      ],
    })
  })

  it('takes another wording for the same account as the same payment', () => {
    expect(parseStatement(file(good, `${good}!`)).ok).toBe(true)
  })

  it('counts a repeated line once and refuses a reused reference', () => {
    const repeated = parseStatement(file(good, good))
    expect(repeated.ok && repeated.rows.map((row) => row.line)).toEqual([2])
    for (const other of [
      good.replace('05.03', '06.03'),
      good.replace('1250,50', '1250,51'),
      good.replace('0123', '0124'),
      good.replace('ЛС 0123', 'без номера'),
    ]) {
      expect(parseStatement(file(good, other))).toEqual({
        ok: false,
        errors: [{ line: 3, reason: 'conflicting-reference' }],
      })
    }
  })

  it('limits the number of rows', () => {
    const rows = (count: number) =>
      Array.from({ length: count }, (_, index) => `05.03.2027;1;r${String(index)};p`)
    expect(parseStatement(file(...rows(5000))).ok).toBe(true)
    expect(parseStatement(file(...rows(5001)))).toEqual({
      ok: false,
      errors: [{ line: 1, reason: 'too-many-rows' }],
    })
  })
})
