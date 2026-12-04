import { expect, test } from '@playwright/test'
import { signUpBusiness } from './support'

test('icon buttons name themselves on hover and keyboard focus, and stay quiet on touch', async ({
  page,
}, testInfo) => {
  const run = `${testInfo.project.name}-${Date.now().toString(36)}`
  await signUpBusiness(
    page,
    `delivered+tooltips-${run}@resend.dev`,
    `e2e-tooltips-${run}`,
  )

  await page.getByLabel('New branch or table name').fill('Table 4')
  await page.getByRole('button', { name: 'ADD' }).click()
  const copy = page.getByRole('button', { name: 'Copy link for Table 4' })
  // A closing tooltip stays in the page while it fades, so look each up by name.
  const tooltip = (name: string) => page.getByRole('tooltip', { name })

  if (testInfo.project.use.hasTouch) {
    // Touch has no hover: a tap acts and shows no tooltip.
    await copy.tap()
    await expect(page.getByText(/^(Copied|Couldn't copy)$/)).toBeVisible()
    await expect(page.getByRole('tooltip')).toHaveCount(0)
    return
  }

  await copy.hover()
  await expect(tooltip('Copy link')).toBeVisible()

  await page.getByRole('link', { name: 'Billing' }).focus()
  await expect(tooltip('Billing')).toBeVisible()
  await page.keyboard.press('Tab')
  await expect(tooltip('Feedback page settings')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(tooltip('Feedback page settings')).toHaveCount(0)

  // Colour swatches: arrowing selects the next one and names it.
  await page.goto('/settings')
  await page.getByRole('radio', { name: 'black' }).focus()
  await expect(tooltip('Black')).toBeVisible()
  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('radio', { name: 'red' })).toBeChecked()
  await expect(tooltip('Red')).toBeVisible()
})
