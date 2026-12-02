import { expect, test } from '@playwright/test'
import { db, signUpBusiness } from './support'

test('an owner sees their balance and a purchase on Billing', async ({
  page,
}, testInfo) => {
  const run = `${testInfo.project.name}-${Date.now().toString(36)}`
  const email = `delivered+${run}@resend.dev`
  await signUpBusiness(page, email, `e2e-b-${run}`)
  // A paid order as the Polar webhook records it; tests/billing.test.ts
  // covers crediting.
  await db.query(
    `with owner as (
       update users set pulses_remaining = pulses_remaining + 25
       where email = $1 returning id
     )
     insert into pulse_purchases (user_id, amount, price, stripe_payment_id)
     select id, 25, 900, $2 from owner`,
    [email, `e2e-order-${run}`],
  )

  await page.getByRole('link', { name: 'Billing' }).click()
  await expect(page.getByRole('heading', { name: 'Billing' })).toBeVisible()
  await expect(page.getByText('Pulses left').locator('..')).toContainText('30')
  await expect(page.getByRole('row', { name: /25 \$9/ })).toBeVisible()
  await expect(
    page.getByText('we never see or store your card details'),
  ).toBeVisible()
  await expect(
    page.getByRole('button', { name: 'Receipts and invoices' }),
  ).toBeVisible()
  await page.getByRole('link', { name: 'Buy more pulses' }).click()
  await page.waitForURL('**/buy-pulses')
})
