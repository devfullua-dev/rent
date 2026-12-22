/**
 * December 2026, the open month of the seed: readings, the manager's decision, a bank statement,
 * closing, and what residents see afterwards. Needs a freshly seeded stack.
 */
import { expect, test, type Browser, type Locator, type Page } from '@playwright/test'
import {
  audit,
  eventually,
  expectNotice,
  setClock,
  signIn,
  typed,
  units,
  withScripts,
} from './helpers.ts'

test.describe.configure({ mode: 'serial' })

// Seed names are computed from the flat's index (packages/db/src/seed/data.ts).
const RESIDENT = 'Власник: Марія Бойко' // account 0002
const DEBTOR = 'Власник: Сергій Ткаченко' // account 0003
const MANAGER = 'Керуючий: Керуючий будинку 1'
const ACCOUNTANT = 'Бухгалтер: Бухгалтер Оксана'

const STATEMENTS = '/accounting/statements'
const PERIOD = '/accounting/2026-12'
const HEADER = 'date;amount;reference;purpose'
const KNOWN = '18.12.2026;100,00;E2E-0001;Квартплата ЛС 0002'
const STATEMENT = [HEADER, KNOWN, '18.12.2026;250,50;E2E-0002;оплата за квартиру'].join('\n')
const OVERLAPPING = [HEADER, KNOWN, '19.12.2026;75,00;E2E-0003;о/р 0004'].join('\n')

/** What November's receipt of account 0002 asked for before the correction of a closed month. */
let novemberBilled = 0

async function expectOneA4Page(browser: Browser, page: Page): Promise<void> {
  await withScripts(browser, page, async (copy) => {
    const pdf = await copy.pdf({ format: 'A4', printBackground: true })
    expect(pdf.toString('latin1').match(/\/Type\s*\/Page(?!s)/g)).toHaveLength(1)
  })
}

async function submitReading(page: Page, meter: string, extra: number): Promise<void> {
  // A fresh visit: the notice of an earlier submission must not answer for this one.
  await page.goto('/account')
  const row = page.getByRole('row', { name: new RegExp(meter) })
  // Cells after the row header: account, previous, submitted, status.
  const previous = units(await row.getByRole('cell').nth(1).innerText())
  const form = page.getByRole('form', { name: `Подати показання: ${meter}` })
  await form
    .getByRole('textbox', { name: `Показання, м³ (${meter})` })
    .fill(typed(previous + extra, 3))
  await form.getByRole('button', { name: 'Надіслати показання' }).click()
  await expectNotice(page, 'Показання отримано.')
}

async function upload(page: Page, name: string, content: string): Promise<void> {
  await page.goto(STATEMENTS)
  const form = page.getByRole('form', { name: 'Завантаження виписки' })
  await form
    .getByRole('button', { name: 'Файл виписки (CSV)' })
    .setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(content, 'utf8') })
  await form.getByRole('button', { name: 'Завантажити виписку' }).click()
  await expectNotice(page, 'Виписку прийнято.')
}

const uploads = (page: Page): Locator =>
  page.getByRole('table', { name: 'Завантажені виписки' }).getByRole('row', {
    name: /Очікує розбору|Розібрано|Відхилено/,
  })

/** Rows, added, duplicates, unrecognised. */
const parsed = (page: Page, counts: string): Locator =>
  uploads(page).and(page.getByRole('row', { name: new RegExp(`Розібрано ${counts} Немає`) }))

/** Gives one waiting payment to the accounts, in the given shares. */
async function allocate(
  page: Page,
  reference: string,
  shares: { account: string; amount: number }[],
): Promise<void> {
  const form = page.getByRole('form', { name: `Рознесення платежу ${reference}`, exact: true })
  for (const [position, { account, amount }] of shares.entries()) {
    const select = form.getByRole('combobox', { name: `Особовий рахунок ${String(position + 1)}` })
    const option = select.getByRole('option', { name: new RegExp(`^${account} — `) })
    await select.selectOption((await option.getAttribute('value')) ?? '')
    await form
      .getByRole('textbox', { name: `Сума ${String(position + 1)}, грн` })
      .fill(typed(amount, 2))
  }
  await form.getByRole('button', { name: `Рознести платіж ${reference}`, exact: true }).click()
  await expectNotice(page, 'Платіж рознесено.')
  await expect(form).toHaveCount(0)
}

/** The seed leaves its own unrecognised payments of the month; its reference ends in the account. */
async function allocateSeeded(page: Page): Promise<void> {
  // Counted on a freshly loaded page: a count does not wait for a navigation to finish.
  await page.goto(STATEMENTS)
  const cards = page.getByRole('article', { name: /^Платіж SEED-/ })
  for (let left = await cards.count(); left > 0; left -= 1) {
    const card = cards.first()
    const heading = await card.getByRole('heading').innerText()
    const reference = heading.replace('Платіж ', '').trim()
    // Definitions: the date, the purpose, what is left.
    const rest = units(await card.getByRole('definition').nth(2).innerText())
    await allocate(page, reference, [{ account: reference.slice(-4), amount: rest }])
  }
  await page.goto(STATEMENTS)
  await expect(page.getByRole('region', { name: 'Нерозпізнані платежі' })).toContainText(
    'Нерозподілених платежів немає.',
  )
}

