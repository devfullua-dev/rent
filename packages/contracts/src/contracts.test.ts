import { describe, expect, it } from 'vitest'
import { daysInCalendarMonth, localDateSchema, monthSchema } from './dates.ts'
import { problemSchema, problemType } from './errors.ts'
import { JOB_CATALOG } from './jobs.ts'
import { kopiykasSchema } from './money.ts'
import { renderOpenApi } from './openapi.ts'
import { ROUTES } from './routes.ts'

describe('dates', () => {
  it.each(['2027-02-29', '2027-04-31', '2027-13-01', '2027-00-10', '2027-01-00', '27-01-01'])(
    'rejects %s',
    (value) => {
      expect(localDateSchema.safeParse(value).success).toBe(false)
    },
  )

  it('accepts leap days and months', () => {
    expect(localDateSchema.parse('2028-02-29')).toBe('2028-02-29')
    expect(monthSchema.parse('2027-12')).toBe('2027-12')
    expect(daysInCalendarMonth(2000, 2)).toBe(29)
    expect(daysInCalendarMonth(2100, 2)).toBe(28)
    expect(() => daysInCalendarMonth(2027, 13)).toThrow(RangeError)
  })
})

describe('money', () => {
  it.each([1.5, Number.MAX_SAFE_INTEGER + 1, '100', null])('rejects %s', (value) => {
    expect(kopiykasSchema.safeParse(value).success).toBe(false)
  })
})

describe('catalogs', () => {
  it('accepts only problem types from the catalog', () => {
    const problem = { type: problemType('conflict'), title: 't', status: 409, requestId: 'r' }
    expect(problemSchema.safeParse(problem).success).toBe(true)
    expect(problemSchema.safeParse({ ...problem, type: 'about:blank' }).success).toBe(false)
  })

  it('requires a request id in every job', () => {
    expect(JOB_CATALOG['reminder.tick'].safeParse({}).success).toBe(false)
  })

  it('describes every route in OpenAPI', () => {
    const document = renderOpenApi()
    for (const route of Object.values(ROUTES)) expect(document).toContain(`"${route.path}"`)
  })
})
