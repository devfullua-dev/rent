import { kyivInstant } from '@kvartplata/domain'
import { asc, eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, inject, it } from 'vitest'
import * as schema from '../schema/index.ts'
import { cloneDatabase, type TestDatabase } from '../testing/database.ts'
import {
  accountOf,
  ACCOUNTANT,
  apartmentOf,
  close,
  createWorld,
  id,
  MANAGER,
  meterOf,
  read,
  receiptOf,
  statement,
} from '../testing/world.ts'
import {
  changeOwner,
  correctApartmentFacts,
  correctHeatReading,
  correctReading,
  moveOwnership,
} from './corrections.ts'
import { remindOfReadings } from './notifications.ts'
import {
  allocatePayment,
  importStatement,
  reverseAllocation,
  unallocatedPayments,
} from './payments.ts'
import { calculatePeriod, closePeriod, closingBlockers, ensurePeriods } from './periods.ts'
import { decideReading, replaceMeter, saveHeatReading, submitWaterReadings } from './readings.ts'

let database: TestDatabase
beforeEach(async () => {
  database = await cloneDatabase(inject('postgresUrl'), 'migrated')
})
afterEach(() => database.close())

const at = (date: string, hour = 12): Date => kyivInstant(date, hour)
const why = (key: string, date: string) => ({
  reason: 'r',
  userId: MANAGER,
  now: at(date),
  idempotencyKey: key,
})
const lines = async (month: string, account: string) =>
  (await receiptOf(database.db, month, account))?.lines ?? []
const count = async (kind: string) =>
  (await database.db.select().from(schema.notifications)).filter((row) => row.kind === kind).length

