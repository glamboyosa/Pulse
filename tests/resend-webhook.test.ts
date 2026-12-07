import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { resetDatabase } from './support/db'

const resendMocks = vi.hoisted(() => ({
  verify: vi.fn(),
  receivingGet: vi.fn(),
  send: vi.fn(),
}))

vi.mock('@/lib/utils/resend', () => ({
  getResendClient: () => ({
    webhooks: { verify: resendMocks.verify },
    emails: {
      receiving: { get: resendMocks.receivingGet },
      send: resendMocks.send,
    },
  }),
}))

const loadPost = async () => {
  vi.resetModules()
  return (await import('../app/api/[[...slugs]]/route')).POST
}

const sendWebhook = async (body = '{}') => {
  const POST = await loadPost()
  return POST(
    new Request('https://pulse.test/api/webhook/resend', {
      method: 'POST',
      headers: {
        'svix-id': 'msg_1',
        'svix-timestamp': '1700000000',
        'svix-signature': 'v1,sig',
      },
      body,
    }),
  )
}

// Partner requests count their automatic replies in rate_limits.
beforeEach(() => resetDatabase())

afterEach(() => {
  vi.unstubAllEnvs()
  resendMocks.verify.mockReset()
  resendMocks.receivingGet.mockReset()
  resendMocks.send.mockReset()
})

describe('POST /api/webhook/resend', () => {
  it('returns 500 when RESEND_WEBHOOK_SECRET is not configured', async () => {
    vi.stubEnv('RESEND_WEBHOOK_SECRET', '')
    const response = await sendWebhook()
    expect(response.status).toBe(500)
    expect(await response.json()).toEqual({
      error: 'Webhook secret not configured',
    })
    expect(resendMocks.verify).not.toHaveBeenCalled()
    expect(resendMocks.receivingGet).not.toHaveBeenCalled()
  })

  it('acknowledges verified non-email.received events with 200 without fetching or forwarding', async () => {
    vi.stubEnv('RESEND_WEBHOOK_SECRET', 'whsec_test')
    resendMocks.verify.mockReturnValue({
      type: 'email.delivered',
      data: { email_id: 'em_123' },
    })

    const response = await sendWebhook()
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ received: true })
    expect(resendMocks.receivingGet).not.toHaveBeenCalled()
    expect(resendMocks.send).not.toHaveBeenCalled()
  })

  it('returns 400 for malformed email.received payloads missing a valid email_id', async () => {
    vi.stubEnv('RESEND_WEBHOOK_SECRET', 'whsec_test')
    resendMocks.verify.mockReturnValue({
      type: 'email.received',
      data: { from: 'sender@example.test' },
    })

    const response = await sendWebhook()
    expect(response.status).toBe(400)
    expect(resendMocks.receivingGet).not.toHaveBeenCalled()
    expect(resendMocks.send).not.toHaveBeenCalled()
  })

  it('forwards valid email.received events cleanly', async () => {
    vi.stubEnv('RESEND_WEBHOOK_SECRET', 'whsec_test')
    resendMocks.verify.mockReturnValue({
      type: 'email.received',
      created_at: '2026-11-26T00:00:00Z',
      data: {
        email_id: 'em_valid',
        created_at: '2026-11-26T00:00:00Z',
        from: 'customer@example.test',
        to: ['support@pulseapp.click'],
        cc: [],
        subject: 'Question',
      },
    })
    resendMocks.receivingGet.mockResolvedValue({
      data: { html: '<p>Hello</p>', text: 'Hello' },
      error: null,
    })
    resendMocks.send.mockResolvedValue({ data: { id: 'sent_1' }, error: null })

    const response = await sendWebhook()
    expect(response.status).toBe(200)
    expect(resendMocks.receivingGet).toHaveBeenCalledWith('em_valid')
    expect(resendMocks.send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'ogbemudiatimothy@gmail.com',
        replyTo: 'customer@example.test',
        subject: '[Forwarded] Question',
      }),
    )
  })

  it('sends the approve button in its own email and tells the sender when to expect a reply', async () => {
    vi.stubEnv('RESEND_WEBHOOK_SECRET', 'whsec_test')
    resendMocks.verify.mockReturnValue({
      type: 'email.received',
      data: {
        email_id: 'em_partner',
        from: 'Test Platform 130 <ops@tp.example>',
        to: ['support@pulseapp.click'],
        subject: 'Pulse partner',
      },
    })
    resendMocks.receivingGet.mockResolvedValue({
      data: { html: '<p>Hi</p>', text: 'Hi' },
      error: null,
    })
    resendMocks.send.mockResolvedValue({ data: { id: 'sent_1' }, error: null })

    expect((await sendWebhook()).status).toBe(200)
    const [forwarded, approval, reply] = resendMocks.send.mock.calls.map(
      ([m]) => m,
    )
    // Replying to the forward must never hand the requester the link.
    expect(forwarded.replyTo).toBe('Test Platform 130 <ops@tp.example>')
    expect(forwarded.html).not.toContain('/partner/approve')
    expect(approval.to).toBe('ogbemudiatimothy@gmail.com')
    expect(approval.replyTo).toBeUndefined()
    expect(approval.html).toContain('/partner/approve?email=ops%40tp.example')
    expect(reply).toEqual(
      expect.objectContaining({
        to: 'ops@tp.example',
        subject: 'We got your partner request',
        headers: { 'Auto-Submitted': 'auto-replied' },
      }),
    )
    expect(reply.text).toContain('one business day')
  })

  it('does not auto-reply to replies, so two mailboxes cannot loop', async () => {
    vi.stubEnv('RESEND_WEBHOOK_SECRET', 'whsec_test')
    resendMocks.verify.mockReturnValue({
      type: 'email.received',
      data: {
        email_id: 'em_reply',
        from: 'ops@tp.example',
        to: ['support@pulseapp.click'],
        subject: 'Re: We got your partner request',
      },
    })
    resendMocks.receivingGet.mockResolvedValue({
      data: { html: '<p>Thanks</p>', text: 'Thanks' },
      error: null,
    })
    resendMocks.send.mockResolvedValue({ data: { id: 'sent_1' }, error: null })

    expect((await sendWebhook()).status).toBe(200)
    expect(resendMocks.send).toHaveBeenCalledOnce()
  })

  it('ignores bounces from mail robots', async () => {
    vi.stubEnv('RESEND_WEBHOOK_SECRET', 'whsec_test')
    resendMocks.verify.mockReturnValue({
      type: 'email.received',
      data: {
        email_id: 'em_bounce',
        from: 'MAILER-DAEMON@mx.example',
        to: ['support@pulseapp.click'],
        subject: 'Pulse partner',
      },
    })
    resendMocks.receivingGet.mockResolvedValue({
      data: { html: '<p>Bounced</p>', text: 'Bounced' },
      error: null,
    })
    resendMocks.send.mockResolvedValue({ data: { id: 'sent_1' }, error: null })

    expect((await sendWebhook()).status).toBe(200)
    expect(resendMocks.send).toHaveBeenCalledOnce()
  })
})
