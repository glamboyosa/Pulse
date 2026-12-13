import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ChevronDown, LogOut } from 'lucide-react'

import { getCurrentPartner, partnerLogoutAction } from '../actions/partner'
import { CopyButton } from '@/components/copy-button'
import { PartnerTopupForm } from '@/components/partner-topup-form'
import { PulseLogo } from '@/components/pulse-logo'
import { PurchaseReturn } from '@/components/purchase-return'
import { Button } from '@/components/ui/button'
import { SENTIMENT_STYLE, isSentiment } from '@/lib/sentiment'
import { partnerPurchasedSince } from '@/server/billing'
import { partnerDashboard } from '@/server/partner-dashboard'

export const metadata = {
  title: 'Partner dashboard',
  robots: { index: false },
}

const SUPPORT = 'support@pulseapp.click'
const ROLL_KEY_MAIL = `mailto:${SUPPORT}?subject=${encodeURIComponent('Roll our partner API key')}`

const dateTime = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'UTC',
})
const date = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
})
const when = (value: string | Date) => `${dateTime.format(new Date(value))} UTC`
const count = (value: number) => value.toLocaleString('en-US')
// Invoiced credits can be in another currency; checkouts are in USD.
const money = (cents: number, currency: string | null) =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: currency ?? 'USD',
  }).format(cents / 100)

const label = 'text-xs font-bold uppercase tracking-wider text-muted-foreground'
const card = 'rounded-lg border-2 border-foreground bg-card'
const sectionTitle = 'text-xl font-black uppercase'

// A delivery is pending until it is delivered or out of retries.
const deliveryStyle = (status: string) =>
  status === 'delivered'
    ? { label: 'Delivered', className: 'bg-positive text-white' }
    : status === 'failed'
      ? { label: 'Failed', className: 'bg-negative text-white' }
      : { label: 'Retrying', className: 'bg-neutral' }

const QUICKSTART = [
  'Keep the API key Pulse sent you on your server.',
  'PUT an account with your ID for the business.',
  'PUT a spot with your ID for the table or room.',
  'Add a webhook endpoint, open the spot’s feedback link and leave a note.',
]

