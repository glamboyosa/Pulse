import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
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

/** A paid order as the Polar webhook records it, crediting the pulses. */
const recordPurchase = (email: string, order: string) =>
  db.query(
    `with owner as (
       update users set pulses_remaining = pulses_remaining + 25
       where email = $1 returning id
     )
     insert into pulse_purchases (user_id, amount, price, stripe_payment_id)
     select id, 25, 900, $2 from owner`,
    [email, order],
  )

const pulsesLeft = (page: Page) =>
  page.locator('dt', { hasText: /^Pulses left$/ }).locator('+ dd')

test('pulses paid for show up when Polar records them after the owner is back', async ({
  page,
}, testInfo) => {
  const run = `${testInfo.project.name}-${Date.now().toString(36)}`
  const email = `delivered+${run}@resend.dev`
  await signUpBusiness(page, email, `e2e-r-${run}`)

  await page.goto(`/dashboard?payment=success&after=${Date.now()}`)
  await expect(pulsesLeft(page)).toHaveText('5')
  await recordPurchase(email, `e2e-order-${run}`)
  await expect(pulsesLeft(page)).toHaveText('30', { timeout: 10_000 })
  await expect(page).toHaveURL(/\/dashboard$/)
})

test('pulses paid for show up even if the owner opens Billing first', async ({
  page,
}, testInfo) => {
  const run = `${testInfo.project.name}-${Date.now().toString(36)}`
  const email = `delivered+${run}@resend.dev`
  await signUpBusiness(page, email, `e2e-rb-${run}`)

  await page.goto(`/dashboard?payment=success&after=${Date.now()}`)
  await expect(pulsesLeft(page)).toHaveText('5')
  // The first refresh shows the page is waiting for the purchase.
  await page.waitForRequest(
    (request) =>
      new URL(request.url()).pathname === '/dashboard' &&
      request.headers().rsc === '1' &&
      !request.headers()['next-router-prefetch'],
  )
  // Billing leaves the dashboard cached.
  await page.getByRole('link', { name: 'Billing' }).click()
  await expect(page.getByRole('heading', { name: 'Billing' })).toBeVisible()
  await recordPurchase(email, `e2e-order-${run}`)
  await expect(pulsesLeft(page)).toHaveText('30', { timeout: 10_000 })
  await page.getByRole('link', { name: 'Back to Dashboard' }).click()
  await expect(page).toHaveURL(/\/dashboard$/)
  await expect(pulsesLeft(page)).toHaveText('30')
})

test('a second purchase minutes after the first is waited for too', async ({
  page,
}, testInfo) => {
  const run = `${testInfo.project.name}-${Date.now().toString(36)}`
  const email = `delivered+${run}@resend.dev`
  await signUpBusiness(page, email, `e2e-r2-${run}`)
  await recordPurchase(email, `e2e-order-1-${run}`)
  // The second checkout starts just after the first purchase, by the
  // database's clock, which keeps microseconds that Date.now() drops.
  const { rows } = await db.query<{ after: string }>(
    `select (floor(extract(epoch from max(p.created_at)) * 1000) + 1)::bigint as after
     from pulse_purchases p join users u on u.id = p.user_id where u.email = $1`,
    [email],
  )

  await page.goto(`/dashboard?payment=success&after=${rows[0].after}`)
  await expect(pulsesLeft(page)).toHaveText('30')
  await recordPurchase(email, `e2e-order-2-${run}`)
  await expect(pulsesLeft(page)).toHaveText('55', { timeout: 10_000 })
})

test('a return after Polar recorded the purchase just tidies the address', async ({
  page,
}, testInfo) => {
  const run = `${testInfo.project.name}-${Date.now().toString(36)}`
  const email = `delivered+${run}@resend.dev`
  await signUpBusiness(page, email, `e2e-p-${run}`)
  // The checkout started a moment before Polar recorded it.
  const after = Date.now() - 1_000
  await recordPurchase(email, `e2e-order-${run}`)

  await page.goto(`/dashboard?payment=success&after=${after}`)
  await expect(page).toHaveURL(/\/dashboard$/)
  await expect(pulsesLeft(page)).toHaveText('30')
})
