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

test('a dropped reply retries the same recording without another decode', async ({
  context,
}) => {
  const code = await business()
  const page = await customerWithVoice(context)
  await page.addInitScript(() => {
    const decode = AudioContext.prototype.decodeAudioData
    AudioContext.prototype.decodeAudioData = function (...args) {
      performance.mark('audio-decode')
      return decode.apply(this, args)
    }
  })
  const attempts: Array<FormData> = []
  await page.route('**/api/feedback/submit', async (route) => {
    const request = route.request()
    const form = await new Response(new Uint8Array(request.postDataBuffer()!), {
      headers: request.headers(),
    }).formData()
    attempts.push(form)
    if (attempts.length === 1) return route.abort()
    return route.fulfill({
      json: { success: true, feedbackId: crypto.randomUUID() },
    })
  })
  await page.goto('/f/' + code)
  await page.getByRole('button', { name: /start recording/i }).click()
  await page.waitForTimeout(1200)
  await page.getByRole('button', { name: /stop recording/i }).click()
  const send = page.getByRole('button', { name: /send feedback/i })
  await expect(send).toBeVisible()
  const decodes = () =>
    page.evaluate(() => performance.getEntriesByName('audio-decode').length)
  await expect.poll(decodes).toBe(2)
  await send.click()
  await expect(page.getByText(/your recording didn't send/i)).toBeVisible()
  await send.click()
  await expect(page.getByText('Thank you!', { exact: true })).toBeVisible()
  expect(await decodes()).toBe(2)
  expect(attempts).toHaveLength(2)
  expect(attempts[0].get('submissionId')).toBeTruthy()
  expect(attempts[1].get('submissionId')).toBe(attempts[0].get('submissionId'))
  expect(attempts[1].get('loudness')).toBe(attempts[0].get('loudness'))
})
