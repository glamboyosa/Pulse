import { env } from '@/env'
import { escapeHtml } from '@/lib/utils/html'
import { getResendClient } from '@/lib/utils/resend'

/**
 * Tells a new partner's contact they are set up: where to sign in, what the
 * dashboard holds, how many pulses they start with and their first API key.
 * The key is shown only here: Pulse stores its hash.
 */
export const sendPartnerWelcomeEmail = async ({
  to,
  partnerName,
  pulses,
  apiKey,
}: {
  to: string
  partnerName: string
  pulses: number
  apiKey: string
}) => {
  const appUrl = env.SERVER_URL || 'https://www.pulseapp.click'
  const loginUrl = `${appUrl}/partner/login`
  const docsUrl = `${appUrl}/docs/partners.md`
  const pool =
    pulses > 0
      ? `Your pool starts with ${pulses} pulses to pilot with, on us. One pulse is one voice note.`
      : 'Your pool is empty for now. We will add pulses when you are ready to go live.'
  const steps = [
    `Sign in at ${loginUrl} with ${to}. We email you a code, no password.`,
    `Use this API key. Keep it secret: we can't show it again. ${apiKey}`,
    `Follow the quickstart in the API reference: ${docsUrl}`,
  ]

  const { data, error } = await getResendClient().emails.send({
    from: 'Pulse <support@pulseapp.click>',
    to,
    replyTo: 'support@pulseapp.click',
    subject: `${partnerName} is set up on Pulse`,
    html: `<!DOCTYPE html>
<html>
  <body style="font-family: Arial, sans-serif; line-height: 1.6; color: #111; max-width: 560px; margin: 0 auto; padding: 24px;">
    <p>Hi ${escapeHtml(partnerName)},</p>
    <p>You're set up as a Pulse partner. ${escapeHtml(pool)}</p>
    <p><a href="${loginUrl}" style="display: inline-block; background: #F5D23A; color: #111; font-weight: bold; text-decoration: none; border: 2px solid #111; border-radius: 8px; padding: 10px 18px;">Open your partner dashboard</a></p>
    <p>Sign in with ${escapeHtml(to)}. We email you a code, no password. The dashboard shows your pool, your accounts and their QR links, recent feedback, webhook deliveries and your API keys.</p>
    <p>Your API key. Keep it secret: we can't show it again.</p>
    <p style="font-family: monospace; background: #f5f5f5; padding: 10px 12px; border-radius: 6px; word-break: break-all;">${escapeHtml(apiKey)}</p>
    <p>To start building, follow the quickstart in the <a href="${docsUrl}">API reference</a>. If the key leaks, reply and we'll swap it.</p>
    <p>Questions? Reply to this email.</p>
    <p style="margin-top: 32px; font-size: 12px; color: #666;">Pulse</p>
  </body>
</html>`,
    text: `Hi ${partnerName},

You're set up as a Pulse partner. ${pool}

${steps.map((step, i) => `${i + 1}. ${step}`).join('\n')}

The dashboard shows your pool, your accounts and their QR links, recent feedback, webhook deliveries and your API keys.

Questions? Reply to this email.

Pulse`,
  })
  if (error) {
    throw new Error(`Failed to send partner welcome email: ${error.message}`)
  }
  return data
}

/** The automatic reply to someone who emails asking to be a partner. */
export const sendPartnerRequestReceived = async ({ to }: { to: string }) => {
  const text = `Thanks for getting in touch about Pulse for your platform.

We set up new partners by hand, usually within one business day. You'll get an email with your dashboard sign-in, an API key and pulses to pilot with.

Anything to add in the meantime? Reply to this email.

Pulse`
  const { error } = await getResendClient().emails.send({
    from: 'Pulse <support@pulseapp.click>',
    to,
    replyTo: 'support@pulseapp.click',
    subject: 'We got your partner request',
    // Tells other auto-responders not to answer this one.
    headers: { 'Auto-Submitted': 'auto-replied' },
    text,
  })
  if (error) {
    throw new Error(`Failed to send partner request reply: ${error.message}`)
  }
}

/**
 * Sends the founder the approve button for a partner request, in its own
 * email with no reply-to, apart from the forward of the request itself.
 */
export const sendPartnerApprovalRequest = async ({
  to,
  from,
  subject,
  approveUrl,
}: {
  to: string
  from: string
  subject: string
  approveUrl: string
}) => {
  const { error } = await getResendClient().emails.send({
    from: 'Pulse <support@pulseapp.click>',
    to,
    subject: `Partner request: ${from}`,
    html: `<!DOCTYPE html>
<html>
  <body style="font-family: Arial, sans-serif; line-height: 1.6; color: #111; max-width: 560px; margin: 0 auto; padding: 24px;">
    <p>${escapeHtml(from)} asked about partnering: “${escapeHtml(subject)}”. Their email is forwarded separately.</p>
    <p><a href="${escapeHtml(approveUrl)}" style="display: inline-block; background: #F5D23A; color: #111; font-weight: bold; text-decoration: none; border: 2px solid #111; border-radius: 8px; padding: 10px 18px;">Approve as partner</a></p>
    <p style="font-size: 13px; color: #666;">Approving gives them pilot pulses and an API key. Don't forward this email: the button works for anyone for 14 days.</p>
  </body>
</html>`,
    text: `${from} asked about partnering: "${subject}". Their email is forwarded separately.

Approve as partner: ${approveUrl}

Approving gives them pilot pulses and an API key. Don't forward this email: the link works for anyone for 14 days.`,
  })
  if (error) {
    throw new Error(`Failed to send partner approval request: ${error.message}`)
  }
}
