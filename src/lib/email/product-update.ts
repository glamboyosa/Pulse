import { escapeHtml } from '@/lib/utils/html'
import { getResendClient } from '@/lib/utils/resend'

/**
 * The Monday (UTC) this product update goes out. The weekly digest shows it
 * only in this week, so it drops out of later digests on its own.
 */
export const PRODUCT_UPDATE_WEEK = '2026-12-14'

export const PRODUCT_UPDATE_SUBJECT =
  'A fresh look for Pulse, and quicker ways to hear your guests'

/** Text with links inside it. '\n' starts a new paragraph in the same bullet. */
type Part = string | { url: string }
type Item = { label: 'New' | 'Improved'; text: string | Part[] }
type Section = { title: string; intro?: string; link?: string; items: Item[] }

const SECTIONS: Section[] = [
  {
    title: 'A new look',
    intro:
      "We redesigned Pulse, from the homepage to your dashboard. It's still bold and playful, just easier to find your way around, including on your phone:",
    link: 'https://pulseapp.click?utm_source=digest',
    items: [],
  },
  {
    title: 'Your logo',
    items: [
      {
        label: 'Improved',
        text: 'you can upload a large logo in Settings, even a photo straight from your phone. Pulse resizes it in your browser first, so your feedback page stays quick to load for guests.',
      },
    ],
  },
  {
    title: 'Hear feedback faster',
    items: [
      {
        label: 'New',
        text: "you can read a guest's words while Pulse finishes the summary. If the connection drops, retrying the same recording won't use another pulse.",
      },
      {
        label: 'New',
        text: "Play all plays your voice notes back to back. It follows your filters, so you can hear just this week's notes or just one Spot.",
      },
      {
        label: 'New',
        text: "fresh voice notes appear on your dashboard on their own once they're transcribed. No refresh needed.",
      },
      {
        label: 'Improved',
        text: "each note's page puts the summary first, then the recording, the transcript and your replies.",
      },
    ],
  },
  {
    title: 'Fix what Pulse heard',
    items: [
      {
        label: 'New',
        text: "Pulse lists what each guest liked and didn't like. If it mishears a dish name, you can now correct it.",
      },
      {
        label: 'Improved',
        text: 'in noisy rooms, Pulse keeps the voice of the guest holding the phone and leaves out chatter from the next table.',
      },
    ],
  },
]

const PARTNER_SECTION: Section = {
  title: 'For partners',
  items: [
    {
      label: 'New',
      text: [
        'you can now test Pulse in your browser without a live key or spending a pulse. Create a restaurant and table, scan the QR code with your phone and send a sample note. The playground shows the feedback event with your restaurant and table IDs. Try it here: ',
        {
          url: 'https://www.pulseapp.click/partners/playground?utm_source=digest',
        },
        '\n',
        "When you're ready to connect your server, sign in to test mode to generate a key and try signed webhooks with a test receiver: ",
        { url: 'https://www.pulseapp.click/partner/test?utm_source=digest' },
        '. Guide: ',
        {
          url: 'https://www.pulseapp.click/docs/partners?utm_source=digest#sandbox',
        },
      ],
    },
    {
      label: 'New',
      text: 'when your balance runs low, the warning email and webhook include a top-up link, and your partner dashboard has a Buy pulses section.',
    },
    {
      label: 'Improved',
      text: 'the partner guide is clearer, with code examples you can copy.',
    },
  ],
}

const INTRO = "Here's what changed on Pulse this week."
const SIGN_OFF = [
  "As always, just reply to tell me what you'd like next.",
  'Timothy',
]

/** Partner contacts also get the partner section. */
export type ProductUpdateAudience = 'owner' | 'partner'

const sectionsFor = (audience: ProductUpdateAudience) =>
  audience === 'partner' ? [...SECTIONS, PARTNER_SECTION] : SECTIONS

const partsOf = (text: Item['text']): Part[] =>
  typeof text === 'string' ? [text] : text

const linkHtml = (url: string) =>
  `<a href="${escapeHtml(url)}" style="color: #111; font-weight: bold;">${escapeHtml(url)}</a>`

const partHtml = (part: Part) => {
  if (typeof part !== 'string') return linkHtml(part.url)
  return part === '\n' ? '<br>' : escapeHtml(part)
}

const partText = (part: Part) => {
  if (typeof part !== 'string') return part.url
  // Indented under the bullet it belongs to.
  return part === '\n' ? '\n  ' : part
}

const sectionsHtml = (audience: ProductUpdateAudience) =>
  sectionsFor(audience)
    .map((section) => {
      const intro = section.intro
        ? `<p style="margin: 0 0 8px 0;">${escapeHtml(section.intro)}${section.link ? ` ${linkHtml(section.link)}` : ''}</p>`
        : ''
      const items = section.items.length
        ? `<ul style="padding-left: 20px; margin: 0;">${section.items
            .map(
              (item) =>
                `<li style="margin-bottom: 6px;"><strong>${item.label}:</strong> ${partsOf(item.text).map(partHtml).join('')}</li>`,
            )
            .join('')}</ul>`
        : ''
      return `<h3 style="font-size: 16px; margin: 16px 0 8px 0;">${escapeHtml(section.title)}</h3>${intro}${items}`
    })
    .join('')

const sectionsText = (audience: ProductUpdateAudience) =>
  sectionsFor(audience).flatMap((section) => {
    const lines = [section.title]
    if (section.intro) {
      lines.push(`${section.intro}${section.link ? ` ${section.link}` : ''}`)
    }
    for (const item of section.items) {
      lines.push(
        `- ${item.label}: ${partsOf(item.text).map(partText).join('')}`,
      )
    }
    lines.push('')
    return lines
  })

/** The "What's new" block for the weekly digest, as HTML. */
export const whatsNewHtml = (audience: ProductUpdateAudience) => `
    <div style="border: 3px solid #111; padding: 16px; margin: 28px 0 0 0; box-shadow: 4px 4px 0 #111;">
      <h2 style="font-size: 18px; margin: 0 0 8px 0;">What's new on Pulse</h2>
      <p style="margin: 0;">${escapeHtml(INTRO)}</p>
      ${sectionsHtml(audience)}
    </div>`

/** The "What's new" block for the weekly digest, as plain text lines. */
export const whatsNewText = (audience: ProductUpdateAudience) => [
  "What's new on Pulse",
  '',
  INTRO,
  '',
  ...sectionsText(audience),
]

/** The product update on its own, for accounts that get no digest this week. */
export const sendProductUpdateEmail = async ({
  to,
  audience,
  idempotencyKey,
}: {
  to: string
  audience: ProductUpdateAudience
  idempotencyKey: string
}) => {
  const { error } = await getResendClient().emails.send(
    {
      from: 'Pulse <support@pulseapp.click>',
      to,
      subject: PRODUCT_UPDATE_SUBJECT,
      html: `<!DOCTYPE html>
<html>
  <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
  <body style="font-family: Arial, sans-serif; line-height: 1.5; color: #111; max-width: 600px; margin: 0 auto; padding: 20px;">
    <p style="margin: 0;">${escapeHtml(INTRO)}</p>
    ${sectionsHtml(audience)}
    <p style="margin: 24px 0 0 0;">${escapeHtml(SIGN_OFF[0])}<br>${escapeHtml(SIGN_OFF[1])}</p>
  </body>
</html>`,
      text: [INTRO, '', ...sectionsText(audience), ...SIGN_OFF].join('\n'),
    },
    { idempotencyKey },
  )
  return error
}
