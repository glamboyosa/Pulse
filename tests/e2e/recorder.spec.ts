import { expect, test } from '@playwright/test'

import { customerWithVoice, db } from './support'

const HOLD_CLOSER = 'Hold the phone closer.'

const business = async () => {
  const code = `e2e-room-${Date.now()}`
  await db.query(
    `insert into users (email, business_name, unique_code, is_verified, pulses_remaining)
     values ($1, $2, $3, true, 5)`,
    [`${code}@example.test`, 'Test Cafe 130', code],
  )
  return code
}

test('a guest drowned out by a loud room is asked to hold the phone closer', async ({
  context,
}) => {
  const code = await business()
  const page = await customerWithVoice(
    context,
    'tests/e2e/fixtures/feedback-loud-room.wav',
  )
  await page.goto(`/f/${code}`)
  await page.getByRole('button', { name: 'START RECORDING' }).click()
  await expect(page.getByText(HOLD_CLOSER)).toBeVisible({ timeout: 6000 })
  await expect(page.getByText(/Recording… stops on its own/)).toHaveCount(0)
})

test('a guest who is heard clearly sees no warning', async ({ context }) => {
  const code = await business()
  const page = await customerWithVoice(context)
  await page.goto(`/f/${code}`)
  await page.getByRole('button', { name: 'START RECORDING' }).click()
  await expect(page.getByText(/Recording… stops on its own/)).toBeVisible()
  await page.waitForTimeout(5000)
  await expect(page.getByText(HOLD_CLOSER)).toHaveCount(0)
})
