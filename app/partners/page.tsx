import Link from 'next/link'
import {
  BadgeCheck,
  Code2,
  Languages,
  Layers,
  Palette,
  Webhook,
} from 'lucide-react'

import { getCurrentUser } from '../actions/auth'
import { pageMetadata } from '../layout'
import { PulseLogo } from '@/components/pulse-logo'
import { Button } from '@/components/ui/button'
import { PARTNER_GMAIL, PARTNER_MAILTO } from '@/lib/partner-contact'

const title = 'Voice feedback inside your platform'
const description =
  'Each business gets a Pulse feedback page in your theme. Create accounts and tables through an API, get each note back by webhook, and pay for pulses from one shared pool.'

export const metadata = pageMetadata({
  title,
  description: `For software that serves restaurants, shops, hotels or events. ${description}`,
  path: '/partners',
})

const STEPS = [
  {
    title: 'Create an account per customer',
    body: 'One call with your own ID, a name and an email. Pulse sets up their dashboard and a feedback page in your theme.',
  },
  {
    title: 'Sync their tables or rooms',
    body: 'Send each table, room, counter or stand with your ID for it. Each one gets its own feedback link for a QR code.',
  },
  {
    title: 'Get every note back',
    body: 'Signed webhooks deliver each note with its transcript, translation, summary and sentiment, ready to show in your product.',
  },
]

const FEATURES = [
  {
    icon: Palette,
    title: 'Your theme by default',
    body: 'Set the question, accent colour, thank-you message and summary language once. Every account starts there and can change its own.',
  },
  {
    icon: BadgeCheck,
    title: 'Your name on the page',
    body: 'Powered by Pulse, your name next to ours, or no Pulse badge at all with your own privacy link.',
  },
  {
    icon: Layers,
    title: 'One pool of pulses',
    body: 'All your accounts draw from one balance. You get an email and a webhook when it runs low, and usage per account each month.',
  },
  {
    icon: Webhook,
    title: 'Webhooks you can trust',
    body: 'Standard Webhooks signatures, retries with backoff, a 30-day delivery log, and any delivery can be sent again.',
  },
  {
    icon: Code2,
    title: 'A plain REST API',
    body: 'Page through feedback, fetch the audio, manage webhook endpoints and rotate secrets. Accounts and tables use your IDs, so you keep no mapping table.',
  },
  {
    icon: Languages,
    title: 'Any language, read in theirs',
    body: 'Guests speak in the language they think in. Each owner reads a translation into the language they chose.',
  },
]

const QUICKSTART = [
  'We send you an API key.',
  'PUT an account with your ID for the business.',
  'PUT a spot with your ID for the table or room.',
  'Open the spot’s feedback_url and leave a note.',
  'Receive the feedback.created webhook.',
]

const SNIPPET = `curl -X PUT "$PULSE/accounts/store-1042" \\
  -H "Authorization: Bearer $PULSE_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"name": "Cafe Linde", "email": "owner@cafe-linde.example"}'

curl -X PUT "$PULSE/accounts/store-1042/spots/table-6" \\
  -H "Authorization: Bearer $PULSE_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"name": "Table 6"}'`

const COMPARISON = [
  {
    heading: 'Pulse for software',
    who: 'You build a website or app and want feedback from your own users.',
    how: 'Paste one script tag. Notes come to your Pulse dashboard.',
    href: '/software',
    link: 'See Pulse for software',
  },
  {
    heading: 'Pulse for platforms',
    who: 'Your software serves restaurants, shops, hotels or events, and you want to give every business on it feedback.',
    how: 'Create their accounts through the API. Notes come to them and to you.',
    href: null,
    link: null,
  },
]