export default async function PartnerDashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ payment?: string; after?: string }>
}) {
  const partner = await getCurrentPartner()
  if (!partner) redirect('/partner/login')

  const params = await searchParams
  const backFromCheckout = params.payment === 'success'
  const checkoutStarted =
    typeof params.after === 'string' && /^\d+$/.test(params.after)
      ? new Date(Number(params.after))
      : null
  const [data, credited] = await Promise.all([
    partnerDashboard(partner),
    backFromCheckout && checkoutStarted
      ? partnerPurchasedSince(partner.id, checkoutStarted)
      : false,
  ])
  const spotCount = data.accounts.reduce(
    (sum, account) => sum + account.spots.length,
    0,
  )
  const isLow = partner.pulsesRemaining <= partner.lowBalanceAt

  return (
    <div className="min-h-dvh bg-secondary">
      {backFromCheckout && <PurchaseReturn credited={credited} />}
      <header className="border-b-2 border-foreground bg-background">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-4">
          <Link href="/partner" className="flex min-w-0 items-center gap-3">
            <PulseLogo className="size-8 shrink-0" />
            <span className="font-display text-2xl font-extrabold tracking-tight max-[359px]:sr-only">
              Pulse
            </span>
            <span className="rounded-md border-2 border-foreground px-2 py-0.5 text-xs font-bold uppercase">
              Partner
            </span>
          </Link>
          <div className="flex items-center gap-2 sm:gap-4">
            <Link href="/partner/test" className="font-bold underline">
              Test mode
            </Link>
            <Link
              href="/docs/partners.md"
              className="hidden sm:block font-bold underline-offset-4 hover:underline"
            >
              <span className="sm:hidden">Docs</span>
              <span className="hidden sm:inline">API reference</span>
            </Link>
            <div className="hidden text-right md:block">
              <p className="font-bold">{partner.name}</p>
              <p className="text-sm font-medium text-muted-foreground">
                {partner.contactEmail}
              </p>
            </div>
            <form action={partnerLogoutAction}>
              <Button type="submit" variant="outline">
                <LogOut aria-hidden="true" />
                Log out
              </Button>
            </form>
          </div>
        </div>
      </header>

      <main
        id="main"
        className="mx-auto max-w-6xl space-y-10 px-4 py-8 md:py-12"
      >
        <h1 className="text-4xl font-black md:text-5xl">{partner.name}</h1>

        {backFromCheckout && (
          <p role="status" className={`${card} p-4 font-bold shadow-brutal-sm`}>
            {credited
              ? 'Payment received. The pulses are in your pool.'
              : 'Payment received. Adding the pulses to your pool…'}
          </p>
        )}

        <section
          aria-labelledby="pool"
          className="grid gap-6 lg:grid-cols-[1.25fr_1fr]"
        >
          <div className={`${card} p-6 shadow-brutal`}>
            <h2 id="pool" className="sr-only">
              Pulse pool
            </h2>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-6 sm:grid-cols-4 lg:grid-cols-2">
              <div className="col-span-2 sm:col-span-4 lg:col-span-2">
                <dt className={label}>Pulses in your pool</dt>
                <dd className="font-display text-6xl font-extrabold tabular-nums md:text-7xl">
                  {count(partner.pulsesRemaining)}
                </dd>
                {isLow && (
                  <dd className="mt-2 font-semibold text-destructive">
                    {partner.pulsesRemaining <= 0
                      ? 'Empty. Feedback pages are not taking notes until you top up.'
                      : `Low. At 0, feedback pages stop taking notes.`}
                  </dd>
                )}
              </div>
              <div>
                <dt className={label}>Used this month</dt>
                <dd className="font-display text-3xl font-extrabold tabular-nums">
                  {count(data.usedThisMonth)}
                </dd>
              </div>
              <div>
                <dt className={label}>Accounts</dt>
                <dd className="font-display text-3xl font-extrabold tabular-nums">
                  {count(data.accounts.length)}
                </dd>
              </div>
              <div>
                <dt className={label}>Spots</dt>
                <dd className="font-display text-3xl font-extrabold tabular-nums">
                  {count(spotCount)}
                </dd>
              </div>
              <div>
                <dt className={label}>Alert at</dt>
                <dd className="font-display text-3xl font-extrabold tabular-nums">
                  {count(partner.lowBalanceAt)}
                </dd>
              </div>
            </dl>
          </div>

          <div className={`${card} space-y-4 p-6 shadow-brutal`}>
            <h2 id="buy" className={`${sectionTitle} scroll-mt-6`}>
              Buy pulses
            </h2>
            <PartnerTopupForm />
            {data.credits.length > 0 && (
              <details className="group border-t-2 border-foreground/15 pt-3">
                <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between font-bold [&::-webkit-details-marker]:hidden">
                  Top-up history
                  <ChevronDown
                    aria-hidden="true"
                    className="size-4 transition-transform duration-150 group-open:rotate-180"
                  />
                </summary>
                <ul className="mt-3 divide-y-2 divide-foreground/10 text-sm font-semibold tabular-nums">
                  {data.credits.map((credit) => (
                    <li
                      key={credit.id}
                      className="flex justify-between gap-3 py-2"
                    >
                      <span>{date.format(credit.createdAt)}</span>
                      <span className="text-muted-foreground">
                        {credit.note ?? credit.reference}
                      </span>
                      <span>
                        {credit.pulses > 0 && '+'}
                        {count(credit.pulses)}
                        {credit.priceCents
                          ? ` · ${money(credit.priceCents, credit.currency)}`
                          : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        </section>

        {data.accounts.length === 0 && (
          <section aria-labelledby="start" className={`${card} p-6`}>
            <h2 id="start" className={`${sectionTitle} mb-4`}>
              Get started
            </h2>
            <ol className="mb-4 grid gap-3 md:grid-cols-4">
              {QUICKSTART.map((step, i) => (
                <li key={step} className="flex gap-3 font-semibold">
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-md border-2 border-foreground bg-accent font-display font-extrabold">
                    {i + 1}
                  </span>
                  {step}
                </li>
              ))}
            </ol>
            <Link
              href="/docs/partners.md"
              className="font-bold underline underline-offset-4"
            >
              Follow the quickstart in the API reference
            </Link>
          </section>
        )}

        <div className="grid gap-10 lg:grid-cols-[1.5fr_1fr] lg:gap-6">
          <section aria-labelledby="feedback" className="min-w-0">
            <h2 id="feedback" className={`${sectionTitle} mb-4`}>
              Recent feedback
            </h2>
            {data.feedback.length === 0 ? (
              <p className={`${card} p-4 font-semibold`}>
                No feedback yet. Notes show up here as soon as a customer leaves
                one.
              </p>
            ) : (
              <ul className={`${card} divide-y-2 divide-foreground/15`}>
                {data.feedback.map((note) => {
                  const sentiment = isSentiment(note.sentiment)
                    ? SENTIMENT_STYLE[note.sentiment]
                    : null
                  return (
                    <li key={note.id} className="space-y-2 p-4">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-bold">
                        {sentiment && (
                          <span
                            className={`rounded-md border-2 border-foreground px-1.5 text-xs uppercase ${sentiment.className}`}
                          >
                            {sentiment.label}
                          </span>
                        )}
                        <span className="min-w-0 truncate">
                          {note.accountName ?? note.account.external_id}
                          {note.spot && ` · ${note.spot.name}`}
                        </span>
                        <span className="ml-auto font-semibold text-muted-foreground tabular-nums">
                          {when(note.created_at)}
                        </span>
                      </div>
                      <p className="line-clamp-3 font-medium text-pretty">
                        {note.status === 'processing'
                          ? 'Transcribing…'
                          : (note.summary ??
                            note.translation ??
                            note.transcript ??
                            'Nothing usable was said.')}
                      </p>
                      {note.language && (
                        <p className="text-xs font-semibold text-muted-foreground">
                          {note.source === 'voice' ? 'Spoken' : 'Typed'} in{' '}
                          {note.language}
                        </p>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </section>

          <div className="min-w-0 space-y-10">
            <section aria-labelledby="webhooks">
              <h2 id="webhooks" className={`${sectionTitle} mb-4`}>
                Webhooks
              </h2>
              <div className={`${card} divide-y-2 divide-foreground/15`}>
                {data.endpoints.length === 0 ? (
                  <p className="p-4 font-semibold">
                    No endpoints yet. Add one with{' '}
                    <code className="text-sm">POST /webhooks</code>.
                  </p>
                ) : (
                  data.endpoints.map((endpoint) => (
                    <div key={endpoint.id} className="space-y-1 p-4">
                      <div className="flex items-center justify-between gap-3">
                        <code className="min-w-0 truncate text-sm font-semibold">
                          {endpoint.url}
                        </code>
                        <span
                          className={`shrink-0 rounded-md border-2 border-foreground px-1.5 text-xs font-bold uppercase ${endpoint.enabled ? '' : 'bg-negative text-white'}`}
                        >
                          {endpoint.enabled ? 'On' : 'Off'}
                        </span>
                      </div>
                      <p className="text-xs font-semibold text-muted-foreground">
                        {endpoint.events.length === 0
                          ? 'All events'
                          : endpoint.events.join(', ')}
                        {endpoint.disabled_reason &&
                          ` · ${endpoint.disabled_reason}`}
                      </p>
                    </div>
                  ))
                )}
                {data.deliveries.length > 0 && (
                  <div className="p-4">
                    <h3 className={`${label} mb-2`}>Latest deliveries</h3>
                    <ul className="space-y-3 text-sm">
                      {data.deliveries.map((delivery) => {
                        const status = deliveryStyle(delivery.status)
                        return (
                          <li
                            key={delivery.id}
                            className="grid grid-cols-[auto_1fr] items-center gap-x-2 gap-y-0.5"
                          >
                            <span
                              className={`rounded-md border-2 border-foreground px-1.5 text-center text-xs font-bold uppercase ${status.className}`}
                            >
                              {status.label}
                            </span>
                            <code className="min-w-0 truncate font-semibold">
                              {delivery.event_type}
                            </code>
                            <span className="col-start-2 min-w-0 truncate text-xs font-semibold text-muted-foreground tabular-nums">
                              {delivery.last_status_code
                                ? `HTTP ${delivery.last_status_code}`
                                : (delivery.last_error ?? 'Not sent yet')}{' '}
                              · {when(delivery.created_at)}
                            </span>
                          </li>
                        )
                      })}
                    </ul>
                  </div>
                )}
              </div>
            </section>

            <section aria-labelledby="keys">
              <h2 id="keys" className={`${sectionTitle} mb-4`}>
                API keys
              </h2>
              <div className={`${card} divide-y-2 divide-foreground/15`}>
                {data.keys.length === 0 ? (
                  <p className="p-4 font-semibold">No live keys.</p>
                ) : (
                  data.keys.map((key) => (
                    <div key={key.id} className="space-y-1 p-4">
                      <div className="flex items-center justify-between gap-3">
                        <span className="font-bold">{key.name}</span>
                        <code
                          aria-label={`Key starting ${key.prefix}`}
                          className="text-sm font-semibold"
                        >
                          {key.prefix}
                          <span aria-hidden="true">••••••••</span>
                        </code>
                      </div>
                      <p className="text-xs font-semibold text-muted-foreground">
                        Created {date.format(key.createdAt)} ·{' '}
                        {key.lastUsedAt
                          ? `last used ${when(key.lastUsedAt)}`
                          : 'never used'}
                      </p>
                    </div>
                  ))
                )}
                <p className="p-4 text-sm font-semibold">
                  Pulse shows a key once, when it’s issued. To roll one,{' '}
                  <a
                    href={ROLL_KEY_MAIL}
                    className="underline underline-offset-4"
                  >
                    email {SUPPORT}
                  </a>
                  : you get the new key before the old one stops.
                </p>
              </div>
            </section>
          </div>
        </div>

        <section aria-labelledby="accounts">
          <h2 id="accounts" className={`${sectionTitle} mb-4`}>
            Accounts and spots
          </h2>
          {data.accounts.length === 0 ? (
            <p className={`${card} p-4 font-semibold`}>
              No accounts yet. Create one with{' '}
              <code className="text-sm">PUT /accounts/&#123;your_id&#125;</code>
              .
            </p>
          ) : (
            <ul className={`${card} divide-y-2 divide-foreground/15`}>
              {data.accounts.map((account) => (
                <li key={account.id}>
                  <details className="group">
                    <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-4 gap-y-1 p-4 hover:bg-secondary/60 [&::-webkit-details-marker]:hidden">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-bold">
                          {account.name}
                        </span>
                        <code className="text-xs font-semibold text-muted-foreground">
                          {account.external_id}
                        </code>
                      </span>
                      <span className="text-sm font-semibold tabular-nums text-muted-foreground">
                        {count(account.spots.length)}{' '}
                        {account.spots.length === 1 ? 'spot' : 'spots'} ·{' '}
                        {count(account.usedThisMonth)} this month
                      </span>
                      <ChevronDown
                        aria-hidden="true"
                        className="size-4 transition-transform duration-150 group-open:rotate-180"
                      />
                    </summary>
                    <div className="space-y-5 border-t-2 border-foreground/15 bg-secondary/40 p-4">
                      <LinkRow
                        name="Main page"
                        url={account.feedback_url}
                        describes={`${account.name} main page`}
                      />
                      {account.spots.map((spot) => (
                        <LinkRow
                          key={spot.id}
                          name={spot.name}
                          externalId={spot.external_id}
                          url={spot.feedback_url}
                          describes={`${account.name}, ${spot.name}`}
                        />
                      ))}
                    </div>
                  </details>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
    </div>
  )
}

/** A feedback link with its name and a copy button. */
const LinkRow = ({
  name,
  externalId,
  url,
  describes,
}: {
  name: string
  externalId?: string | null
  url: string
  describes: string
}) => (
  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
    <div className="min-w-0 flex-1">
      <p className="font-bold">
        {name}
        {externalId && (
          <code className="ml-2 text-xs font-semibold text-muted-foreground">
            {externalId}
          </code>
        )}
      </p>
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        className="block truncate text-sm font-semibold underline underline-offset-4"
      >
        {url}
      </a>
    </div>
    <CopyButton text={url} label="Copy link" describes={describes} />
  </div>
)