async function openReceipt(page: Page, month: string, account: string): Promise<Locator> {
  await page.goto('/account')
  await page
    .getByRole('link', { name: new RegExp(`^Квитанція за ${month}.*рахунок ${account}$`) })
    .click()
  const table = page.getByRole('table', { name: 'Нарахування та оплати' })
  await expect(table).toBeVisible()
  return table
}

const amountOf = async (table: Locator, line: RegExp): Promise<number> =>
  units(await table.getByRole('row', { name: line }).getByRole('cell').innerText())

/** Every line of a receipt, the debt and the payments included, adds up to what is to pay. */
async function expectAddsUp(table: Locator): Promise<void> {
  const amounts = (await table.getByRole('cell').allInnerTexts()).map(units)
  const total = amounts.pop()
  expect(amounts.reduce((sum, amount) => sum + amount, 0)).toBe(total)
}

test('a resident submits readings, one of them anomalous', async ({ browser, page }) => {
  await setClock('2026-12-22T10:00:00Z')
  await page.goto('/login')
  await audit(browser, page)
  // The language switches and switches back, without scripts.
  await page.getByRole('button', { name: 'English' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible()
  await page.getByRole('button', { name: 'Українська' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Вхід' })).toBeVisible()
  await signIn(page, RESIDENT)
  await submitReading(page, 'Холодна вода, № C-0002', 500_000)
  await expect(page.getByRole('row', { name: /№ C-0002/ })).toContainText(
    'Чекає на рішення керуючого',
  )
  await submitReading(page, 'Гаряча вода, № H-0002', 1000)
  await expect(page.getByRole('row', { name: /№ H-0002/ })).toContainText('Прийнято')
  await audit(browser, page)
})

test('the manager confirms the anomalous reading', async ({ browser, page }) => {
  await signIn(page, MANAGER)
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1, name: /^Будинок 1:/ })).toBeVisible()
  await audit(browser, page)
  await page.getByRole('button', { name: /^Прийняти: кв\. 2, холодна вода/ }).click()
  await expectNotice(page, 'Показання прийнято.')
  // The seed has a mistyped reading waiting as well; it would keep the period open.
  const house = page.url().split('?')[0] ?? ''
  await page.goto(house)
  const rejections = page.getByRole('button', { name: /^Відхилити: / })
  for (let left = await rejections.count(); left > 0; left -= 1) {
    await rejections.first().click()
    await expect(rejections).toHaveCount(left - 1)
    await expectNotice(page, 'Показання відхилено.')
  }
  await page.goto(house)
  await expect(page.getByRole('region', { name: 'Аномальні показання' })).toContainText(
    'Немає показань, що чекають рішення.',
  )
})

test('the accountant uploads a statement twice and allocates the rest', async ({
  browser,
  page,
}) => {
  await signIn(page, ACCOUNTANT)
  // The seed has statements of its own.
  await page.goto(STATEMENTS)
  const before = await uploads(page).count()
  await upload(page, 'december.csv', STATEMENT)
  await eventually(page, STATEMENTS, async () => {
    await expect(parsed(page, '2 2 0 1')).toHaveCount(1, { timeout: 1000 })
  })
  await upload(page, 'december.csv', STATEMENT)
  await expect(uploads(page)).toHaveCount(before + 1)
  await upload(page, 'december-more.csv', OVERLAPPING)
  await eventually(page, STATEMENTS, async () => {
    await expect(parsed(page, '2 1 1 0')).toHaveCount(1, { timeout: 1000 })
  })
  await audit(browser, page)
  await allocate(page, 'E2E-0002', [
    { account: '0002', amount: 10_000 },
    { account: '0004', amount: 15_050 },
  ])
  await allocateSeeded(page)
})

test('the manager corrects a closed month, after a refusal at the field', async ({
  browser,
  page,
}) => {
  await signIn(page, RESIDENT)
  novemberBilled = await amountOf(await openReceipt(page, 'листопад 2026', '0002'), /^До сплати/)
  await signIn(page, MANAGER)
  await page.goto('/')
  const apartments = page.getByRole('table', { name: 'Квартири будинку' })
  const flat = apartments
    .getByRole('row')
    .filter({ has: page.getByRole('rowheader', { name: '2', exact: true }) })
  // Cells after the row header: entrance, area, residents.
  const area = units(await flat.getByRole('cell').nth(1).innerText())
  const residents = Number(await flat.getByRole('cell').nth(2).innerText())
  const form = page.getByRole('form', { name: 'Виправити площу або кількість мешканців' })
  await form.getByRole('combobox', { name: 'Квартира' }).selectOption({ label: 'Квартира 2' })
  await form.getByLabel('Діє з').fill('2026-11-01')
  await form.getByRole('textbox', { name: 'Площа, м²' }).fill(typed(area, 2))
  await form.getByRole('textbox', { name: 'Кількість зареєстрованих' }).fill(String(residents + 1))
  const save = form.getByRole('button', { name: 'Зберегти площу та мешканців' })
  await save.click()
  // Without a reason: the error is at the field and what was typed is still there.
  const reason = form.getByRole('textbox', { name: 'Причина' })
  await expect(reason).toHaveAttribute('aria-invalid', 'true')
  await expect(reason).toHaveAccessibleDescription(/Заповніть поле/)
  await expect(form.getByRole('textbox', { name: 'Кількість зареєстрованих' })).toHaveValue(
    String(residents + 1),
  )
  await audit(browser, page)
  await reason.fill('Зареєструвався ще один мешканець')
  await save.click()
  await expectNotice(page, 'Виправлення збережено.')
  await expect(flat.getByRole('cell').nth(2)).toHaveText(String(residents + 1))
})

test('the accountant calculates and closes December', async ({ browser, page }) => {
  await setClock('2027-01-02T10:00:00Z')
  await signIn(page, ACCOUNTANT)
  await page.goto(PERIOD)
  // The open month has its own forms; the closed one is checked again below.
  await audit(browser, page)
  await page
    .getByRole('form', { name: 'Розрахунок періоду' })
    .getByRole('button', { name: 'Розрахувати' })
    .click()
  await expectNotice(page, 'Розрахунок замовлено.')
  const close = page.getByRole('button', { name: 'Закрити період' })
  await eventually(page, PERIOD, async () => {
    await expect(close).toBeVisible({ timeout: 1000 })
  })
  await close.click()
  await expectNotice(page, 'Період закрито.')
  await expect(close).toHaveCount(0)
  await audit(browser, page)
  const download = page.waitForEvent('download')
  await page.getByRole('link', { name: 'Завантажити квитанції (CSV)' }).click()
  expect(await (await download).failure()).toBeNull()
})

test('residents see the payments, the receipt and the notifications once', async ({
  browser,
  page,
}) => {
  await signIn(page, RESIDENT)
  await page.goto('/account')
  await expect(page.getByRole('row', { name: /E2E-0001/ })).toHaveCount(1)
  await expect(page.getByRole('row', { name: /E2E-0002/ })).toHaveCount(1)
  const november = await openReceipt(page, 'листопад 2026', '0002')
  const billed = await amountOf(november, /^До сплати/)
  // The closed receipt did not change; the correction shows in the month that was open.
  expect(billed).toBe(novemberBilled)
  const december = await openReceipt(page, 'грудень 2026', '0002')
  expect(await amountOf(december, /^Борг на початок періоду/)).toBe(billed)
  // The seed pays November in full; this run adds 100.00 and 100.00 of the split payment.
  expect(await amountOf(december, /^Оплати за період/)).toBe(-(billed + 20_000))
  await expect(
    december.getByRole('row', { name: /^Перерахунок: .*листопад 2026/ }),
  ).not.toHaveCount(0)
  await expectAddsUp(december)
  await audit(browser, page)
  await expectOneA4Page(browser, page)
  await page.goto('/notifications')
  await expect(
    page.getByRole('link', { name: /^Квитанція за грудень 2026.*готова, рахунок 0002/ }),
  ).toHaveCount(1)
  await expect(page.getByRole('row', { name: /Оплату отримано: 100,00\s.*0002/ })).toHaveCount(2)
  await expect(
    page.getByRole('row', { name: /Подайте показання лічильників за грудень 2026/ }),
  ).toHaveCount(1)
  await audit(browser, page)
})

test('the penalty is right and the printed receipt is one A4 page', async ({ browser, page }) => {
  await signIn(page, DEBTOR)
  const october = await openReceipt(page, 'жовтень 2026', '0003')
  const unpaid = await amountOf(october, /^До сплати/)
  const december = await openReceipt(page, 'грудень 2026', '0003')
  // By the seed, account 0003 paid everything up to September in time and nothing in November.
  // So October's receipt is all principal, overdue from 21 November: 10 days (21 to 30) at
  // 0.05 % a day, rounded once, billed in December.
  const expected = Math.round((unpaid * 500 * 10) / 1_000_000)
  expect(await amountOf(december, /^Пеня за листопад 2026/)).toBe(expected)
  await expectAddsUp(december)
  await audit(browser, page)
  await expectOneA4Page(browser, page)
})