export default async function PartnersPage() {
  const user = await getCurrentUser()

  return (
    <div className="min-h-dvh bg-background">
      <header className="border-b-2 border-foreground">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-4">
          <Link href="/" className="flex items-center gap-2.5">
            <PulseLogo className="size-8" />
            <span className="font-display text-2xl font-extrabold tracking-tight">
              Pulse
            </span>
          </Link>
          <nav aria-label="Main" className="flex items-center gap-1 md:gap-6">
            <Link
              href="/"
              className="hidden font-semibold hover:underline md:inline"
            >
              For restaurants and shops
            </Link>
            <Link
              href="/software"
              className="hidden font-semibold hover:underline md:inline"
            >
              For software
            </Link>
            <Link
              href="/partner/login"
              className="px-2 font-semibold whitespace-nowrap hover:underline"
            >
              <span className="md:hidden">Sign in</span>
              <span className="hidden md:inline">Partner sign in</span>
            </Link>
            {user ? (
              <Button asChild variant="accent">
                <Link href="/dashboard">Dashboard</Link>
              </Button>
            ) : (
              <Button asChild variant="accent">
                <a href={PARTNER_MAILTO}>Talk to us</a>
              </Button>
            )}
          </nav>
        </div>
      </header>

      <main id="main">
        <section className="border-b-2 border-foreground">
          <div className="mx-auto grid max-w-6xl items-center gap-16 px-4 pt-14 pb-24 md:grid-cols-[1.1fr_1fr] md:pt-20 md:pb-28">
            <div>
              <p className="mb-5 inline-block rounded-md border-2 border-foreground bg-accent px-3 py-1 text-sm font-bold">
                For software that serves restaurants, shops, hotels and events
              </p>
              <h1 className="mb-6 text-5xl leading-[0.95] font-extrabold tracking-tight md:text-7xl">
                Give every business on your platform a voice from its guests.
              </h1>
              <p className="mb-8 max-w-[52ch] text-lg font-medium text-muted-foreground md:text-xl">
                {description}
              </p>
              <div className="flex flex-wrap items-center gap-x-6 gap-y-4">
                <Button asChild size="lg">
                  <a href={PARTNER_MAILTO}>Talk to us</a>
                </Button>
                <Link
                  href="/docs/partners"
                  className="font-bold underline underline-offset-4"
                >
                  Read the API reference
                </Link>
              </div>
              <p className="mt-4 text-sm font-semibold text-muted-foreground">
                No mail app?{' '}
                <a
                  href={PARTNER_GMAIL}
                  target="_blank"
                  rel="noreferrer"
                  className="underline underline-offset-4"
                >
                  Write to us from Gmail
                </a>
              </p>
              <p className="mt-4 font-semibold text-muted-foreground">
                We set up new partners by hand, usually within one business day.
              </p>
            </div>

            <div
              role="img"
              aria-label="A partner-themed feedback page for Table 6 with the partner's name next to Pulse, and the webhook the partner receives for the note"
              className="pointer-events-none min-w-0 select-none space-y-5"
            >
              <div className="rounded-lg border-2 border-foreground bg-card p-5 shadow-brutal">
                <span className="mb-4 inline-block rounded-md border-2 border-foreground px-2 py-0.5 text-xs font-bold uppercase">
                  Table 6
                </span>
                <p className="mb-5 font-display text-2xl font-extrabold">
                  Wie war es heute?
                </p>
                <div className="mb-5 flex items-center gap-3">
                  <span className="flex size-12 items-center justify-center rounded-full border-2 border-foreground bg-foreground">
                    <span className="size-4 rounded-full bg-background" />
                  </span>
                  <span className="h-3 flex-1 rounded bg-secondary" />
                </div>
                <p className="text-xs font-semibold text-muted-foreground">
                  Your app · Powered by Pulse
                </p>
              </div>
              <pre className="overflow-hidden rounded-lg border-2 border-foreground bg-card p-5 text-xs leading-relaxed shadow-brutal-lg">
                <code>{`{
  "type": "feedback.created",
  "data": { "feedback": {
    "account": { "external_id": "store-1042" },
    "spot": { "external_id": "table-6" },
    "sentiment": "negative",
    "language": "Turkish",
    "summary": "Waited 40 minutes for mains."
  } }
}`}</code>
              </pre>
            </div>
          </div>
        </section>

        <section className="border-b-2 border-foreground bg-secondary">
          <div className="mx-auto max-w-6xl px-4 py-20">
            <h2 className="mb-12 text-4xl font-extrabold tracking-tight md:text-5xl">
              How it works
            </h2>
            <ol className="grid gap-6 md:grid-cols-3">
              {STEPS.map((step, i) => (
                <li
                  key={step.title}
                  className="rounded-lg border-2 border-foreground bg-card p-6 shadow-brutal"
                >
                  <span className="mb-4 flex size-12 items-center justify-center rounded-md border-2 border-foreground bg-accent font-display text-2xl font-extrabold">
                    {i + 1}
                  </span>
                  <h3 className="mb-2 text-2xl font-bold">{step.title}</h3>
                  <p className="font-medium text-muted-foreground">
                    {step.body}
                  </p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="border-b-2 border-foreground">
          <div className="mx-auto grid max-w-6xl gap-10 px-4 py-20 md:grid-cols-[1fr_1.3fr]">
            <div>
              <h2 className="mb-8 text-4xl font-extrabold tracking-tight md:text-5xl">
                Your first 15 minutes
              </h2>
              <ol className="space-y-3">
                {QUICKSTART.map((step, i) => (
                  <li key={step} className="flex gap-3 text-lg font-semibold">
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-md border-2 border-foreground font-display font-extrabold">
                      {i + 1}
                    </span>
                    <span className="pt-0.5">{step}</span>
                  </li>
                ))}
              </ol>
            </div>
            <div className="min-w-0">
              <pre
                tabIndex={0}
                aria-label="Creating an account and a table with curl"
                className="overflow-x-auto rounded-lg border-2 border-foreground bg-card p-5 text-sm shadow-brutal"
              >
                <code>{SNIPPET}</code>
              </pre>
              <p className="mt-4 font-semibold">
                <Link
                  href="/docs/partners#first-15-minutes"
                  className="font-bold underline underline-offset-4"
                >
                  Follow the quickstart
                </Link>{' '}
                in the API reference, then watch notes arrive in your partner
                dashboard.
              </p>
            </div>
          </div>
        </section>

        <section className="border-b-2 border-foreground">
          <div className="mx-auto max-w-6xl px-4 py-20">
            <h2 className="mb-12 max-w-[20ch] text-4xl font-extrabold tracking-tight md:text-5xl">
              Built in, not bolted on
            </h2>
            <ul className="grid gap-px overflow-hidden rounded-lg border-2 border-foreground bg-foreground sm:grid-cols-2 lg:grid-cols-3">
              {FEATURES.map(({ icon: Icon, title: name, body }) => (
                <li key={name} className="bg-card p-6">
                  <Icon
                    className="mb-4 size-7"
                    strokeWidth={2.25}
                    aria-hidden="true"
                  />
                  <h3 className="mb-2 text-xl font-bold leading-tight">
                    {name}
                  </h3>
                  <p className="font-medium text-muted-foreground">{body}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="border-b-2 border-foreground bg-secondary">
          <div className="mx-auto max-w-6xl px-4 py-20">
            <h2 className="mb-12 text-4xl font-extrabold tracking-tight md:text-5xl">
              Platform or software?
            </h2>
            <div className="grid gap-6 md:grid-cols-2">
              {COMPARISON.map((option) => (
                <div
                  key={option.heading}
                  className="rounded-lg border-2 border-foreground bg-card p-6 shadow-brutal"
                >
                  <h3 className="mb-3 text-2xl font-bold">{option.heading}</h3>
                  <p className="mb-2 font-semibold">{option.who}</p>
                  <p className="font-medium text-muted-foreground">
                    {option.how}
                  </p>
                  {option.href && (
                    <Link
                      href={option.href}
                      className="mt-4 inline-block font-bold underline underline-offset-4"
                    >
                      {option.link}
                    </Link>
                  )}
                </div>
              ))}
            </div>
            <p className="mt-10 max-w-[60ch] text-lg font-medium text-muted-foreground">
              Pulses are billed to you, not to your customers, at a volume price
              we agree with you.
            </p>
          </div>
        </section>

        <section className="bg-foreground text-background">
          <div className="mx-auto max-w-6xl px-4 py-20 text-center">
            <h2 className="mx-auto mb-6 max-w-[18ch] text-4xl font-extrabold tracking-tight md:text-6xl">
              Your customers’ guests have things to say.
            </h2>
            <Button
              asChild
              size="lg"
              variant="accent"
              className="border-background"
            >
              <a href={PARTNER_MAILTO}>Talk to us</a>
            </Button>
          </div>
        </section>
      </main>

      <footer className="border-t-2 border-foreground">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-8 text-sm font-semibold">
          <span className="flex items-center gap-2">
            <PulseLogo className="size-5" />© 2026 Pulse
          </span>
          <nav aria-label="Footer" className="flex flex-wrap gap-x-6 gap-y-2">
            <Link href="/" className="hover:underline">
              For restaurants and shops
            </Link>
            <Link href="/software" className="hover:underline">
              For software
            </Link>
            <Link href="/docs/partners" className="hover:underline">
              Partner API
            </Link>
            <Link href="/partner/login" className="hover:underline">
              Partner sign in
            </Link>
            <Link href="/privacy" className="hover:underline">
              Privacy
            </Link>
            <Link href="/terms" className="hover:underline">
              Terms
            </Link>
            <Link href="/dpa" className="hover:underline">
              Data processing
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  )
}
