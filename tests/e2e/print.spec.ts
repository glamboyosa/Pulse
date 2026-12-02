import { expect, test } from '@playwright/test'

import { db, signUpBusiness } from './support'
import type { Page } from '@playwright/test'

/** Opens a labelled Select and chooses an option by its text. */
const pick = async (page: Page, label: string, option: string) => {
  await page.getByLabel(label, { exact: true }).click()
  await page.getByRole('option', { name: option, exact: true }).click()
}

/** The page count a PDF declares in its page tree. */
const pageCount = (pdf: Buffer) =>
  Number(
    /\/Type\s*\/Pages[^>]*\/Count\s+(\d+)/.exec(pdf.toString('latin1'))?.[1],
  )

/** True when every card's content fits inside it, with nothing clipped. */
const cardsFit = (page: Page) =>
  page
    .locator('[data-print-card]')
    .evaluateAll((cards) =>
      cards.every(
        (card) =>
          card.scrollHeight <= card.clientHeight + 1 &&
          card.scrollWidth <= card.clientWidth + 1,
      ),
    )

test('the owner prints table tents and stickers as an A4 PDF', async ({
  page,
}, testInfo) => {
  const run = `${testInfo.project.name}-${Date.now().toString(36)}`
  const code = `e2e-print-${run}`
  const email = `delivered+print-${run}@resend.dev`
  await signUpBusiness(page, email, code)

  await test.step('typing the next spot while one saves keeps what was typed', async () => {
    let release = () => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    await page.route('**/api/spots', async (route) => {
      if (route.request().method() === 'POST') await held
      await route.continue()
    })
    await page.getByLabel('New branch or table name').fill('Table 4')
    await page.getByRole('button', { name: 'ADD' }).click()
    await page.getByLabel('New branch or table name').fill('Bar')
    release()
    await expect(
      page.getByRole('link', { name: 'Print table tents for Table 4' }),
    ).toBeVisible()
    await expect(page.getByLabel('New branch or table name')).toHaveValue('Bar')
    await page.unroute('**/api/spots')
    await page.getByRole('button', { name: 'ADD' }).click()
    await expect(
      page.getByRole('link', { name: 'Print table tents for Bar' }),
    ).toBeVisible()
  })

  await test.step('a spot row prints that spot', async () => {
    await page.getByRole('link', { name: 'Print table tents for Bar' }).click()
    await page.waitForURL('**/print?spot=bar')
    await expect(page.locator('[data-print-url]').first()).toHaveText(
      new RegExp(`/f/${code}\\?spot=bar$`),
    )
  })

  await test.step('an unknown spot falls back to the main code', async () => {
    await page.goto('/print?spot=nope')
    await expect(page.locator('[data-print-url]').first()).toHaveText(
      new RegExp(`/f/${code}$`),
    )
  })

  await test.step('tents: both faces carry the code, one A4 page per spot', async () => {
    await page.goto('/dashboard')
    await page
      .getByRole('link', { name: 'PRINT TABLE TENTS', exact: true })
      .click()
    await page.waitForURL('**/print')
    await expect(
      page
        .getByRole('region', { name: 'Table tent main code' })
        .locator('[data-print-url]'),
    ).toHaveCount(2)
    await pick(page, 'QR code', 'Every branch & table')
    await expect(
      page.getByRole('region', { name: /^Table tent / }),
    ).toHaveCount(2)
    if (testInfo.project.name === 'desktop') {
      expect(pageCount(await page.pdf({ preferCSSPageSize: true }))).toBe(2)
    }
  })

  await test.step('stickers: six of one code on a sheet', async () => {
    await pick(page, 'Layout', 'Stickers, 6 per sheet')
    await pick(page, 'QR code', 'Table 4')
    const sheet = page.getByRole('region', { name: 'Sticker sheet 1' })
    await expect(sheet.locator('[data-print-url]')).toHaveCount(6)
    await expect(sheet.locator('[data-print-url]').first()).toHaveText(
      new RegExp(`/f/${code}\\?spot=table-4$`),
    )
    if (testInfo.project.name === 'desktop') {
      expect(pageCount(await page.pdf({ preferCSSPageSize: true }))).toBe(1)
    }
  })

  await test.step('the accent frames the code and the owner words the line under it', async () => {
    await db.query(`update users set accent_color = 'green' where email = $1`, [
      email,
    ])
    await page.reload()
    const firstCard = page.locator('[data-print-card]').first()
    await expect(firstCard.locator('[data-print-qr]')).toHaveCSS(
      'border-top-color',
      'rgb(21, 128, 61)',
    )
    await expect(firstCard.locator('[data-print-prompt]')).toHaveText(
      'Scan and tell us in a quick voice note. No app needed.',
    )
    await page
      .getByLabel('Line under the QR code')
      .fill('Scan to tell the chef how it was')
    await expect(page.locator('[data-print-prompt]')).toHaveText(
      Array(2).fill('Scan to tell the chef how it was'),
    )
    // The next table's tents, printed from its own row, say the same.
    await page.goto('/print?spot=bar')
    await expect(
      page.locator('[data-print-card]').first().locator('[data-print-prompt]'),
    ).toHaveText('Scan to tell the chef how it was')
    // Clearing the line brings the default back rather than printing nothing.
    await page.getByLabel('Line under the QR code').fill('  ')
    await expect(firstCard.locator('[data-print-prompt]')).toHaveText(
      'Scan and tell us in a quick voice note. No app needed.',
    )
  })

  await test.step('the longest question and a long name still fit every card', async () => {
    await db.query(
      `update users set feedback_question = $2, business_name = $3 where email = $1`,
      [
        email,
        // Exactly the 120-character limit, with one long unbroken word.
        'How was everything tonight at Supercalifragilisticexpialidocious, from the welcome to the food, drinks and the service?x',
        'The Extraordinarily Long Named Neighbourhood Kitchen and Cocktail Bar',
      ],
    )
    // A spot's tents carry its name too, the tallest card there is.
    await page.goto('/print?spot=table-4')
    await page.getByLabel('Line under the QR code').fill('W'.repeat(80))
    for (const layout of [
      'Table tent (folds in half)',
      'Stickers, 6 per sheet',
    ]) {
      // The toolbar is hidden in print, so choose the layout first.
      await page.emulateMedia({ media: 'screen' })
      await pick(page, 'Layout', layout)
      await page.emulateMedia({ media: 'print' })
      expect(await cardsFit(page), layout).toBe(true)
    }
  })
})