describe('closing and correcting', () => {
  beforeEach(async () => {
    await createWorld(database.db)
    await read(database.db, '2027-01', { one: 1000, two: 2000 })
    await close(database.db, '2027-01')
    await read(database.db, '2027-02', { one: 2000, two: 3000 })
  })

  it('keeps the closed receipt and bills the difference once, with a reference', async () => {
    const { db } = database
    const before = await receiptOf(db, '2027-01', '0001')
    const input = { ...why('c1', '2027-02-23'), meterId: meterOf('one'), month: '2027-01', value: 1500 }
    const correction = await correctReading(db, input)
    await expect(correctReading(db, input)).resolves.toBe(correction)
    await expect(correctReading(db, { ...input, value: 1600 })).rejects.toThrow('another correction')
    await close(db, '2027-02')

    await expect(receiptOf(db, '2027-01', '0001')).resolves.toEqual(before)
    expect((await lines('2027-02', '0001')).filter((l) => l.type === 'recalculation')).toEqual([
      {
        type: 'recalculation',
        subject: 'water_cold',
        month: '2027-01',
        amount: 1500,
        references: [correction],
      },
    ])
    await close(db, '2027-03')
    expect((await lines('2027-03', '0001')).filter((l) => l.type === 'recalculation')).toEqual([])
  })

  it('recalculates area, residents and ownership of closed months', async () => {
    const { db } = database
    const apartmentId = apartmentOf('two')
    await correctApartmentFacts(db, {
      ...why('c2', '2027-02-23'),
      apartmentId,
      validFrom: '2027-01-01',
      area: 3000,
      residents: 2,
    })
    const owner = {
      ...why('c3', '2027-02-23'),
      apartmentId,
      ownerId: id('newcomer'),
      accountNumber: '0003',
      validFrom: '2027-01-17',
    }
    await changeOwner(db, owner)
    await expect(
      changeOwner(db, { ...owner, idempotencyKey: 'c4', accountNumber: '0004' }),
    ).rejects.toThrow('already has an owner')
    await moveOwnership(db, {
      ...why('c5', '2027-02-23'),
      accountId: accountOf('0003'),
      validFrom: '2027-01-11',
    })
    await close(db, '2027-02')
    const recalculated = async (account: string) =>
      (await lines('2027-02', account)).flatMap((line) =>
        line.type === 'recalculation' && line.subject === 'maintenance' ? [line.amount] : [],
      )
    // 30 m² instead of 25, ten days of 31 for the first owner, the rest for the next one
    await expect(recalculated('0002')).resolves.toEqual([Math.round(27_000 * (10 / 31)) - 22_500])
    await expect(recalculated('0003')).resolves.toEqual([27_000 - Math.round(27_000 * (10 / 31))])
  })

  it('names only what caused each difference', async () => {
    const { db } = database
    await close(db, '2027-02')
    await read(db, '2027-03', { one: 3000, two: 4000 })
    await close(db, '2027-03')
    await importStatement(db, {
      text: statement(['15.02.2027', '5000', 'L-1', 'ЛС 0001']),
      userId: ACCOUNTANT,
      now: at('2027-04-02'),
    })
    const correction = await correctReading(db, {
      ...why('c8', '2027-04-02'),
      meterId: meterOf('one'),
      month: '2027-03',
      value: 3500,
    })
    await read(db, '2027-04', { one: 4000, two: 5000 })
    await close(db, '2027-04')
    const allocations = await db.select().from(schema.paymentAllocations)
    const differences = (await lines('2027-04', '0001')).flatMap((line) =>
      line.type === 'recalculation' ? [[line.subject, line.references]] : [],
    )
    expect(differences).toEqual([
      ['penalty', allocations.map((row) => row.id)],
      ['water_cold', [correction]],
    ])
  })

  it('corrects the house heat meter of a closed month', async () => {
    const { db } = database
    const houseId = id('house')
    await db.insert(schema.heatingSeasons).values({ startsOn: '2027-02-01', endsOn: '2027-02-28' })
    await saveHeatReading(db, { houseId, month: '2027-02', consumption: 1000 })
    await close(db, '2027-02')
    const input = { ...why('h', '2027-03-02'), houseId, month: '2027-02', consumption: 1300 }
    const correction = await correctHeatReading(db, input)
    await expect(correctHeatReading(db, input)).resolves.toBe(correction)
    await expect(
      correctHeatReading(db, { ...input, idempotencyKey: 'h2', month: '2027-01' }),
    ).rejects.toThrow('heat reading does not exist')
    await expect(correctHeatReading(db, { ...input, consumption: -1 })).rejects.toThrow('whole')
    await read(db, '2027-03', { one: 3000, two: 4000 })
    await close(db, '2027-03')
    // two thirds of the extra 300.00 go to the 50 m² flat
    expect(await lines('2027-03', '0001')).toContainEqual({
      type: 'recalculation',
      subject: 'heat',
      month: '2027-02',
      amount: 20_000,
      references: [correction],
    })
  })

  it('keeps every day of an apartment owned when an ownership date moves', async () => {
    const { db } = database
    await changeOwner(db, {
      ...why('m0', '2027-02-23'),
      apartmentId: apartmentOf('two'),
      ownerId: id('newcomer'),
      accountNumber: '0003',
      validFrom: '2027-02-10',
    })
    const move = (key: string, account: string, validFrom: string) =>
      moveOwnership(db, { ...why(key, '2027-02-23'), accountId: accountOf(account), validFrom })
    await expect(move('m1', '0002', '2027-01-02')).rejects.toThrow('without its owner')
    await expect(move('m2', '0002', '2027-02-10')).rejects.toThrow('without its owner')
    await expect(move('m3', '0003', '2025-01-01')).rejects.toThrow('without its owner')
    const moved = await move('m4', '0003', '2027-02-12')
    await expect(move('m4', '0003', '2027-02-12')).resolves.toBe(moved)
    await expect(move('m5', '0002', '2026-12-01')).resolves.toEqual(expect.any(String))
  })

  it('refuses a correction that breaks the sequence or gives no reason', async () => {
    const { db } = database
    const input = { ...why('c6', '2027-02-23'), meterId: meterOf('one'), month: '2027-01', value: 2500 }
    await expect(correctReading(db, input)).rejects.toThrow('reading-below-previous')
    await expect(correctReading(db, { ...input, reason: ' ' })).rejects.toThrow('reason')
    expect(await db.select().from(schema.corrections)).toEqual([])
  })

  it('closes only after the month, with a current draft, and only once', async () => {
    const { db } = database
    const march = at('2027-03-01')
    await expect(closingBlockers(db, '2027-02', at('2027-02-28'))).resolves.toEqual([
      'month-not-over',
      'no-draft',
    ])
    await calculatePeriod(db, '2027-02', march)
    await correctReading(db, {
      ...why('c7', '2027-03-01'),
      meterId: meterOf('one'),
      month: '2027-02',
      value: 2100,
    })
    const request = { month: '2027-02', userId: ACCOUNTANT, now: march }
    await expect(closePeriod(db, request)).rejects.toMatchObject({ details: ['draft-outdated'] })
    await calculatePeriod(db, '2027-02', march)
    await closePeriod(db, request)
    await closePeriod(db, request)
    expect(await count('receipt-ready')).toBe(4)
    await expect(calculatePeriod(db, '2027-02', march)).rejects.toThrow('closed')
    await expect(saveHeatReading(db, { houseId: id('house'), month: '2027-02', consumption: 1 }))
      .rejects.toThrow('correction')
  })

  it('keeps a draft current when only later months move on', async () => {
    const { db } = database
    const march = at('2027-03-01')
    await calculatePeriod(db, '2027-02', march)
    await ensurePeriods(db, march)
    await importStatement(db, {
      text: statement(['01.03.2027', '10', 'M-1', 'ЛС 0001']),
      userId: ACCOUNTANT,
      now: march,
    })
    await expect(closingBlockers(db, '2027-02', march)).resolves.toEqual([])
  })

  it('does not skip an open month', async () => {
    const { db } = database
    await ensurePeriods(db, at('2027-03-02'))
    await expect(calculatePeriod(db, '2027-03', at('2027-04-01'))).rejects.toThrow('earlier')
  })

  it('bills the penalty of a month in the next receipt and returns it for an earlier payment', async () => {
    const { db } = database
    await close(db, '2027-02')
    await read(db, '2027-03', { one: 3000, two: 4000 })
    await close(db, '2027-03')
    const january = (await receiptOf(db, '2027-01', '0001'))?.total ?? 0
    // overdue from 21 February, 8 days at 0.1 %
    const penalty = Math.round((january * 8) / 1000)
    expect((await lines('2027-03', '0001')).filter((l) => l.type === 'penalty')).toEqual([
      { type: 'penalty', month: '2027-02', amount: penalty },
    ])

    await importStatement(db, {
      text: statement(['15.02.2027', String(january / 100).replace('.', ','), 'B-1', 'ЛС 0001']),
      userId: ACCOUNTANT,
      now: at('2027-04-02'),
    })
    await read(db, '2027-04', { one: 4000, two: 5000 })
    await close(db, '2027-04')
    const april = await receiptOf(db, '2027-04', '0001')
    expect(april?.payments).toBe(january)
    expect(april?.lines).toContainEqual(
      expect.objectContaining({ type: 'recalculation', subject: 'penalty', amount: -penalty }),
    )
  })
})

