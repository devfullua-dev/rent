/** The seed's people, flats and rules. Everything is computed from indexes: no randomness. */
export const FIRST_MONTH = '2025-12'
export const OPEN_MONTH = '2026-12'
export const METERS_INSTALLED = '2025-12-01'
export const KNOWN_SINCE = '2025-01-01'

export const APARTMENTS_PER_HOUSE = 40
export const HOUSES = [
  { number: 1, address: 'Київ, вул. Садова, 12' },
  { number: 2, address: 'Київ, вул. Садова, 14' },
]

const FIRST_NAMES = ['Олена', 'Андрій', 'Марія', 'Сергій', 'Ірина', 'Тарас', 'Наталія', 'Богдан']
const LAST_NAMES = ['Шевченко', 'Коваленко', 'Бойко', 'Ткаченко', 'Кравченко', 'Мельник', 'Олійник', 'Поліщук', 'Лисенко', 'Гончаренко', 'Руденко']

export const personName = (index: number): string =>
  `${FIRST_NAMES[index % FIRST_NAMES.length] ?? ''} ${LAST_NAMES[index % LAST_NAMES.length] ?? ''}`

export interface SeedApartment {
  /** 1..80 over both houses. */
  index: number
  house: number
  number: number
  entrance: number
  area: number
  residents: number
  account: string
}

export const SEED_APARTMENTS: SeedApartment[] = HOUSES.flatMap(({ number: house }) =>
  Array.from({ length: APARTMENTS_PER_HOUSE }, (_, position) => {
    const index = (house - 1) * APARTMENTS_PER_HOUSE + position + 1
    return {
      index,
      house,
      number: position + 1,
      entrance: position < APARTMENTS_PER_HOUSE / 2 ? 1 : 2,
      // 28.00 to 94.99 m²
      area: 2800 + ((index * 731) % 6700),
      residents: 1 + (index % 4),
      account: String(index).padStart(4, '0'),
    }
  }),
)

/** Flats that change hands in the middle of a month. */
export const OWNER_CHANGES = [
  { index: 5, validFrom: '2026-03-17', account: '0123' },
  { index: 23, validFrom: '2026-06-12', account: '0124' },
  { index: 61, validFrom: '2026-09-21', account: '0125' },
]

export const REPLACEMENT = { index: 12, month: '2026-07', date: '2026-07-10' }

export const TARIFFS = [
  { service: 'maintenance', validFrom: KNOWN_SINCE, price: 850 },
  { service: 'maintenance', validFrom: '2026-06-10', price: 920 },
  { service: 'water_cold', validFrom: KNOWN_SINCE, price: 3038 },
  { service: 'water_hot', validFrom: KNOWN_SINCE, price: 9772 },
  { service: 'waste', validFrom: KNOWN_SINCE, price: 3550 },
  { service: 'heat', validFrom: KNOWN_SINCE, price: 165_493 },
]

export const READING_RULE = {
  validFrom: KNOWN_SINCE,
  windowFromDay: 20,
  windowToDay: 25,
  anomalyFactor: 3,
  averageMonths: 3,
  reminderHour: 9,
}

/** 0.05 % a day. */
export const PENALTY_RULE = { validFrom: KNOWN_SINCE, dailyRate: 500, overdueDay: 21 }

export const HEATING_SEASONS = [
  { startsOn: '2025-10-15', endsOn: '2026-04-05' },
  { startsOn: '2026-10-20', endsOn: '2027-04-10' },
]

/** Thousandths of Gcal measured by each house meter in a heating month. */
export const HEAT_CONSUMPTION: Record<string, number> = {
  '2025-12': 31_420,
  '2026-01': 38_615,
  '2026-02': 34_180,
  '2026-03': 24_905,
  '2026-04': 3_760,
  '2026-10': 6_240,
  '2026-11': 21_330,
  '2026-12': 33_470,
}

export const HOLIDAYS: [string, string][] = [
  ['2026-01-01', 'Новий рік'],
  ['2026-03-08', 'Міжнародний жіночий день'],
  ['2026-04-12', 'Великдень'],
  ['2026-05-01', 'День праці'],
  ['2026-05-08', 'День пам’яті та перемоги над нацизмом'],
  ['2026-05-31', 'Трійця'],
  ['2026-06-28', 'День Конституції'],
  ['2026-07-15', 'День Української Державності'],
  ['2026-08-24', 'День Незалежності'],
  ['2026-10-01', 'День захисників і захисниць України'],
  ['2026-12-25', 'Різдво Христове'],
  ['2027-01-01', 'Новий рік'],
  ['2027-03-08', 'Міжнародний жіночий день'],
  ['2027-05-01', 'День праці'],
  ['2027-05-02', 'Великдень'],
  ['2027-05-08', 'День пам’яті та перемоги над нацизмом'],
  ['2027-06-20', 'Трійця'],
  ['2027-06-28', 'День Конституції'],
  ['2027-07-15', 'День Української Державності'],
  ['2027-08-24', 'День Незалежності'],
  ['2027-10-01', 'День захисників і захисниць України'],
  ['2027-12-25', 'Різдво Христове'],
]
