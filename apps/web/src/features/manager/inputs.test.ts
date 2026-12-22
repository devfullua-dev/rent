import { describe, expect, it } from 'vitest'
import { errorsOf, FORMS } from './forms.ts'
import {
  changeOwnerInput,
  correctFactsInput,
  decisionInput,
  replaceMeterInput,
  saveHeatInput,
} from './inputs.ts'

const ID = '0b7e6f1a-1c2d-4e5f-8a9b-0c1d2e3f4a5b'

function form(values: Record<string, string>): FormData {
  const data = new FormData()
  for (const [name, value] of Object.entries(values)) data.set(name, value)
  return data
}

const facts = {
  apartmentId: ID,
  validFrom: '2026-11-01',
  area: '55,5',
  residents: '0',
  reason: 'checked',
  idempotencyKey: ID,
}

describe('input builders', () => {
  it('reads volumes in thousandths and areas in hundredths', () => {
    expect(
      replaceMeterInput(
        form({ meterId: ID, finalValue: '12,5', serial: 'X-1', initialValue: '0' }),
      ),
    ).toEqual({ meterId: ID, finalValue: 12_500, serial: 'X-1', initialValue: 0 })
    expect(correctFactsInput(form(facts))).toMatchObject({ area: 5550, residents: 0 })
  })

  it('leaves an empty or blank field undefined, never zero', () => {
    expect(saveHeatInput(form({ month: '', consumption: '  ' }))).toEqual({
      month: undefined,
      consumption: undefined,
    })
    expect(decisionInput(form({}))).toEqual({ readingId: undefined, decision: undefined })
    expect(changeOwnerInput(form({ accountNumber: ' 0902 ' })).accountNumber).toBe('0902')
  })

  it('keeps what is not such a number as text for the schema to refuse', () => {
    expect(saveHeatInput(form({ consumption: '1.2345' })).consumption).toBe('1.2345')
    expect(saveHeatInput(form({ consumption: '-1' })).consumption).toBe('-1')
    expect(correctFactsInput(form({ area: '1e3', residents: '1.5' }))).toMatchObject({
      area: '1e3',
      residents: '1.5',
    })
  })
})

describe('form checks', () => {
  it('accepts a complete form', () => {
    expect(errorsOf(FORMS.correctFacts, form(facts))).toBeNull()
  })

  it('names every empty field, the chosen meter included', () => {
    const errors = errorsOf(FORMS.replaceMeter, form({}))
    expect(Object.keys(errors ?? {}).sort()).toEqual([
      'finalValue',
      'initialValue',
      'meterId',
      'serial',
    ])
  })

  it('refuses a date that does not exist', () => {
    const errors = errorsOf(FORMS.correctFacts, form({ ...facts, validFrom: '2026-02-30' }))
    expect(Object.keys(errors ?? {})).toEqual(['validFrom'])
  })
})
