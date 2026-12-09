import { getResendClient } from '@/lib/utils/resend'

const send = async (to: string, subject: string, text: string) => {
  const { error } = await getResendClient().emails.send({
    from: 'Pulse <support@pulseapp.click>',
    to,
    subject,
    text,
  })
  if (error) throw new Error(`Failed to send source alert: ${error.message}`)
}

/** Tells the founder someone opened a tagged link, and where they landed. */
export const sendLandingAlert = ({
  to,
  source,
  path,
  referrer,
  country,
}: {
  to: string
  source: string
  path: string
  referrer: string | null
  country: string | null
}) =>
  send(
    to,
    `Pulse visit from ${source}`,
    [
      `Someone opened a link tagged ${source}.`,
      `Page: ${path}`,
      referrer && `Came from: ${referrer}`,
      country && `Country: ${country}`,
    ]
      .filter(Boolean)
      .join('\n'),
  )

/** Tells the founder an order was paid, and which tagged link the buyer came from. */
export const sendPurchaseAlert = ({
  to,
  buyer,
  source,
  pulses,
  amount,
}: {
  to: string
  /** The owner's email, or the partner's name. */
  buyer: string
  source: string | null
  pulses: number
  amount: string
}) =>
  send(
    to,
    `Pulse purchase${source ? ` from ${source}` : ''}: ${pulses} pulses`,
    `${buyer} bought ${pulses} pulses for ${amount}.\nSource: ${source ?? 'untagged (organic or a direct link)'}`,
  )
