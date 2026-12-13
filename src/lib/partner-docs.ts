// The partner API reference, written once: the /docs/partners page renders it
// and /docs/partners.md serves it as Markdown for partners' developers and
// their AI assistants. /partners links to the page.

import { PARTNER_TOPUPS } from '@/lib/pricing'

/** Text uses `code`, **bold** and [links](https://…) inline. */
export type PartnerDocBlock =
  | { kind: 'text'; text: string }
  | { kind: 'list'; items: Array<string> }
  | { kind: 'code'; language: string; code: string }
  | { kind: 'table'; head: Array<string>; rows: Array<Array<string>> }

export type PartnerDocSection = {
  id: string
  title: string
  blocks: Array<PartnerDocBlock>
}

export const partnerDocsIntro = (appUrl: string): Array<PartnerDocBlock> => [
  {
    kind: 'text',
    text: 'Create a location, give each table a feedback link and receive notes by webhook or API. All locations share one pulse balance.',
  },
  {
    kind: 'text',
    text: `[OpenAPI 3.1](${appUrl}/partner-v1.json) · [Playground](${appUrl}/partners/playground)`,
  },
  { kind: 'text', text: `Base URL: \`${appUrl}/api/partner/v1\`` },
]

export const partnerDocs = (appUrl: string): Array<PartnerDocSection> => [
  {
    id: 'sandbox',
    title: 'Test your integration',
    blocks: [
      {
        kind: 'text',
        text: `[Try the playground](${appUrl}/partners/playground) without an account. Scan the QR code and send a test note. Public sessions expire after 30 minutes.`,
      },
      {
        kind: 'text',
        text: `Signed in? [Create a test key](${appUrl}/partner/test). Use it on your server with the same v1 base URL and a .test email. Test locations, tables, feedback and signed webhooks are separate from live data. Use a test webhook receiver.`,
      },
      {
        kind: 'text',
        text: 'Test workspaces last 30 days with 100 test pulses and 300 API requests per day. Reset clears all test data and replaces the key. Use sample or typed feedback. Billing, audio, logos, widgets, account deletion and settings changes require live mode.',
      },
    ],
  },
  {
    id: 'local',
    title: 'Optional local simulator',
    blocks: [
      {
        kind: 'text',
        text: `Run the [sandbox](${appUrl}/partner-sandbox.mjs) with Node 22+. It simulates setup and feedback in memory. No live keys, billing or webhooks. Restart to reset.`,
      },
      {
        kind: 'code',
        language: 'sh',
        code: `curl -fsS "${appUrl}/partner-sandbox.mjs" -o partner-sandbox.mjs
node partner-sandbox.mjs`,
      },
      {
        kind: 'text',
        text: 'In a second terminal, create a location and table. Open the returned `feedback_url` and send the sample.',
      },
      {
        kind: 'code',
        language: 'sh',
        code: `demo=http://127.0.0.1:4381/api/partner/v1
auth="Authorization: Bearer pk_test_local"
curl -fsS -X PUT "$demo/accounts/demo-001" -H "$auth" \\
  --json '{"name":"Test Café 130","email":"owner@example.test"}'
curl -fsS -X PUT "$demo/accounts/demo-001/spots/table-1" -H "$auth" \\
  --json '{"name":"Table 1"}'`,
      },
      {
        kind: 'code',
        language: 'sh',
        code: `curl -fsS "$demo/feedback?account=demo-001" -H "$auth"`,
      },
    ],
  },
  {
    id: 'first-15-minutes',
    title: 'Your first live feedback link',
    blocks: [
      {
        kind: 'text',
        text: `Email support@pulseapp.click for a key. These requests change live data. Use fresh IDs for a demo.`,
      },
      {
        kind: 'text',
        text: '**1. Check your key.** Set `PULSE_KEY` in your server environment. Keep it out of browser code.',
      },
      {
        kind: 'code',
        language: 'sh',
        code: `export PULSE="${appUrl}/api/partner/v1"
curl -sS --fail-with-body "$PULSE/me" -H "Authorization: Bearer $PULSE_KEY"`,
      },
      {
        kind: 'text',
        text: 'The answer shows your name and `pulses_remaining`.',
      },
      {
        kind: 'text',
        text: '**2. Create a location.** Replace `OWNER_EMAIL` with an unused address you control. It becomes the owner’s login and cannot be changed through the API.',
      },
      {
        kind: 'code',
        language: 'sh',
        code: `curl -sS --fail-with-body -X PUT "$PULSE/accounts/demo-001" \\
  -H "Authorization: Bearer $PULSE_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"name": "Test Café 130", "email": "OWNER_EMAIL"}'`,
      },
      { kind: 'text', text: '`201` the first time, `200` after that.' },
      {
        kind: 'text',
        text: '**3. Create a table.** Repeat both PUTs with the same IDs if a connection drops.',
      },
      {
        kind: 'code',
        language: 'sh',
        code: `curl -sS --fail-with-body -X PUT "$PULSE/accounts/demo-001/spots/table-1" \\
  -H "Authorization: Bearer $PULSE_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"name": "Table 1"}'`,
      },
      {
        kind: 'code',
        language: 'json',
        code: `{ "id": "…", "external_id": "table-1", "name": "Table 1", "slug": "table-1",
  "feedback_url": "${appUrl}/f/test-cafe-130?spot=table-1" }`,
      },
      {
        kind: 'text',
        text: '**4. Open the returned `feedback_url`.** Use it for your table QR code. To test a submission, send a note and check your partner dashboard. This costs one pulse.',
      },
      {
        kind: 'text',
        text: '**Optional webhook.** Before sending a note, register your own public HTTPS URL once. Save the returned `secret` securely and verify signatures as described in Webhooks. Check `GET /webhooks` before repeating a POST after a timeout.',
      },
      {
        kind: 'code',
        language: 'sh',
        code: `curl -sS --fail-with-body -X POST "$PULSE/webhooks" \\
  -H "Authorization: Bearer $PULSE_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"url": "https://YOUR_HOST/pulse-webhook", "events": ["feedback.created", "feedback.updated"]}'`,
      },
    ],
  },
  {
    id: 'getting-access',
    title: 'Getting access',
    blocks: [
      {
        kind: 'text',
        text: 'Email support@pulseapp.click. We set up your partner account, its theme and badge, and your first pulses, and send you an API key. Pulses are billed to you, not to your customers.',
      },
      {
        kind: 'text',
        text: `Your contact email signs in to the partner dashboard at \`${appUrl}/partner/login\`: your pool, accounts and spots with their links, recent feedback, webhook deliveries and API keys.`,
      },
    ],
  },
  {
    id: 'requests',
    title: 'Requests',
    blocks: [
      {
        kind: 'list',
        items: [
          'Use `Authorization: Bearer pk_test_…` for hosted tests. Use `pk_live_…` only for live data.',
          'Bodies are JSON. Field names are `snake_case`.',
          'Errors look like `{ "error": { "code": "email_in_use", "message": "…" } }`. Status codes: `401` bad key, `404` not yours or not there, `409` conflict, `422` invalid input, `429` rate limited (see `retry-after`).',
          'Test keys allow 300 requests per day per workspace. Live keys allow 600 requests a minute per partner, and 60 a minute on `GET /feedback`.',
          'Your own IDs (`external_id`, the spot ID) are 1–100 letters, digits, `.`, `:`, `_` or `-`.',
        ],
      },
    ],
  },
  {
    id: 'the-partner',
    title: 'The partner',
    blocks: [
      {
        kind: 'table',
        head: ['Method', 'Path', 'What'],
        rows: [
          ['`GET`', '`/me`', 'Your settings, theme, badge and pool.'],
          [
            '`PATCH`',
            '`/me`',
            'Change `contact_email`, `low_balance_at`, `default_question`, `default_accent`, `default_thank_you_message`, `default_summary_language`, `badge_label`, `badge_url`, `privacy_url`. `null` clears a field.',
          ],
          [
            '`GET`',
            '`/balance`',
            '`pulses_remaining`, `low_balance_at`, and every credit.',
          ],
          [
            '`POST`',
            '`/balance/checkout`',
            `Send \`{ "pulses": ${PARTNER_TOPUPS[1]} }\` (${PARTNER_TOPUPS.join(', ')}). Returns a checkout \`url\` anyone can pay by card; the pulses reach your pool once it is paid.`,
          ],
          [
            '`GET`',
            '`/usage?month=2026-12`',
            'Pulses each account drew from your pool that month (UTC). Deleting notes or accounts never lowers it.',
          ],
        ],
      },
      {
        kind: 'text',
        text: "**Theme.** Your defaults apply to every account that hasn't set its own value. Accents: `black`, `red`, `orange`, `green`, `blue`, `purple`.",
      },
      {
        kind: 'text',
        text: '**Badge.** The footer on feedback pages. `pulse` shows "Powered by Pulse". `cobrand` shows your `badge_label` (linked to `badge_url`) next to it. `none` shows only a link to your `privacy_url`. The mode is part of the deal, so Pulse sets it; you set the label and links.',
      },
    ],
  },
  {
    id: 'accounts',
    title: 'Accounts',
    blocks: [
      {
        kind: 'table',
        head: ['Method', 'Path', 'What'],
        rows: [
          [
            '`PUT`',
            '`/accounts/{external_id}`',
            'Create (`201`) or update (`200`).',
          ],
          [
            '`GET`',
            '`/accounts?limit=&cursor=`',
            'Oldest first. Follow `next_cursor`.',
          ],
          ['`GET`', '`/accounts/{external_id}`', 'One account.'],
          [
            '`DELETE`',
            '`/accounts/{external_id}`',
            "Deletes the account, its feedback and recordings. Can't be undone.",
          ],
          [
            '`PUT`',
            '`/accounts/{external_id}/logo`',
            'Multipart field `logo`: PNG, JPEG or WebP, up to 1 MB.',
          ],
          ['`DELETE`', '`/accounts/{external_id}/logo`', 'Remove the logo.'],
        ],
      },
      {
        kind: 'code',
        language: 'json',
        code: `PUT /accounts/loc_123
{
  "name": "Test Café 130",
  "email": "owner@example.com",
  "summary_language": "de",
  "email_alerts": true,
  "widget_sites": ["app.example.com"],
  "branding": {
    "question": "Wie war es?",
    "accent": "green",
    "thank_you_message": "Danke!",
    "google_review_url": "https://g.page/r/…"
  }
}`,
      },
      {
        kind: 'list',
        items: [
          "A new account needs `name` and `email`. The email is the owner's login to the Pulse dashboard, so it can't be changed through the API (`409 email_cannot_change`).",
          'An email that already has a Pulse account gives `409 email_in_use`. Ask Pulse to link it.',
          "`email_alerts: false` stops the owner's email for each new note.",
          'A `branding` field set to `null` falls back to your default.',
          '`summary_language` defaults to your `default_summary_language`, then English.',
          "`widget_sites` lists your sites that may show this account's widget, up to 10, https only. See In your app.",
        ],
      },
      {
        kind: 'text',
        text: 'The response includes `code`, `feedback_url` (`/f/<code>`) and `widget` (`{ "key": …, "sites": […] }`).',
      },
    ],
  },
  {
    id: 'in-your-app',
    title: 'In your app',
    blocks: [
      {
        kind: 'text',
        text: 'Put the recorder inside your own pages, behind your own buttons: "Rate the venue", "Rate this dish". It opens in a panel over your page, and the guest never leaves it.',
      },
      {
        kind: 'text',
        text: "**1. List your sites** on the account. The first time, this creates the account's widget key. The key stays the same when the list changes, so code already out there keeps working. `null` or `[]` stops every site from showing it.",
      },
      {
        kind: 'code',
        language: 'bash',
        code: `curl -s -X PUT "$PULSE/accounts/demo-001" \\
  -H "Authorization: Bearer $PULSE_KEY" -H "Content-Type: application/json" \\
  -d '{ "widget_sites": ["app.example.com", "staging.example.com"] }'
# → "widget": { "key": "pk_…", "sites": ["https://app.example.com", …] }`,
      },
      {
        kind: 'text',
        text: "**2. Load the script** on the guest's page with that account's key. `data-button=\"none\"` leaves out Pulse's own floating button.",
      },
      {
        kind: 'code',
        language: 'html',
        code: `<script src="${appUrl}/widget.js" data-key="pk_…" data-button="none" data-heading="How was your visit?" async></script>`,
      },
      {
        kind: 'text',
        text: '**3. Open it from your buttons.** `heading` titles that opening only. `context` travels with the note: up to 10 fields of your own, values up to 200 characters.',
      },
      {
        kind: 'code',
        language: 'js',
        code: `// "Rate the venue"
Pulse.open({ context: { rating: 'venue', order_id: 'o_981' } })

// "Rate this dish"
Pulse.open({
  heading: 'How was the Fish & Chips?',
  context: { rating: 'dish', dish: 'Fish & Chips', dish_id: '42', order_id: 'o_981' },
})`,
      },
      {
        kind: 'text',
        text: 'The note comes back in `GET /feedback` and in `feedback.created` with your fields under `context.custom`, next to the transcript, summary and sentiment. It uses one pulse from your pool, like any other note.',
      },
      {
        kind: 'list',
        items: [
          'Each account has its own key, so load the key of the business the guest is at.',
          'A site not on the list gets an empty panel: browsers refuse to show the recorder there.',
          `A Content-Security-Policy on your pages needs Pulse in \`script-src\` and \`frame-src\`, and a Permissions-Policy must allow \`microphone=("${appUrl}")\`.`,
          '`context` is shown to the business as you sent it. Never put secrets or guest contact details in it.',
          "The recorder speaks English or German and follows your page: its `<html lang>` and whether it is dark, checked at each opening. `heading` is your text, so send it in the guest's language.",
        ],
      },
    ],
  },
  {
    id: 'spots',
    title: 'Spots',
    blocks: [
      {
        kind: 'text',
        text: 'A spot is anything with its own QR code: a table, a counter, a branch.',
      },
      {
        kind: 'table',
        head: ['Method', 'Path', 'What'],
        rows: [
          [
            '`PUT`',
            '`/accounts/{external_id}/spots/{spot_id}`',
            '`{ "name": "Table 6" }`. Create (`201`), rename (`200`), or bring back an archived one.',
          ],
          ['`GET`', '`/accounts/{external_id}/spots`', 'Active spots.'],
          [
            '`DELETE`',
            '`/accounts/{external_id}/spots/{spot_id}`',
            'Archive. Old notes keep their label.',
          ],
        ],
      },
      {
        kind: 'text',
        text: 'Each spot has a `feedback_url` like `/f/test-cafe-130?spot=table-6`. Link to it or print it as a QR code. The slug never changes on rename, so printed codes keep working. An account can have up to 500 spots.',
      },
    ],
  },
  {
    id: 'feedback',
    title: 'Feedback',
    blocks: [
      {
        kind: 'table',
        head: ['Method', 'Path', 'What'],
        rows: [
          [
            '`GET`',
            '`/feedback?account=&since=&limit=&cursor=`',
            'Oldest first, up to 100 a page.',
          ],
          ['`GET`', '`/feedback/{id}`', 'One note.'],
          [
            '`GET`',
            '`/feedback/{id}/audio`',
            '`{ url, expires_in }`: a signed link to the recording, valid an hour.',
          ],
        ],
      },
      {
        kind: 'text',
        text: 'Read `data` and pass `next_cursor` as `cursor` until it is `null`. Overlap `since` windows and upsert by ID. Recheck processing notes and periodically reconcile older records for late arrivals.',
      },
      {
        kind: 'code',
        language: 'json',
        code: `{
  "id": "2b0e…",
  "account": { "id": "…", "external_id": "loc_123" },
  "spot": { "id": "…", "external_id": "tbl_6", "name": "Table 6", "slug": "table-6" },
  "created_at": "2026-12-04T19:02:11.123Z",
  "status": "ready",
  "source": "voice",
  "channel": "qr",
  "duration": 34,
  "has_audio": true,
  "customer_name": null,
  "sentiment": "negative",
  "language": "Turkish",
  "transcript": "…",
  "translation": "…",
  "translation_language": "de",
  "summary": "…",
  "themes": ["wait time"],
  "likes": ["jollof rice"],
  "dislikes": ["20 minute wait for the bill"],
  "context": null
}`,
      },
      {
        kind: 'text',
        text: "`context` is whatever the page that embedded the widget passed in, as given. It can include that site's own user ID or email.",
      },
      {
        kind: 'text',
        text: 'A transcript can arrive during `processing`. Check again for `ready` or `failed`. Reply addresses stay private.',
      },
      {
        kind: 'text',
        text: '`likes` and `dislikes` are short phrases in `translation_language`, up to five each, empty when the guest named nothing. Notes analysed before they were added have them empty.',
      },
    ],
  },
  {
    id: 'webhooks',
    title: 'Webhooks',
    blocks: [
      {
        kind: 'table',
        head: ['Method', 'Path', 'What'],
        rows: [
          [
            '`POST`',
            '`/webhooks`',
            '`{ url, events?, description? }`. Returns the `secret` once. Up to 10 endpoints.',
          ],
          ['`GET`', '`/webhooks`', 'Your endpoints.'],
          [
            '`PATCH`',
            '`/webhooks/{id}`',
            'Change `url`, `events`, `description`, or `enabled`.',
          ],
          ['`DELETE`', '`/webhooks/{id}`', 'Remove it and its log.'],
          [
            '`POST`',
            '`/webhooks/{id}/rotate-secret`',
            'A new secret, shown once. The old one stops at once.',
          ],
          [
            '`POST`',
            '`/webhooks/{id}/ping`',
            'Send a `ping` now and return the delivery.',
          ],
          [
            '`GET`',
            '`/webhook-deliveries?endpoint=&status=&cursor=`',
            'The log, newest first.',
          ],
          [
            '`POST`',
            '`/webhook-deliveries/{id}/retry`',
            'Send again, with a fresh set of retries.',
          ],
        ],
      },
      {
        kind: 'text',
        text: '**Events.** An endpoint with no `events` gets all of them.',
      },
      {
        kind: 'table',
        head: ['Event', 'When', '`data`'],
        rows: [
          [
            '`feedback.created`',
            'First processing result. Check `status`. A failed note can have a null transcript and update later.',
            '`{ feedback }`',
          ],
          [
            '`feedback.updated`',
            'A note that failed was analysed again.',
            '`{ feedback }`',
          ],
          [
            '`feedback.deleted`',
            'The owner deleted a note. Delete your copy.',
            '`{ feedback: { id, account } }`',
          ],
          [
            '`account.deleted`',
            'An account was deleted.',
            '`{ account: { id, external_id } }`',
          ],
          [
            '`pulses.low`',
            'The pool reached `low_balance_at`, or 0.',
            '`{ pulses_remaining, low_balance_at, top_up_url }`',
          ],
          ['`ping`', 'You asked for a test.', '`{ message }`'],
        ],
      },
      {
        kind: 'text',
        text: 'Treat `feedback.created` and `feedback.updated` as upserts on `data.feedback.id`.',
      },
      { kind: 'text', text: '**Payload.**' },
      {
        kind: 'code',
        language: 'json',
        code: '{ "id": "evt_…", "type": "feedback.created", "created_at": "…", "data": { … } }',
      },
      {
        kind: 'text',
        text: '**Signing.** Deliveries follow [Standard Webhooks](https://www.standardwebhooks.com): headers `webhook-id`, `webhook-timestamp` and `webhook-signature` (`v1,<base64 HMAC-SHA256 of "id.timestamp.body">`, keyed with the base64 part of your `whsec_` secret). Any Standard Webhooks library verifies them. Reject timestamps older than 5 minutes, and dedupe on `webhook-id`, which stays the same across retries.',
      },
      { kind: 'text', text: '**Delivery.**' },
      {
        kind: 'list',
        items: [
          'Answer with any `2xx` within 10 seconds. Redirects are not followed.',
          'Failures are retried after at least 1 min, 5 min, 30 min, 2 h, 6 h, 12 h and 24 h, then marked `failed`. A retry goes out when it is due and Pulse next sends you an event or you call the API, and at least once a day.',
          'Treat `feedback.updated` as an upsert: if analysis was interrupted, a note can arrive as `updated` without a `created` first.',
          "Order isn't guaranteed.",
          "The endpoint must be public. Pulse looks up its address before every send and won't send to a private network.",
          '`410 Gone` turns the endpoint off. So does 3 days of nothing but failures. Turn it back on with `PATCH { "enabled": true }`.',
          'The log keeps 30 days. Entries for a deleted note or account are removed with it.',
        ],
      },
    ],
  },
  {
    id: 'billing',
    title: 'Billing',
    blocks: [
      {
        kind: 'text',
        text: "Your accounts draw from your pool. An account's own pulses, if it bought any before joining you, go first. When the pool is empty, feedback pages stop taking notes, so watch `pulses.low`. Your contact gets an email at the same moment. To add pulses, your contact can follow the link in that email or `top_up_url` (both open the partner dashboard, which only your contact can sign in to). For a payment link anyone on your team can use, call `POST /balance/checkout`. Or write to support@pulseapp.click for an invoice. Your accounts can't buy pulses themselves; their dashboard says their pulses come with you.",
      },
    ],
  },
]

const blockMarkdown = (block: PartnerDocBlock): Array<string> => {
  switch (block.kind) {
    case 'text':
      return [block.text]
    case 'list':
      return block.items.map((item) => `- ${item}`)
    case 'code':
      return ['```' + block.language, block.code, '```']
    case 'table':
      return [
        `| ${block.head.join(' | ')} |`,
        `| ${block.head.map(() => '---').join(' | ')} |`,
        ...block.rows.map((row) => `| ${row.join(' | ')} |`),
      ]
  }
}

/** The whole reference as Markdown. */
export const partnerApiMarkdown = (appUrl: string) => {
  const lines = ['# Partner API']
  for (const block of partnerDocsIntro(appUrl)) {
    lines.push('', ...blockMarkdown(block))
  }
  for (const section of partnerDocs(appUrl)) {
    lines.push('', `## ${section.title}`)
    for (const block of section.blocks) {
      lines.push('', ...blockMarkdown(block))
    }
  }
  return lines.join('\n') + '\n'
}