describe('the required case: owner changed on the 17th, tariff on the 10th', () => {
  it('adds up by days to the kopiyka', async () => {
    const { db } = database
    await createWorld(db, '2027-04')
    await db
      .insert(schema.tariffs)
      .values({ service: 'maintenance', validFrom: '2027-04-10', price: 1200, requiredEngine: 1 })
    await changeOwner(db, {
      ...why('o', '2027-04-17'),
      apartmentId: apartmentOf('one'),
      ownerId: id('newcomer'),
      accountNumber: '0003',
      validFrom: '2027-04-17',
    })
    await read(db, '2027-04', { one: 1000, two: 2000 })
    await close(db, '2027-04')
    const maintenance = async (account: string) =>
      (await lines('2027-04', account)).find(
        (line) => line.type === 'charge' && line.service === 'maintenance',
      )?.amount
    // 50 m²: 9 days at 9.00 and 7 at 12.00, then 14 days at 12.00
    await expect(maintenance('0001')).resolves.toBe(27_500)
    await expect(maintenance('0003')).resolves.toBe(28_000)
  })
})

describe('readings', () => {
  beforeEach(async () => {
    await createWorld(database.db)
  })
  const submit = (date: string, hour: number, value: number, key: string) =>
    submitWaterReadings(
      database.db,
      [{ meterId: meterOf('one'), value, userId: MANAGER, idempotencyKey: key }],
      at(date, hour),
    )

  it('follows the window by Kyiv days, and answers a repeat after it closed', async () => {
    await expect(submit('2027-01-19', 23, 5, 'a')).rejects.toThrow('window-closed')
    const [taken] = await submit('2027-01-25', 23, 5, 'a')
    await expect(submit('2027-01-26', 0, 5, 'b')).rejects.toThrow('window-closed')
    await expect(submit('2027-01-26', 0, 5, 'a')).resolves.toEqual([taken])
    await expect(submit('2027-01-26', 0, 6, 'a')).rejects.toThrow('another reading')
    await expect(submit('2027-01-20', 0, 4, 'c')).resolves.toHaveLength(1)
  })

  it('refuses a value below the previous month and unknown meters', async () => {
    await read(database.db, '2027-01', { one: 1000, two: 1000 })
    await ensurePeriods(database.db, at('2027-02-01'))
    await expect(submit('2027-02-22', 12, 999, 'd')).rejects.toThrow('reading-below-previous')
    await expect(
      submitWaterReadings(
        database.db,
        [{ meterId: id('none'), value: 1, userId: MANAGER, idempotencyKey: 'e' }],
        at('2027-02-22'),
      ),
    ).rejects.toThrow('meter does not exist')
    await expect(submitWaterReadings(database.db, [], at('2027-02-22'))).resolves.toEqual([])
  })

  it('holds a jump for the manager and blocks the close until decided', async () => {
    const { db } = database
    await read(db, '2027-01', { one: 1000, two: 1000 })
    await close(db, '2027-01')
    const [suspect] = await read(db, '2027-02', { one: 9000, two: 2000 })
    const readingId = suspect?.id ?? ''
    expect(suspect?.status).toBe('pending')
    const request = { month: '2027-02', userId: ACCOUNTANT, now: at('2027-03-01') }
    await calculatePeriod(db, '2027-02', request.now)
    await expect(closePeriod(db, request)).rejects.toMatchObject({ details: ['pending-readings'] })

    const decision = { readingId, userId: MANAGER, now: at('2027-03-01') }
    await decideReading(db, { ...decision, decision: 'rejected' })
    await decideReading(db, { ...decision, decision: 'rejected' })
    await expect(decideReading(db, { ...decision, decision: 'accepted' })).rejects.toThrow(
      'already rejected',
    )
    await calculatePeriod(db, '2027-02', request.now)
    await closePeriod(db, request)
    expect(await lines('2027-02', '0001')).toContainEqual(
      expect.objectContaining({ service: 'water_cold', amount: 3000, estimated: true }),
    )
  })

  it('does not accept a held value that a later reading has contradicted', async () => {
    const { db } = database
    await read(db, '2027-01', { one: 1000, two: 1000 })
    await close(db, '2027-01')
    const [suspect] = await read(db, '2027-02', { one: 9000, two: 2000 })
    await read(db, '2027-03', { one: 2000 })
    const decision = { readingId: suspect?.id ?? '', userId: MANAGER, now: at('2027-03-23') }
    await expect(decideReading(db, { ...decision, decision: 'accepted' })).rejects.toThrow(
      'reading-below-previous',
    )
  })

  it('continues over a replaced meter', async () => {
    const { db } = database
    await read(db, '2027-01', { one: 1000, two: 1000 })
    await close(db, '2027-01')
    await ensurePeriods(db, at('2027-02-01'))
    const replacement = {
      meterId: meterOf('one'),
      finalValue: 1400,
      serial: 'new-1',
      initialValue: 50,
      now: at('2027-02-10'),
    }
    await expect(replaceMeter(db, { ...replacement, finalValue: 999 })).rejects.toThrow('continue')
    const meterId = await replaceMeter(db, replacement)
    await expect(replaceMeter(db, replacement)).resolves.toBe(meterId)
    await expect(replaceMeter(db, { ...replacement, serial: 'new-2' })).rejects.toThrow('replaced')
    await expect(submit('2027-02-22', 12, 1500, 'old')).rejects.toThrow('replaced')
    await submitWaterReadings(
      db,
      [{ meterId, value: 650, userId: MANAGER, idempotencyKey: 'n' }],
      at('2027-02-22'),
    )
    await close(db, '2027-02')
    // 0.4 m³ on the old meter and 0.6 m³ on the new one
    expect(await lines('2027-02', '0001')).toContainEqual(
      expect.objectContaining({ service: 'water_cold', amount: 3000, estimated: false }),
    )
  })
})

