import { escapeHtml } from '@/lib/utils/html'
import { getResendClient } from '@/lib/utils/resend'

/**
 * Warns a partner that its shared pool is low or empty, with a link to top
 * up from the dashboard. Partners paying by invoice can reply instead.
 */
export const sendPartnerLowPulseEmail = async ({
  to,
  partnerName,
  pulsesRemaining,
  topUpUrl,
}: {
  to: string
  partnerName: string
  pulsesRemaining: number
  topUpUrl: string
}) => {
  const empty = pulsesRemaining === 0
  const pulses = `${pulsesRemaining} pulse${pulsesRemaining === 1 ? '' : 's'}`
  const subject = empty
    ? 'Your Pulse pool is empty'
    : `Your Pulse pool has ${pulses} left`
  const status = empty
    ? 'Your accounts have used every pulse in your pool, so their feedback pages are not taking new notes.'
    : `Your accounts share ${pulses}. When they run out, their feedback pages stop taking new notes.`
  const invoice = 'To pay by invoice instead, reply to this email.'

  const { data, error } = await getResendClient().emails.send({
    from: 'Pulse <support@pulseapp.click>',
    to,
    subject,
    html: `<!DOCTYPE html>
<html>
  <body style="font-family: Arial, sans-serif; line-height: 1.6; color: #111; max-width: 560px; margin: 0 auto; padding: 24px;">
    <p>Hi ${escapeHtml(partnerName)},</p>
    <p>${escapeHtml(status)}</p>
    <p><a href="${escapeHtml(topUpUrl)}" style="color: #111; font-weight: bold;">Top up your pool</a></p>
    <p>${escapeHtml(invoice)}</p>
    <p style="margin-top: 32px; font-size: 12px; color: #666;">Pulse</p>
  </body>
</html>`,
    text: `Hi ${partnerName},

${status}

Top up your pool: ${topUpUrl}

${invoice}

Pulse`,
  })
  if (error) {
    throw new Error(`Failed to send partner low pulse email: ${error.message}`)
  }
  return data
}
