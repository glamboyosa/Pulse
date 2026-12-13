import { beforeEach, describe, expect, it, vi } from 'vitest'

import { sendFeedbackReceivedEmail } from '@/lib/email/feedback-received'
import { sendPartnerLowPulseEmail } from '@/lib/email/partner-low-pulse'
import { sendWeeklyDigestEmail } from '@/lib/email/weekly-digest'
import { sendProductUpdateEmail } from '@/lib/email/product-update'
import { sendReplyToCustomer } from '@/lib/email/reply-to-customer'

const send = vi.hoisted(() => vi.fn())
vi.mock('@/lib/utils/resend', () => ({
  getResendClient: () => ({ emails: { send } }),
}))

type Sent = { subject: string; html: string; text: string }
const sent = (): Sent => send.mock.calls[0][0] as Sent

beforeEach(() => {
  send.mockReset()
  send.mockResolvedValue({ data: { id: 'email-1' }, error: null })
})

describe('feedback email', () => {
  it('turns negative feedback into an alert with the translation', async () => {
    await sendFeedbackReceivedEmail({
      to: 'owner@example.test',
      businessName: 'Test Cafe 130',
      feedbackId: 'f-1',
      sentiment: 'negative',
      summary: '<b>Service</b> was slow',
      transcript: 'The service was <script>x</script> slow.',
      language: 'French',
    })

    const email = sent()
    expect(email.subject).toBe('Unhappy customer: <b>Service</b> was slow')
    expect(email.html).toContain('An unhappy customer just left feedback')
    expect(email.html).toContain('Translated from French')
    expect(email.html).toContain('&lt;b&gt;Service&lt;/b&gt; was slow')
    expect(email.html).not.toContain('<b>Service</b>')
    expect(email.html).not.toContain('<script>')
  })

  it('keeps positive feedback calm and labels an English transcript plainly', async () => {
    await sendFeedbackReceivedEmail({
      to: 'owner@example.test',
      businessName: 'Test Cafe 130',
      feedbackId: 'f-2',
      customerName: 'Ada',
      sentiment: 'positive',
      summary: 'Loved the coffee.',
      transcript: 'Great coffee.',
      language: null,
    })

    const email = sent()
    expect(email.subject).toBe('New feedback from Ada: Loved the coffee.')
    expect(email.html).toContain('New feedback received')
    expect(email.html).toContain('Transcript:')
    expect(email.html).not.toContain('Translated from')
  })
})

describe('typed feedback email', () => {
  it('says the feedback was typed instead of showing a duration', async () => {
    await sendFeedbackReceivedEmail({
      to: 'owner@example.test',
      businessName: 'Test Cafe 130',
      feedbackId: 'f-3',
      sentiment: 'neutral',
      transcript: 'Music too loud.',
      duration: null,
      typed: true,
    })
    const email = sent()
    expect(email.text).toContain('Typed rather than recorded')
    expect(email.text).not.toContain('Duration')
  })
})

describe('weekly digest email', () => {
  it('escapes everything the model and the owner wrote, and sends once per key', async () => {
    await sendWeeklyDigestEmail({
      to: 'owner@example.test',
      businessName: 'Test Cafe <130>',
      idempotencyKey: 'weekly-digest/u1/2026-11-02',
      whatsNew: null,
      content: {
        headline: '<img src=x onerror=alert(1)> week',
        fixes: [
          {
            title: '<b>Faster</b> food',
            customers: 2,
            why: 'Waits & delays',
            quote: '"we waited" <script>',
          },
        ],
        wins: ['<i>Great</i> suya'],
      },
    })

    const email = sent()
    expect(email.html).not.toMatch(/<img|<b>|<script>|<i>|Cafe <130>/)
    expect(email.html).toContain('&lt;img src=x onerror=alert(1)&gt; week')
    expect(email.html).toContain('2 customers: Waits &amp; delays')
    expect(send.mock.calls[0][1]).toEqual({
      idempotencyKey: 'weekly-digest/u1/2026-11-02',
    })
  })
})

