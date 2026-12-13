import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

test('picking a place on the landing shows only its notes', async ({
  page,
}) => {
  const filter = page.getByLabel('Left at', { exact: true })

  await page.goto('/')
  await expect(filter).toHaveText('Manchester')
  await expect(page.getByText('The queue at the till')).toBeVisible()

  await page.getByRole('button', { name: 'Table 4', exact: true }).click()
  await expect(filter).toHaveText('Table 4')
  await expect(page.getByText('The table wobbled')).toBeVisible()
  await expect(page.getByText('The queue at the till')).toBeHidden()
  await expect(page.getByRole('status')).toHaveText(
    'Showing notes left at Table 4',
  )

  await filter.click()
  await page.getByRole('option', { name: 'Lekki' }).click()
  await expect(
    page.getByRole('button', { name: 'Lekki', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByText('Great jollof')).toBeVisible()
  await expect(page.getByText('The table wobbled')).toBeHidden()
})

test('copying each integration example preserves the displayed code', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  for (const [path, labels] of [
    ['/software', ['HTML']],
    ['/partners', ['JSON', 'cURL']],
  ] as const) {
    await page.goto(path)
    for (const language of labels) {
      const example = page
        .getByRole('figure')
        .filter({ has: page.getByText(language, { exact: true }) })
      const code = await example.locator('code').innerText()
      await example.getByRole('button', { name: /Copy/ }).click()
      await expect(example.getByText('Copied', { exact: true })).toBeVisible()
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
        code,
      )
    }
  }
})

test('public pages never scroll sideways, from phone to desktop', async ({
  page,
}) => {
  for (const path of [
    '/',
    '/software',
    '/partners',
    '/restaurants',
    '/compare/google-reviews',
  ]) {
    for (const width of [320, 390, 768, 1024, 1280]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(path)
      const overflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      )
      expect(overflow, `${path} at ${width}px`).toBe(0)
    }
  }
})

test('the example voice note plays itself, unless the visitor asks for less motion', async ({
  browser,
}) => {
  const filled = (page: Page) =>
    page
      .locator('#hero-example span.will-change-transform')
      .evaluateAll(
        (bars) =>
          bars.filter((bar) => getComputedStyle(bar).opacity === '1').length,
      )
  for (const reducedMotion of ['no-preference', 'reduce'] as const) {
    const context = await browser.newContext({ reducedMotion })
    const page = await context.newPage()
    await page.goto('/')
    await page.locator('#hero-example').scrollIntoViewIfNeeded()
    // Picking a customer always plays their note, whenever the first play ran.
    await page.getByRole('tab', { name: /Toke/ }).click()
    if (reducedMotion === 'reduce') {
      await page.waitForTimeout(1000)
      expect(await filled(page)).toBe(11)
    } else {
      await expect.poll(() => filled(page)).toBeGreaterThan(11)
    }
    await context.close()
  }
})

test('FAQ answers open and close from the keyboard', async ({ page }) => {
  await page.goto('/')
  const question = page.getByText('What is a pulse?', { exact: true })
  const answer = page.getByText(/^One piece of feedback:/)
  await expect(answer).toBeHidden()
  await question.press('Enter')
  await expect(answer).toBeVisible()
  await question.press('Space')
  await expect(answer).toBeHidden()
})

for (const id of ['spots', 'pricing', 'faq']) {
  test(`a shared #${id} link with UTM params lands below the sticky header`, async ({
    page,
  }) => {
    // Reduced motion makes the jump instant, so no in-between positions.
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto(`/?utm_source=test&utm_medium=share#${id}`)
    const header = page.getByRole('banner')
    const section = page.locator(`#${id}`)
    const gapBelowHeader = async () => {
      const headerBox = await header.boundingBox()
      const sectionBox = await section.boundingBox()
      return sectionBox!.y - (headerBox!.y + headerBox!.height)
    }
    // Waits for the jump to the section, then checks it isn't under the header.
    await expect.poll(gapBelowHeader).toBeLessThan(40)
    expect(await gapBelowHeader()).toBeGreaterThanOrEqual(0)
  })
}

test('header links jump to Spots, Features, Pricing and FAQ', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'Section links show from the md breakpoint')
  await page.goto('/')
  const nav = page.getByRole('navigation', { name: 'Main' })
  for (const [name, id] of [
    ['Spots', 'spots'],
    ['Features', 'features'],
    ['Pricing', 'pricing'],
    ['FAQ', 'faq'],
  ]) {
    await nav.getByRole('link', { name, exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`#${id}$`))
    await expect(page.locator(`#${id}`)).toBeInViewport()
  }
})
