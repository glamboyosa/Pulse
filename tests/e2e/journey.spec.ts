import { expect, test } from '@playwright/test'

import { customerWithVoice, db, signUpBusiness } from './support'

test('a business signs up, a customer leaves voice feedback, the owner hears it', async ({
  page,
  browser,
}, testInfo) => {
  const run = `${testInfo.project.name}-${Date.now().toString(36)}`
  const email = `delivered+${run}@resend.dev`
  const code = `e2e-${run}`

  await test.step('owner signs in with an emailed code and sets up', async () => {
    await signUpBusiness(page, email, code)
    await expect(
      page.getByRole('heading', { name: 'YOUR QR CODE' }),
    ).toBeVisible()
  })

  await test.step('owner brands the feedback page', async () => {
    await page.getByRole('link', { name: 'Feedback page settings' }).click()
    await page.waitForURL('**/settings')
    await page.getByLabel('YOUR QUESTION').fill('How was your meal tonight?')
    await page
      .locator('label', { has: page.getByRole('radio', { name: 'green' }) })
      .click()
    await expect(page.getByRole('radio', { name: 'green' })).toBeChecked()
    await page.getByLabel('THANK-YOU MESSAGE').fill('Show this for 10% off')
    await page
      .getByLabel('GOOGLE REVIEW LINK')
      .fill('https://g.page/r/test-review/review')
    await page.locator('#logo').setInputFiles('tests/e2e/fixtures/logo.png')
    // The upload goes to R2, which can take several seconds.
    await expect(page.getByRole('img', { name: /logo/ })).toBeVisible({
      timeout: 20_000,
    })
    await page.getByRole('button', { name: 'SAVE', exact: true }).click()
    await expect(
      page.getByRole('button', { name: 'SAVED', exact: true }),
    ).toBeVisible()
    await page.goto('/dashboard')
  })

  await test.step('owner adds a spot for the patio', async () => {
    // Until the first one, an example shows what a spot is for.
    const example = page.getByText(/branch gets its own QR code/)
    await expect(example).toBeVisible()
    await page.getByLabel('New branch or table name').fill('Patio')
    await page.getByRole('button', { name: 'ADD' }).click()
    await expect(
      page.getByRole('button', { name: 'Download QR code for Patio' }),
    ).toBeVisible()
    await expect(example).toHaveCount(0)
  })

  await test.step('a customer records, listens back and sends', async () => {
    const customer = await browser.newContext()
    const feedbackPage = await customerWithVoice(customer)
    await feedbackPage.goto(`/f/${code}?spot=patio`)
    await expect(feedbackPage.getByText('Patio')).toBeVisible()
    await expect(
      feedbackPage.getByRole('heading', { name: 'How was your meal tonight?' }),
    ).toBeVisible()
    // Voice first: the first screen is just the record button.
    await expect(feedbackPage.getByLabel('Your name (optional)')).toHaveCount(0)
    await feedbackPage.getByRole('button', { name: 'START RECORDING' }).click()
    await expect(
      feedbackPage.getByText(/Recording… stops on its own/),
    ).toBeVisible()
    await feedbackPage.waitForTimeout(7000)
    await feedbackPage.getByRole('button', { name: 'STOP' }).click()
    await expect(feedbackPage.getByLabel('Your recording')).toBeVisible()
    await feedbackPage.getByLabel('Your name (optional)').fill('Grace')
    await feedbackPage
      .getByLabel('Want a reply? Your email (optional)')
      .fill('grace@example.test')
    await feedbackPage.getByRole('button', { name: 'SEND FEEDBACK' }).click()
    // Sending uploads the recording to R2 first.
    await expect(feedbackPage.getByText('THANK YOU!')).toBeVisible({
      timeout: 20_000,
    })
    await expect(feedbackPage.getByText('Show this for 10% off')).toBeVisible()
    await expect(
      feedbackPage.getByRole('link', { name: 'Leave a Google review too' }),
    ).toHaveAttribute('href', 'https://g.page/r/test-review/review')
    await customer.close()
  })

  await test.step('the owner sees the transcript and can play the recording', async () => {
    await expect(async () => {
      await page.reload()
      await expect(page.getByText(/jollof/i).first()).toBeVisible({
        timeout: 2000,
      })
    }).toPass({ timeout: 90_000, intervals: [3000] })

    await expect(page.getByText('Grace').first()).toBeVisible()
    const { rows } = await db.query(
      `select f.status, f.sentiment, f.duration, u.pulses_remaining from feedback f
       join users u on u.id = f.user_id where u.email = $1`,
      [email],
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ status: 'ready', pulses_remaining: 4 })
    expect(['positive', 'neutral', 'negative']).toContain(rows[0].sentiment)
    expect(rows[0].duration).toBeGreaterThanOrEqual(5)

    await page.getByRole('button', { name: 'Play recording' }).click()
    await expect(
      page.getByRole('button', { name: 'Pause recording' }),
    ).toBeVisible()
    await expect(page.getByText(/couldn.t play/i)).toHaveCount(0)
  })

  await test.step('the feedback is tagged with its spot and can be filtered', async () => {
    // Once in the spots list, once as the tag on the feedback card.
    await expect(
      page.getByRole('listitem').filter({ hasText: /^Patio$/ }),
    ).toHaveCount(2)
    // A recording from the main QR code, with no spot.
    await db.query(
      `insert into feedback (user_id, status, customer_name, transcript, audio_key)
       select id, 'ready', 'Tunde', 'Good food.', 'dev/e2e/none.webm' from users where email = $1`,
      [email],
    )
    await page.reload()
    await expect(page.getByText('Tunde')).toBeVisible()

    await page.getByLabel('Left at', { exact: true }).click()
    await page.getByRole('option', { name: 'Patio' }).click()
    await expect(page.getByText('Grace').first()).toBeVisible()
    await expect(page.getByText('Tunde')).toHaveCount(0)
  })

  await test.step('the detail page shows the full transcript', async () => {
    await page.getByRole('link', { name: /^View transcript/ }).click()
    await page.waitForURL('**/feedback/**')
    await expect(page.getByText(/Hi, my name is Grace/)).toBeVisible()
    // The one-line summary and themes from the analysis sit above it.
    const { rows } = await db.query<{ summary: string; themes: Array<string> }>(
      `select f.summary, f.themes from feedback f join users u on u.id = f.user_id
       where u.email = $1 and f.customer_name = 'Grace'`,
      [email],
    )
    expect(rows[0].themes.length).toBeGreaterThan(0)
    await expect(page.getByText(rows[0].summary)).toBeVisible()
  })

  await test.step('the owner replies to Grace, who asked for one', async () => {
    // The owner never sees the customer's address.
    await expect(page.getByText('grace@example.test')).toHaveCount(0)
    await page
      .getByLabel('REPLY TO GRACE')
      .fill('Sorry about the wait, Grace. Your next jollof is on us.')
    await page.getByRole('button', { name: 'SEND REPLY' }).click()
    await expect(
      page.getByRole('heading', { name: 'YOUR REPLY' }),
    ).toBeVisible()
    await expect(page.getByText('Your next jollof is on us.')).toBeVisible()
    await expect(page.getByLabel('REPLY TO GRACE')).toHaveCount(0)
  })

  await test.step('a customer whose microphone is blocked can type instead', async () => {
    const customer = await browser.newContext()
    const feedbackPage = await customer.newPage()
    await feedbackPage.goto(`/f/${code}`)
    // Voice first: typing is offered only once the microphone is refused.
    await expect(
      feedbackPage.getByRole('button', { name: 'Prefer to type?' }),
    ).toHaveCount(0)
    await feedbackPage.evaluate(() => {
      navigator.mediaDevices.getUserMedia = () =>
        Promise.reject(new DOMException('Denied', 'NotAllowedError'))
    })
    await feedbackPage.getByRole('button', { name: 'START RECORDING' }).click()
    await feedbackPage.getByRole('button', { name: 'Prefer to type?' }).click()
    await feedbackPage
      .getByLabel('Your feedback')
      .fill('Music was far too loud to talk over.')
    await feedbackPage.getByRole('button', { name: 'SEND FEEDBACK' }).click()
    await expect(feedbackPage.getByText('THANK YOU!')).toBeVisible()
    await customer.close()

    await page.goto('/dashboard')
    await expect(async () => {
      await page.reload()
      await expect(page.getByText(/far too loud/).first()).toBeVisible({
        timeout: 2000,
      })
    }).toPass({ timeout: 60_000, intervals: [3000] })
    await expect(
      page.getByRole('listitem').filter({ hasText: /^Typed$/ }),
    ).toHaveCount(1)
  })

  await test.step('a business with no pulses left stops taking recordings', async () => {
    await db.query('update users set pulses_remaining = 0 where email = $1', [
      email,
    ])
    const customer = await browser.newContext()
    const feedbackPage = await customer.newPage()
    await feedbackPage.goto(`/f/${code}`)
    await expect(
      feedbackPage.getByText('NOT TAKING FEEDBACK RIGHT NOW'),
    ).toBeVisible()
    await customer.close()
  })

  await test.step('the buy page prices a custom amount at the pack rate', async () => {
    await page.goto('/buy-pulses')
    await expect(page.getByText('$9').first()).toBeVisible()
    await page.getByText('CUSTOM AMOUNT').click()
    await expect(page.getByText('50 pulses', { exact: true })).toBeVisible()
    // The total switches from the popular pack's $9 to 50 pulses at $0.32.
    await expect(
      page.getByText('50 pulses = 50 voice feedback submissions'),
    ).toBeVisible()
    await expect(page.getByText('$9')).toHaveCount(1)
    // The 50-pulse pack card, the custom slider and the total.
    await expect(page.getByText('$16')).toHaveCount(3)
  })

  await test.step('the owner deletes one piece of feedback', async () => {
    await page.goto('/dashboard')
    const before = await page
      .getByRole('link', { name: /^View transcript/ })
      .count()
    const total = page.locator('dt', { hasText: /^Feedback$/ }).locator('+ dd')
    await expect(total).toHaveText(String(before))
    await page
      .getByRole('link', { name: /^View transcript/ })
      .first()
      .click()
    await page.waitForURL('**/feedback/**')
    page.once('dialog', (dialog) => dialog.accept())
    await page.getByRole('button', { name: 'DELETE FEEDBACK' }).click()
    await page.waitForURL('**/dashboard')
    await expect(
      page.getByRole('link', { name: /^View transcript/ }),
    ).toHaveCount(before - 1)
    await expect(total).toHaveText(String(before - 1))
  })

  await test.step('the owner exports their data, then deletes the account', async () => {
    await page.goto('/settings')
    const download = page.waitForEvent('download')
    await page.getByRole('link', { name: 'EXPORT AS JSON' }).click()
    expect((await download).suggestedFilename()).toMatch(
      /^pulse-export-.+\.json$/,
    )

    const remove = page.getByRole('button', { name: 'DELETE MY ACCOUNT' })
    await expect(remove).toBeDisabled()
    await page.getByLabel(/^Type .+ to confirm$/).fill(code)
    await remove.click()
    await page.waitForURL((url) => url.pathname === '/')
    const { rows } = await db.query('select 1 from users where email = $1', [
      email,
    ])
    expect(rows).toHaveLength(0)
    await page.goto('/dashboard')
    await page.waitForURL(/\/login(\?|$)/)
  })
})