describe("the product update's What's new block in the digest", () => {
  const digestWith = (whatsNew: 'owner' | 'partner' | null) =>
    sendWeeklyDigestEmail({
      to: 'owner@example.test',
      businessName: 'Test Cafe 130',
      idempotencyKey: 'weekly-digest/u1/2026-12-07',
      whatsNew,
      content: { headline: 'A good week', fixes: [], wins: ['The suya'] },
    })

  it('comes after the insights and before the footer, without the sign-off', async () => {
    await digestWith('owner')
    const { html, text } = sent()
    const block = html.indexOf("What's new on Pulse")
    expect(block).toBeGreaterThan(html.indexOf('See all insights'))
    expect(block).toBeLessThan(html.indexOf('Sent to Test Cafe 130'))
    expect(html).toContain('href="https://pulseapp.click?utm_source=digest"')
    expect(text).toContain(
      '- New: Play all plays your voice notes back to back.',
    )
    for (const body of [html, text]) {
      expect(body).not.toContain('For partners')
      expect(body).not.toContain('Timothy')
      expect(body).not.toContain('A fresh look for Pulse')
    }
  })

  it('adds the partner section for a partner', async () => {
    await digestWith('partner')
    const { html, text } = sent()
    expect(html).toContain('For partners')
    for (const url of [
      'https://www.pulseapp.click/partners/playground?utm_source=digest',
      'https://www.pulseapp.click/partner/test?utm_source=digest',
      'https://www.pulseapp.click/docs/partners?utm_source=digest#sandbox',
    ]) {
      expect(html).toContain(`href="${url}"`)
    }
    expect(text).toContain(
      "IDs. Try it here: https://www.pulseapp.click/partners/playground?utm_source=digest\n  When you're ready to connect your server,",
    )
    expect(text).toContain(
      'test receiver: https://www.pulseapp.click/partner/test?utm_source=digest. Guide: https://www.pulseapp.click/docs/partners?utm_source=digest#sandbox\n',
    )
    expect(html).toContain(
      'utm_source=digest</a><br>When you&#39;re ready to connect your server',
    )
    expect(html).not.toContain('test restaurant')
  })

  it('is left out of other weeks', async () => {
    await digestWith(null)
    expect(sent().html).not.toContain("What's new")
    expect(sent().text).not.toContain("What's new")
  })
})

describe('product update email', () => {
  it('sends the whole update with the sign-off under its key', async () => {
    await sendProductUpdateEmail({
      to: 'owner@example.test',
      audience: 'owner',
      idempotencyKey: 'product-update/2026-12-14/owner@example.test',
    })
    const [payload, options] = send.mock.calls[0] as [
      Sent & { from: string },
      { idempotencyKey: string },
    ]
    expect(payload.from).toBe('Pulse <support@pulseapp.click>')
    expect(payload.subject).toBe(
      'A fresh look for Pulse, and quicker ways to hear your guests',
    )
    expect(payload.text).toMatch(
      /^Here's what changed on Pulse this week\.\n\nA new look\n/,
    )
    expect(payload.text).toMatch(
      /As always, just reply to tell me what you'd like next\.\nTimothy$/,
    )
    expect(payload.text).not.toContain('For partners')
    expect(options).toEqual({
      idempotencyKey: 'product-update/2026-12-14/owner@example.test',
    })
  })

  it('includes the partner section for a partner', async () => {
    await sendProductUpdateEmail({
      to: 'partner@example.test',
      audience: 'partner',
      idempotencyKey: 'product-update/2026-12-14/partner@example.test',
    })
    expect(sent().text).toContain(
      '- Improved: the partner guide is clearer, with code examples you can copy.',
    )
  })
})

describe('reply to a customer', () => {
  it('keeps a name with a comma or line break in one quoted sender', async () => {
    await sendReplyToCustomer({
      to: 'ada@example.test',
      ownerEmail: 'owner@example.test',
      businessName: 'Smith, Jones\nCafe',
      message: 'Thanks',
      feedbackDate: new Date('2026-11-06T12:00:00Z'),
      idempotencyKey: 'reply/f-2',
    })
    const [payload] = send.mock.calls[0] as [{ from: string; subject: string }]
    expect(payload.from).toBe(
      '"Smith, Jones Cafe via Pulse" <support@pulseapp.click>',
    )
    expect(payload.subject).toBe('Smith, Jones Cafe replied to your feedback')
  })

  it('comes from the business name, replies go to the owner, and text is escaped', async () => {
    await sendReplyToCustomer({
      to: 'ada@example.test',
      ownerEmail: 'owner@example.test',
      businessName: 'Test Cafe "<130>"',
      message: 'Sorry! <b>We</b> fixed it.',
      feedbackDate: new Date('2026-11-06T12:00:00Z'),
      idempotencyKey: 'reply/f-1',
    })
    const [payload, options] = send.mock.calls[0] as [
      { from: string; replyTo: string; html: string; text: string },
      { idempotencyKey: string },
    ]
    expect(payload.from).toBe(
      '"Test Cafe \\"<130>\\" via Pulse" <support@pulseapp.click>',
    )
    expect(payload.replyTo).toBe('owner@example.test')
    expect(payload.html).toContain('Sorry! &lt;b&gt;We&lt;/b&gt; fixed it.')
    expect(payload.html).not.toContain('<b>We</b>')
    expect(payload.html).toContain("won't unless you write back")
    expect(options).toEqual({ idempotencyKey: 'reply/f-1' })
  })
})

describe('partner low pulse email', () => {
  it('links to top up and offers an invoice by reply', async () => {
    await sendPartnerLowPulseEmail({
      to: 'ops@pos.example.test',
      partnerName: 'Test POS',
      pulsesRemaining: 0,
      topUpUrl: 'https://pulse.test/partner#buy',
    })

    const email = sent()
    expect(email.subject).toBe('Your Pulse pool is empty')
    expect(email.html).toContain('href="https://pulse.test/partner#buy"')
    expect(email.text).toContain(
      'Top up your pool: https://pulse.test/partner#buy',
    )
    expect(email.text).toContain(
      'To pay by invoice instead, reply to this email.',
    )
  })
})
