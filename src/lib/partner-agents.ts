// Setup steps for coding agents connecting a partner platform to the partner
// API, served at /partners/agents.md. The /docs/partners page's agent prompt
// points agents here; /docs/partners.md is the full reference.

export const partnerAgentSetupPrompt = (appUrl: string) =>
  `Connect our platform to the Pulse partner API by following ${appUrl}/partners/agents.md`

export const partnerAgentsMarkdown = (
  appUrl: string,
) => `# Connecting a platform to Pulse: instructions for coding agents

You are a coding agent. Your user builds software that serves restaurants, shops, hotels or events, and wants to offer Pulse to the businesses on it. Follow these steps in order. Do the code changes yourself. Where a step says the user must do something, ask them and wait.

Pulse gives each business a feedback page. Guests open it from a QR code, record a voice note (or type), and the business reads it transcribed and translated. Through the partner API, the platform creates one Pulse account per business and one spot per table or room, and gets every note by webhook. The full reference is at ${appUrl}/docs/partners.md. Base URL: \`${appUrl}/api/partner/v1\`.

Use ${appUrl}/partner-v1.json for the OpenAPI contract. Start at ${appUrl}/partners/playground. Signed-in partners can issue test keys at ${appUrl}/partner/test. Use synthetic data, .test email addresses and a separate test webhook receiver. Switch to live provisioning only with the user’s approval.

## 1. Get the API key

The user must do this. Partners don't sign up themselves:

1. They email support@pulseapp.click. Pulse approves the platform, sets up the partner account and sends an API key that starts with \`pk_live_\`. Pulse shows a key once, when it is issued.
2. Their contact email then signs in at ${appUrl}/partner/login with a code sent by email. The dashboard shows the pulse pool, accounts and spots, recent feedback, webhook deliveries, and the API keys by their first characters and last use. It does not show a full key again. To roll a key, they email support@pulseapp.click.

Ask the user to set the key in their server environment. Never make one up. The key is secret: keep it on the server, in an environment variable such as \`PULSE_PARTNER_KEY\`, and never in client code or the repository. Check it before you write code:

\`\`\`sh
curl -s "${appUrl}/api/partner/v1/me" -H "Authorization: Bearer $PULSE_PARTNER_KEY"
\`\`\`

A \`401\` means the key is wrong or revoked.

## 2. Map the platform to Pulse

Read the project's data model and find:

- The business or location. It becomes a Pulse **account**. Use the platform's own ID for it as \`external_id\`.
- The table, room, counter or anything else with its own QR code. It becomes a **spot**, with the platform's own ID as the spot ID.

IDs are 1–100 letters, digits, \`.\`, \`:\`, \`_\` or \`-\`. If the platform's IDs have other characters, ask the user how to map them.

Ask the user which email to send for each business. It is the owner's login to the Pulse dashboard, so it must be one the owner reads, and it can't be changed through the API later.

## 3. Add a server-side client

Every request sends \`Authorization: Bearer <key>\` and JSON with \`snake_case\` fields. Errors come back as \`{ "error": { "code": "…", "message": "…" } }\`. Follow the project's existing HTTP code. In TypeScript, a small client is enough:

\`\`\`ts
const PULSE = '${appUrl}/api/partner/v1'

/** Calls the Pulse partner API. Throws with Pulse's error code on failure. */
export const pulse = async (method: string, path: string, body?: unknown) => {
  const response = await fetch(\`\${PULSE}\${path}\`, {
    method,
    headers: {
      Authorization: \`Bearer \${process.env.PULSE_PARTNER_KEY}\`,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = await response.json()
  if (!response.ok) {
    throw new Error(\`Pulse \${response.status} \${data.error.code}: \${data.error.message}\`)
  }
  return data
}
\`\`\`

Limits are 600 requests a minute per partner, and 60 a minute on \`GET /feedback\`. A \`429\` has a \`retry-after\` header in seconds: wait that long, then retry.

## 4. Create accounts and spots

Both calls are \`PUT\` with the platform's own IDs, so they are safe to repeat: \`201\` creates, \`200\` updates. Call them when a business turns Pulse on, and again whenever the platform changes a name.

\`\`\`ts
// isNew: this location has no Pulse account yet. A new account needs the
// owner's email; later calls leave it out, as a different email gives
// 409 email_cannot_change.
const account = await pulse('PUT', \`/accounts/\${encodeURIComponent(location.id)}\`, {
  name: location.name,
  ...(isNew ? { email: location.ownerEmail } : {}),
})

const spot = await pulse(
  'PUT',
  \`/accounts/\${encodeURIComponent(location.id)}/spots/\${encodeURIComponent(table.id)}\`,
  { name: table.name },
)
// spot.feedback_url is the link to show the business or print as a QR code.
\`\`\`

- Store or show \`feedback_url\`. A spot's link never changes on rename, so printed codes keep working.
- When a table is removed, \`DELETE\` the spot. That archives it; old notes keep their label. \`PUT\` brings it back.
- An account can have up to 500 spots.
- \`409 email_in_use\` means that email already has a Pulse account. Tell the user to ask Pulse to link it; don't retry with another email.
- \`DELETE /accounts/{external_id}\` deletes the account, its feedback and recordings, and can't be undone. Only call it when the business asks to leave, and ask the user before you wire it up.

## 5. Buttons inside the app (if the user wants them)

Do this when guests should leave a note from the platform's own pages (an order or receipt page, a "Rate this dish" button) instead of a QR code. Skip it otherwise.

1. Add the platform's sites to each account, in the same \`PUT\` as step 4. The first call creates the account's widget key; it stays the same when the list changes. Store \`account.widget.key\` next to the account.

\`\`\`ts
const account = await pulse('PUT', \`/accounts/\${encodeURIComponent(location.id)}\`, {
  name: location.name,
  widget_sites: ['app.example.com', 'staging.example.com'],
})
// account.widget.key: load it on that business's pages.
\`\`\`

2. On the guest's page, load the script with that business's key and no floating button:

\`\`\`html
<script src="${appUrl}/widget.js" data-key="pk_…" data-button="none" async></script>
\`\`\`

3. Wire the platform's own buttons:

\`\`\`ts
// Venue
window.Pulse?.open({ context: { rating: 'venue', order_id: order.id } })
// One dish
window.Pulse?.open({
  heading: \`How was the \${dish.name}?\`,
  context: { rating: 'dish', dish: dish.name, dish_id: dish.id, order_id: order.id },
})
\`\`\`

- \`context\` comes back under \`context.custom\` in \`GET /feedback\` and \`feedback.created\`. Up to 10 fields, values up to 200 characters. No secrets or guest contact details.
- Each site must be https and listed on the account, or the panel stays empty. If the project sends a Content-Security-Policy, add \`${appUrl}\` to \`script-src\` and \`frame-src\`. If it sends a Permissions-Policy, allow \`microphone=("${appUrl}")\`. Keep what is already there.
- The recorder follows the page's \`<html lang>\` (English or German) and its light or dark background at each opening. Pass \`heading\` in the guest's language, from the platform's own translations.
- Before the script loads, \`window.Pulse\` is undefined. Queue calls with \`window.PulseQueue = window.PulseQueue || []; PulseQueue.push(['open', { … }])\`, or disable the buttons until it loads.

## 6. Receive webhooks

Add a route on the platform's server that accepts a \`POST\` at a public HTTPS URL. Pulse won't send to localhost or a private network, so to try it locally the user needs a tunnel.

Pulse signs deliveries with [Standard Webhooks](https://www.standardwebhooks.com). If the project already uses a Standard Webhooks library, use it. Otherwise, check the signature yourself, on the raw body, before parsing it:

\`\`\`ts
import { createHmac, timingSafeEqual } from 'node:crypto'

/** True if the request came from Pulse in the last 5 minutes. */
export const verifyPulseWebhook = (headers: Headers, rawBody: string) => {
  const id = headers.get('webhook-id')
  const timestamp = headers.get('webhook-timestamp')
  const signatures = headers.get('webhook-signature')
  if (!id || !timestamp || !signatures) return false
  if (!(Math.abs(Date.now() / 1000 - Number(timestamp)) <= 5 * 60)) return false

  const secret = Buffer.from(process.env.PULSE_WEBHOOK_SECRET!.replace(/^whsec_/, ''), 'base64')
  const expected = Buffer.from(
    createHmac('sha256', secret).update(\`\${id}.\${timestamp}.\${rawBody}\`).digest('base64'),
  )
  return signatures.split(' ').some((signature) => {
    const given = Buffer.from(signature.replace(/^v1,/, ''))
    return given.length === expected.length && timingSafeEqual(given, expected)
  })
}
\`\`\`

Then, in the route:

- Answer \`401\` if the check fails.
- Answer any \`2xx\` within 10 seconds. Do slow work after answering. Pulse doesn't follow redirects.
- Dedupe on the \`webhook-id\` header. It stays the same across retries.
- Order isn't guaranteed. Handle each \`type\`:

| Event | What to do |
| --- | --- |
| \`feedback.created\`, \`feedback.updated\` | Upsert the note on \`data.feedback.id\`. Handle failed notes with null transcripts. Updates can arrive before creation. |
| \`feedback.deleted\` | Delete your copy of \`data.feedback.id\`. |
| \`account.deleted\` | Remove the link to \`data.account.external_id\`. |
| \`pulses.low\` | Tell the platform's team: when the pool reaches 0, feedback pages stop taking notes. For a payment link anyone can use, call \`POST /balance/checkout\`; \`data.top_up_url\` opens the dashboard, which only the partner contact can sign in to. |
| \`ping\` | Nothing. It is a test. |

Where the platform shows a note, show \`summary\`, \`likes\` and \`dislikes\`.

Once the route is deployed, register it. Ask the user to run this, or run it with their key if they agree. The answer holds the \`secret\`, shown only once: the user must store it as \`PULSE_WEBHOOK_SECRET\`.

\`\`\`sh
curl -s -X POST "${appUrl}/api/partner/v1/webhooks" \\
  -H "Authorization: Bearer $PULSE_PARTNER_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"url": "https://platform.example.com/webhooks/pulse", "description": "Production"}'
\`\`\`

With no \`events\`, the endpoint gets all of them. A partner can have up to 10 endpoints.

To catch up after downtime, or to backfill, page through \`GET /feedback?since=…\`, following \`next_cursor\` until it is \`null\`.

## 7. Check it

1. \`GET /me\` answers \`200\` with the partner's name and \`pulses_remaining\`.
2. \`POST /webhooks/{id}/ping\` returns a delivery with \`"status": "delivered"\`. If not, \`last_status_code\` and \`last_error\` say why.
3. \`PUT\` a test account, such as \`{"name": "Test Café 130", "email": "<an address the user reads>"}\` with ID \`test-130\`, and a spot \`table-1\`. Repeat both calls and check they answer \`200\`.
4. Ask the user to open the spot's \`feedback_url\` and leave a short note. It uses one pulse from their pool.
5. Confirm the route gets \`feedback.created\`, the signature check passes, and the delivery shows as delivered in the partner dashboard at ${appUrl}/partner.
6. Ask the user before deleting the test account: deleting can't be undone.

Run the project's own tests too, and add tests for the webhook route: a valid signature, a wrong one, an old timestamp and a repeated \`webhook-id\`.

## 8. Report back

Tell the user which files you changed, and list what only they can do: set \`PULSE_PARTNER_KEY\` and \`PULSE_WEBHOOK_SECRET\` on the server, register the webhook URL for each environment, and email support@pulseapp.click for a key or more pulses.
`
