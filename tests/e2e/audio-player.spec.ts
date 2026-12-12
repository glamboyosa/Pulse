import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'

import { db, signUpBusiness } from './support'
import type { Page } from '@playwright/test'

const voice = readFileSync('tests/e2e/fixtures/feedback.wav')

/** Signs up a business with one voice note and opens it. */
const openNote = async (page: Page) => {
  // Recordings live in R2; any signed link plays the test recording.
  await page.route(
    (url) => url.searchParams.has('X-Amz-Signature'),
    (route) =>
      route.fulfill({
        status: 206,
        headers: {
          'Accept-Ranges': 'bytes',
          'Content-Range': `bytes 0-${voice.length - 1}/${voice.length}`,
        },
        body: voice,
        contentType: 'audio/wav',
      }),
  )
  const run = `player-${Date.now().toString(36)}`
  const email = `delivered+${run}@resend.dev`
  await signUpBusiness(page, email, `e2e-${run}`)
  const { rows } = await db.query<{ id: string }>(
    `with spot as (
       insert into spots (user_id, name, slug) select id, 'Table 6', 'table-6' from users where email = $1
       returning id, user_id
     )
     insert into feedback (user_id, status, sentiment, transcript, summary, customer_name, audio_key, language, themes, spot_id)
     select user_id, 'ready', 'negative', 'The plantain was perfect, but we waited half an hour for lunch.',
       'Keep the plantain. Cut the 30-minute wait for lunch.', 'Nene', 'test/nene.wav', 'English', array['food quality','wait time'], id
     from spot returning id`,
    [email],
  )
  await page.goto(`/feedback/${rows[0].id}`)
  return rows[0].id
}

const filledBars = (page: Page) =>
  page
    .locator('span.will-change-transform')
    .evaluateAll(
      (bars) =>
        bars.filter((bar) => getComputedStyle(bar).opacity === '1').length,
    )

test('an owner plays and seeks from a single waveform', async ({ page }) => {
  await openNote(page)
  const play = page.getByRole('button', { name: 'Play the recording' })
  await expect(play).toBeVisible()
  await expect(page.locator('audio[controls]')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Wobble' })).toHaveCount(0)
  await expect(page.getByText(/Table 6 · English/)).toBeVisible()
  await expect(page.getByText(/Keep the plantain/)).toBeVisible()
  await expect(page.getByText(/The plantain was perfect/)).toBeVisible()
  await expect(page.getByText(/didn't leave a way to reply/)).toBeVisible()
  await expect(page.getByText('wait time')).toBeVisible()
  expect(await filledBars(page)).toBe(0)
  await play.click()
  await expect(
    page.getByRole('button', { name: 'Pause the recording' }),
  ).toBeVisible()
  await expect
    .poll(() =>
      page.locator('audio').evaluate((audio: HTMLAudioElement) => ({
        paused: audio.paused,
        moved: audio.currentTime > 0,
      })),
    )
    .toEqual({ paused: false, moved: true })
  // The waveform fills in as the recording plays.
  await expect.poll(() => filledBars(page)).toBeGreaterThan(0)

  await page.getByRole('button', { name: 'Pause the recording' }).click()
  const seek = page.getByRole('slider', { name: 'Seek recording' })
  await seek.click()
  const position = () =>
    page
      .locator('audio')
      .evaluate((audio: HTMLAudioElement) => audio.currentTime / audio.duration)
  await expect.poll(position).toBeCloseTo(0.5, 1)
  await seek.press('Home')
  await expect.poll(position).toBe(0)
  await seek.press('ArrowRight')
  await expect.poll(position).toBeGreaterThan(0)
  await expect(
    page.getByRole('button', { name: 'Add what they liked or didn’t' }),
  ).toBeVisible()
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true)
})

test('reduced motion still shows progress without stretching bars', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openNote(page)
  const transforms = () =>
    page
      .locator('span.will-change-transform')
      .evaluateAll((bars) => bars.map((bar) => getComputedStyle(bar).transform))
  await page.getByRole('button', { name: 'Play the recording' }).click()
  await expect.poll(() => filledBars(page)).toBeGreaterThan(0)
  const before = await transforms()
  await expect.poll(() => filledBars(page)).toBeGreaterThan(10)
  expect(await transforms()).toEqual(before)
})

test('the transcript and duration remain after audio expires', async ({
  page,
}) => {
  const id = await openNote(page)
  await db.query(
    'update feedback set audio_key = null, audio_url = null, duration = 42 where id = $1',
    [id],
  )
  await page.reload()
  await expect(page.getByText(/42 sec/)).toBeVisible()
  await expect(page.getByText(/The plantain was perfect/)).toBeVisible()
  await expect(
    page.getByRole('button', { name: 'Play the recording' }),
  ).toHaveCount(0)
})
