import { AxeBuilder } from '@axe-core/playwright'
import { expect, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { API_URL, CLOCK_SECRET, WEB_URL } from './settings.ts'

/** Moves the shifted clock of the whole stack. */
export async function setClock(now: string): Promise<void> {
  const response = await fetch(`${API_URL}/test/clock`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', 'x-test-secret': CLOCK_SECRET },
    body: JSON.stringify({ now }),
  })
  expect(response.status, 'is the stack up with infra/compose.e2e.yaml?').toBe(204)
}

/**
 * axe runs as a script in the page, which the scenario's pages do not allow. The same address is
 * therefore opened once more with scripts on and the same session, and checked there.
 */
export async function withScripts(
  browser: Browser,
  page: Page,
  check: (copy: Page) => Promise<void>,
): Promise<void> {
  const context: BrowserContext = await browser.newContext({
    baseURL: WEB_URL,
    javaScriptEnabled: true,
    locale: 'uk-UA',
    storageState: await page.context().storageState(),
  })
  try {
    const copy = await context.newPage()
    await copy.goto(page.url())
    await check(copy)
  } finally {
    await context.close()
  }
}

export async function audit(browser: Browser, page: Page): Promise<void> {
  await withScripts(browser, page, async (copy) => {
    await expect(copy.getByRole('heading', { level: 1 })).toBeVisible()
    const { violations } = await new AxeBuilder({ page: copy }).analyze()
    const found = violations.map(({ id, nodes }) => ({ id, targets: nodes.map((n) => n.target) }))
    expect(found, new URL(copy.url()).pathname).toEqual([])
  })
}

export async function signIn(page: Page, option: string): Promise<void> {
  await page.context().clearCookies()
  await page.goto('/login')
  const form = page.getByRole('form', { name: 'Вхід до системи' })
  await form.getByRole('combobox', { name: 'Користувач' }).selectOption({ label: option })
  await form.getByRole('button', { name: 'Увійти' }).click()
  await expect(page.getByRole('button', { name: 'Вийти' })).toBeVisible()
}

export async function expectNotice(page: Page, text: string): Promise<void> {
  // A page may show a state of its own as a status too.
  await expect(page.getByRole('status').filter({ hasText: text })).toBeVisible()
}

/**
 * Opens the address again until the worker's result is there. A new visit, not a reload: a reload
 * after a form without scripts would send the form again.
 */
export async function eventually(
  page: Page,
  path: string,
  check: () => Promise<void>,
): Promise<void> {
  await expect(async () => {
    await page.goto(path)
    await check()
  }).toPass({ timeout: 90_000 })
}

/** Money (2 decimals) or a volume (3) as shown, in whole smallest units. */
export function units(text: string): number {
  const digits = Number(text.replaceAll(/\D/g, ''))
  return /^\s*[-−]/.test(text) ? -digits : digits
}

/** What is typed into a field for a whole number of smallest units. */
export function typed(value: number, scale: number): string {
  const digits = String(value).padStart(scale + 1, '0')
  return `${digits.slice(0, -scale)},${digits.slice(-scale)}`
}