describe('payments', () => {
  beforeEach(async () => {
    await createWorld(database.db)
    await read(database.db, '2027-01', { one: 1000, two: 2000 })
  })
  const load = (...rows: Parameters<typeof statement>) =>
    importStatement(database.db, { text: statement(...rows), userId: ACCOUNTANT, now: at('2027-01-30') })

  it('adds nothing twice and names a reference reused with other data', async () => {
    const first = ['10.01.2027', '100', 'A', 'ЛС 0001'] as const
    const second = ['11.01.2027', '50', 'B', 'ЛС 0002'] as const
    await expect(load([...first])).resolves.toMatchObject({ added: 1, duplicates: 0 })
    await expect(load([...first])).resolves.toMatchObject({ added: 0, duplicates: 1 })
    await expect(load([...second], [...first])).resolves.toMatchObject({ added: 1, duplicates: 1 })
    await expect(
      load(['12.01.2027', '1', 'C', 'ЛС 0001'], ['10.01.2027', '101', 'A', 'ЛС 0001']),
    ).rejects.toMatchObject({ lines: [{ line: 3, reason: 'conflicting-reference' }] })
    expect(await database.db.select().from(schema.payments)).toHaveLength(2)
    expect(await count('payment-received')).toBe(2)
  })

  it.each([
    ['ЛС 0001', 'ЛС 0002'],
    ['ЛС 0002', 'ЛС 0001'],
  ])('refuses a reference that names another account, %s first', async (one, two) => {
    await load(['10.01.2027', '100', 'A', one])
    await expect(load(['10.01.2027', '100', 'A', two])).rejects.toMatchObject({
      lines: [{ line: 2, reason: 'conflicting-reference' }],
    })
    await expect(load(['10.01.2027', '100', 'A', `за січень, ${one}`])).resolves.toMatchObject({
      duplicates: 1,
    })
  })

  it('lists broken lines without loading anything', async () => {
    await expect(load(['31.02.2027', '1', 'A', 'ЛС 0001'])).rejects.toMatchObject({
      lines: [{ line: 2, reason: 'bad-date' }],
    })
    expect(await database.db.select().from(schema.statements)).toEqual([])
  })

  it('queues what it cannot recognise, splits it, and undoes a mistake by a new row', async () => {
    const { db } = database
    await expect(load(['10.01.2027', '100', 'Q', 'за квартиру'])).resolves.toMatchObject({
      unrecognised: 1,
    })
    await expect(load(['10.01.2027', '7', 'U', 'ЛС 9999'])).resolves.toMatchObject({
      unrecognised: 1,
    })
    await expect(closingBlockers(db, '2027-01', at('2027-02-01'))).resolves.toContain(
      'unallocated-payments',
    )
    const [queued] = await unallocatedPayments(db)
    const split = {
      paymentId: queued?.id ?? '',
      parts: [
        { accountId: accountOf('0001'), amount: 6000 },
        { accountId: accountOf('0002'), amount: 4000 },
      ],
      userId: ACCOUNTANT,
      now: at('2027-01-30'),
      idempotencyKey: id('split'),
    }
    await expect(
      allocatePayment(db, { ...split, parts: [{ accountId: accountOf('0001'), amount: 1 }] }),
    ).rejects.toThrow('add up')
    await expect(allocatePayment(db, { ...split, parts: [] })).rejects.toThrow('positive')
    await expect(allocatePayment(db, { ...split, idempotencyKey: 'x_%' })).rejects.toThrow('UUID')
    await allocatePayment(db, split)
    await allocatePayment(db, split)
    await expect(
      allocatePayment(db, { ...split, parts: split.parts.slice(0, 1) }),
    ).rejects.toThrow('another split')
    expect(await count('payment-received')).toBe(2)

    const [wrong] = await db
      .select()
      .from(schema.paymentAllocations)
      .where(eq(schema.paymentAllocations.accountId, accountOf('0002')))
    const reversal = {
      allocationId: wrong?.id ?? '',
      reason: 'помилка',
      userId: ACCOUNTANT,
      now: at('2027-01-31'),
    }
    await expect(reverseAllocation(db, { ...reversal, reason: '' })).rejects.toThrow('reason')
    await reverseAllocation(db, reversal)
    await reverseAllocation(db, reversal)
    const rows = await db
      .select()
      .from(schema.paymentAllocations)
      .orderBy(asc(schema.paymentAllocations.amount))
    expect(rows.map((row) => row.amount)).toEqual([-4000, 4000, 6000])
    await expect(
      reverseAllocation(db, { ...reversal, allocationId: rows[0]?.id ?? '' }),
    ).rejects.toThrow('cannot be reversed')
    await expect(unallocatedPayments(db)).resolves.toContainEqual(
      expect.objectContaining({ bankReference: 'Q', rest: 4000 }),
    )
  })
})

describe('reminders', () => {
  it('come on the 20th at 09:00 Kyiv, summer and winter, and catch up once', async () => {
    const { db } = database
    await createWorld(db, '2027-03')
    await expect(remindOfReadings(db, at('2027-03-20', 8))).resolves.toBe(0)
    // 09:00 in Kyiv is 07:00 UTC before the clocks change and 06:00 UTC after it
    await expect(remindOfReadings(db, at('2027-03-20', 9))).resolves.toBe(2)
    await expect(remindOfReadings(db, at('2027-03-20', 9))).resolves.toBe(0)
    await expect(remindOfReadings(db, at('2027-04-20', 8))).resolves.toBe(0)
    await expect(remindOfReadings(db, at('2027-04-20', 9))).resolves.toBe(2)
    // May to October were missed; November is not due before 09:00
    await expect(remindOfReadings(db, at('2027-11-20', 8))).resolves.toBe(12)
    await expect(remindOfReadings(db, at('2027-11-20', 9))).resolves.toBe(2)
  })

  it('has nothing to do in an empty system', async () => {
    await expect(remindOfReadings(database.db, at('2027-03-20'))).resolves.toBe(0)
    await ensurePeriods(database.db, at('2027-03-20'))
    expect(await database.db.select().from(schema.periods)).toEqual([])
  })
})
