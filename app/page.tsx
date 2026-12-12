import Link from 'next/link'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import {
  BellRing,
  Languages,
  MapPin,
  MessageSquareReply,
  Printer,
  Sparkles,
  Star,
  Trash2,
} from 'lucide-react'

import { getCurrentUser } from './actions/auth'
import {
  appUrl,
  preview,
  description as siteDescription,
  title as siteTitle,
} from './layout'
import type { Metadata } from 'next'
import { BranchesMock } from '@/components/landing/branches-mock'
import { HeroMock } from '@/components/landing/hero-mock'
import { PulseLogo } from '@/components/pulse-logo'
import { Button } from '@/components/ui/button'
import {
  CUSTOM_PULSES_MAX,
  CUSTOM_PULSES_MIN,
  PACKS,
  formatLocalApprox,
  formatUsd,
} from '@/lib/pricing'
import {
  faqJsonLd,
  jsonLdScript,
  organizationJsonLd,
} from '@/lib/structured-data'
import { getLocalPricing } from '@/server/local-pricing'

const STEPS = [
  {
    title: 'Put a QR code on the table',
    body: 'Print a table tent or sticker in one click. One code per branch or table if you like.',
  },
  {
    title: 'Customers talk for a minute',
    body: 'They scan, tap record and say what they think, in any language. No app, no account, no form.',
  },
  {
    title: 'You hear it, then fix it',
    body: 'Every note arrives transcribed, translated and summarised. Unhappy ones reach your inbox straight away.',
  },
]

const FEATURES = [
  {
    icon: Languages,
    title: 'Any language, read in yours',
    body: 'Yoruba, Pidgin, French, Portuguese and many more are detected on their own and translated, with the original kept beside it.',
  },
  {
    icon: BellRing,
    title: 'Alerts for unhappy customers',
    body: 'Negative feedback comes as an email with a one-line summary, so you can make it right while they are still nearby.',
  },
  {
    icon: Sparkles,
    title: 'A weekly digest of what to fix',
    body: 'Every Monday: up to three fixes, each with how many people raised it and their own words.',
  },
  {
    icon: MapPin,
    title: 'Filter by Spot',
    body: 'Compare service at different venues or find every note from last weekend’s pop-up.',
  },
  {
    icon: Star,
    title: 'Your page, with a Google review prompt',
    body: 'Your logo and question on the page. After sending, everyone sees your thank-you offer and a link to review you on Google.',
  },
  {
    icon: MessageSquareReply,
    title: 'Reply without seeing their email',
    body: 'Customers can ask for a reply. You answer once from the dashboard; their address stays private.',
  },
  {
    icon: Printer,
    title: 'Print-ready table tents',
    body: 'A4 table tents and sticker sheets with your logo and question, ready for any printer or print shop.',
  },
  {
    icon: Trash2,
    title: 'Private by default',
    body: 'Recordings are deleted after 12 months. Export or delete everything whenever you want.',
  },
]

const FAQS = [
  {
    q: 'What is a pulse?',
    a: 'One piece of feedback: a voice note of up to two minutes, or typed feedback when a customer can’t record. Transcription, translation, the summary and the alerts are included. Pulses never expire.',
  },
  {
    q: 'Do customers need an app?',
    a: 'No. They scan the QR code with their phone camera and record in the browser. It works on iPhone and Android.',
  },
  {
    q: 'Which languages work?',
    a: 'Speech-to-text detects the language on its own, and it handles most widely spoken languages. We test with English, Nigerian Pidgin, Yoruba, French and Portuguese. Anything not in your language comes with a translation, and you choose that language: English, German, French, Japanese and about 30 more.',
  },
  {
    q: 'Is there a subscription?',
    a: 'No. Buy pulses when you need them. New businesses start with 5 free.',
  },
  {
    q: 'Do I need a credit card?',
    a: 'No. Your 5 free pulses need no credit card, and when you buy more, we never store your card.',
  },
  {
    q: 'What happens to recordings?',
    a: 'Only your business sees them. Recordings are deleted automatically after 12 months; transcripts stay until you delete them. The privacy page lists every service involved.',
  },
]

/**
 * The home page's link preview adds a short video of the hero. LinkedIn can't
 * play og:video and drops the image when one is present, so its crawler gets
 * the image alone.
 */
export const generateMetadata = async (): Promise<Metadata> => {
  const userAgent = (await headers()).get('user-agent') ?? ''
  if (userAgent.includes('LinkedInBot'))
    return { alternates: { canonical: '/' } }
  const video = new URL('/og-preview.mp4', appUrl).href
  return {
    alternates: { canonical: '/' },
    openGraph: {
      title: siteTitle,
      description: siteDescription,
      url: '/',
      siteName: 'Pulse',
      type: 'website',
      images: [{ ...preview, type: 'image/jpeg' }],
      videos: [
        {
          url: video,
          secureUrl: video,
          type: 'video/mp4',
          width: 1200,
          height: 630,
        },
      ],
    },
  }
}

export default async function HomePage() {
  const user = await getCurrentUser()
  // Signed-in owners who type the address or open a bookmark (a request the
  // browser starts itself) land on their dashboard. A click from inside Pulse
  // or another site still shows this page, so the homepage stays reachable.
  if (user && (await headers()).get('sec-fetch-site') === 'none') {
    redirect('/dashboard')
  }
  const cta = user
    ? { href: '/dashboard', label: 'Go to dashboard' }
    : { href: '/login', label: 'Start free: 5 pulses' }
  const localPricing = await getLocalPricing()

  return (
    <div className="min-h-dvh bg-background [overflow-wrap:anywhere]">
      {[organizationJsonLd(appUrl), faqJsonLd(FAQS)].map((data) => (
        <script
          key={String(data['@type'])}
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: jsonLdScript(data) }}
        />
      ))}
      <header className="border-b-2 border-foreground">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-5 py-4">
          <Link href="/" className="flex items-center gap-2.5">
            <PulseLogo className="size-8" />
            <span className="font-display text-3xl font-extrabold tracking-tighter">
              Pulse
            </span>
          </Link>
          <nav
            aria-label="Main"
            className="flex flex-wrap items-center gap-1 md:gap-6"
          >
            <a
              href="#how-it-works"
              className="hidden font-semibold hover:underline md:inline"
            >
              How it works
            </a>
            <a
              href="#features"
              className="hidden font-semibold hover:underline md:inline"
            >
              Features
            </a>
            <a
              href="#pricing"
              className="hidden font-semibold hover:underline md:inline"
            >
              Pricing
            </a>
            <Link
              href="/software"
              className="hidden font-semibold hover:underline md:inline"
            >
              For software
            </Link>
            <Link
              href="/partners"
              className="hidden font-semibold hover:underline lg:inline"
            >
              For platforms
            </Link>
            {!user && (
              <Link
                href="/login"
                className="px-3 font-semibold hover:underline"
              >
                Log in
              </Link>
            )}
            <Button asChild variant="accent">
              <Link href={cta.href}>{user ? 'Dashboard' : 'Start free'}</Link>
            </Button>
          </nav>
        </div>
      </header>

      <main id="main">
        <section className="mx-auto grid max-w-7xl grid-cols-1 items-center gap-12 px-5 py-12 sm:px-8 lg:grid-cols-[minmax(0,1.06fr)_minmax(0,1fr)] lg:gap-16 lg:py-24">
          <div className="min-w-0">
            <p className="flex items-center gap-2 font-mono text-xs font-bold tracking-wider uppercase before:size-3 before:rounded-full before:border-2 before:border-foreground before:bg-orange-400">
              Voice feedback for businesses
            </p>
            <h1 className="my-6 text-[min(6.4rem,calc(10vw+1rem))] leading-[0.94] font-extrabold tracking-[-0.066em] lg:text-[min(6.4rem,calc(6vw+1rem))]">
              Hear what
              <br /> customers
              <br />{' '}
              <span className="relative isolate before:absolute before:inset-x-0 before:bottom-[.1em] before:-z-10 before:h-[.23em] before:-rotate-2 before:bg-accent">
                really think.
              </span>
            </h1>
            <p className="max-w-[46ch] text-base font-medium leading-relaxed md:text-lg">
              Customers scan a QR code and leave a voice note in any language.
              You get a summary, an alert for unhappy customers and a Monday
              list of what to fix.
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-4">
              <Button asChild size="lg" variant="accent">
                <Link href={cta.href}>
                  {user ? 'Dashboard' : 'Start free'}{' '}
                  <span aria-hidden="true">→</span>
                </Link>
              </Button>
              {!user && (
                <span className="text-sm font-semibold">
                  5 free pulses · No card
                </span>
              )}
            </div>
          </div>
          <HeroMock />
        </section>
        <nav
          aria-label="Pulse for"
          className="border-y-2 border-foreground bg-accent"
        >
          <div className="mx-auto grid max-w-7xl grid-cols-2 gap-1 px-4 py-3 font-display text-xl font-extrabold tracking-tight sm:flex sm:flex-wrap sm:items-center sm:justify-between sm:text-2xl lg:text-3xl">
            {[
              ['Restaurants', '/restaurants'],
              ['Events', '#spots'],
              ['Software', '/software'],
              ['Partners', '/partners'],
            ].map(([name, href]) => (
              <Link
                key={name}
                href={href}
                className="flex min-h-12 items-center justify-center gap-2 hover:underline"
              >
                {name}{' '}
                <span aria-hidden="true">
                  {href.startsWith('#') ? '↓' : '↗'}
                </span>
              </Link>
            ))}
          </div>
        </nav>
        <section
          id="how-it-works"
          className="scroll-mt-4 border-b-2 border-foreground bg-secondary"
        >
          <div className="mx-auto max-w-7xl px-5 py-20">
            <h2 className="mb-12 text-5xl font-extrabold tracking-tighter md:text-7xl">
              Scan. Speak. Act.
            </h2>
            <ol className="grid gap-6 md:grid-cols-3">
              {STEPS.map((step) => (
                <li
                  key={step.title}
                  className="border-t-2 border-foreground pt-5"
                >
                  <h3 className="mb-2 text-2xl font-bold">{step.title}</h3>
                  <p className="font-medium text-muted-foreground">
                    {step.body}
                  </p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section
          id="spots"
          className="scroll-mt-4 border-b-2 border-foreground"
        >
          <div className="mx-auto grid max-w-7xl grid-cols-1 items-center gap-12 px-5 py-16 lg:grid-cols-2 lg:gap-20 lg:py-24">
            <div>
              <p className="mb-4 font-mono text-sm font-bold tracking-wider uppercase">
                Spots
              </p>
              <h2 className="mb-6 max-w-[13ch] text-5xl leading-[.96] font-extrabold tracking-tighter md:text-7xl">
                Know where it happened.
              </h2>
              <p className="max-w-[46ch] text-lg font-medium leading-relaxed">
                A Spot is a place or occasion you want to track. Give it a name
                and Pulse creates a link and QR code that tag every note with
                that name.
              </p>
              <p className="mt-4 max-w-[46ch] text-lg font-medium leading-relaxed">
                Make one for each branch or table, each venue at a festival, or
                every event you cater. Filter by Spot to see what happened
                where.
              </p>
            </div>
            <BranchesMock />
          </div>
        </section>
        <section
          id="features"
          className="scroll-mt-4 border-b-2 border-foreground bg-secondary"
        >
          <div className="mx-auto max-w-7xl px-5 py-16">
            <h2 className="mb-10 text-4xl font-extrabold tracking-tighter md:text-6xl">
              From a note to a fix.
            </h2>
            <ul className="grid gap-x-16 gap-y-8 md:grid-cols-2">
              {FEATURES.map(({ icon: Icon, title, body }) => (
                <li
                  key={title}
                  className="flex gap-4 border-t-2 border-foreground pt-5"
                >
                  <Icon aria-hidden="true" className="mt-1 size-6 shrink-0" />
                  <div>
                    <h3 className="mb-1 text-2xl font-bold">{title}</h3>
                    <p className="max-w-[52ch] font-medium text-muted-foreground">
                      {body}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </section>
        <section
          id="pricing"
          className="scroll-mt-4 border-b-2 border-foreground bg-secondary"
        >
          <div className="mx-auto max-w-7xl px-5 py-20">
            <h2 className="mb-4 text-4xl font-extrabold tracking-tight md:text-5xl">
              Pay per voice note
            </h2>
            <p className="mb-12 max-w-[60ch] text-lg font-medium text-muted-foreground">
              Start with 5 free pulses, no credit card needed. One pulse is one
              piece of feedback, with transcription, translation and alerts
              included. Or choose any amount from {CUSTOM_PULSES_MIN} to{' '}
              {CUSTOM_PULSES_MAX}. When you buy, we never store your card.
            </p>
            <ul className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {PACKS.map((pack) => {
                const popular = pack.id === 'popular'
                const perFeedbackCents = Math.round(
                  pack.priceCents / pack.pulses,
                )
                return (
                  <li
                    key={pack.id}
                    className={`flex flex-col rounded-lg border-2 border-foreground p-6 ${popular ? 'bg-accent shadow-brutal-lg' : 'bg-card shadow-brutal'}`}
                  >
                    <p className="mb-1 text-sm font-bold uppercase tracking-wider">
                      {popular ? 'Most popular' : `${pack.pulses} pulses`}
                    </p>
                    <p className="font-display text-5xl font-extrabold tabular-nums">
                      {formatUsd(pack.priceCents)}
                      {localPricing && (
                        <span className="ml-2 font-sans text-lg font-semibold text-muted-foreground">
                          ({formatLocalApprox(pack.priceCents, localPricing)})
                        </span>
                      )}
                    </p>
                    <p className="mt-1 mb-6 font-semibold text-muted-foreground tabular-nums">
                      {pack.pulses} pulses · {formatUsd(perFeedbackCents)}
                      {localPricing &&
                        ` (${formatLocalApprox(perFeedbackCents, localPricing)})`}{' '}
                      per feedback
                    </p>
                    <Button
                      asChild
                      variant={popular ? 'default' : 'outline'}
                      className="mt-auto"
                    >
                      <Link href={user ? '/buy-pulses' : '/login'}>
                        {user ? 'Buy pulses' : 'Start free'}
                      </Link>
                    </Button>
                  </li>
                )
              })}
            </ul>
            <div className="mt-6 flex flex-col gap-6 rounded-lg border-2 border-foreground bg-card p-6 shadow-brutal md:flex-row md:items-center md:justify-between">
              <div>
                <p className="mb-1 text-sm font-bold uppercase tracking-wider">
                  Flexible
                </p>
                <p className="mb-2 font-display text-2xl font-bold">
                  Events, groups and big venues
                </p>
                <p className="max-w-[60ch] font-medium text-muted-foreground">
                  Need more than {CUSTOM_PULSES_MAX} pulses at once? We’ll work
                  out a price that fits. Still no subscription.
                </p>
              </div>
              <div className="flex min-w-0 flex-col gap-2 md:items-end">
                <Button asChild variant="outline">
                  <a href="mailto:support@pulseapp.click?subject=Flexible%20pricing">
                    Talk to us
                  </a>
                </Button>
                <p className="text-sm font-semibold text-muted-foreground">
                  support@pulseapp.click
                </p>
              </div>
            </div>
          </div>
        </section>

        <section className="border-b-2 border-foreground">
          <div className="mx-auto max-w-3xl px-5 py-20">
            <h2 className="mb-10 text-4xl font-extrabold tracking-tight md:text-5xl">
              Questions
            </h2>
            <div className="divide-y-2 divide-foreground">
              {FAQS.map(({ q, a }) => (
                <div
                  key={q}
                  className="grid gap-2 py-6 md:grid-cols-[2fr_3fr] md:gap-10"
                >
                  <h3 className="text-xl font-bold">{q}</h3>
                  <p className="max-w-[65ch] font-medium text-muted-foreground">
                    {a}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="bg-foreground text-background">
          <div className="mx-auto max-w-7xl px-5 py-20 text-center">
            <h2 className="mx-auto mb-6 max-w-[18ch] text-4xl font-extrabold tracking-tight md:text-6xl">
              Your customers are already talking. Start listening.
            </h2>
            <Button
              asChild
              size="lg"
              variant="accent"
              className="h-auto max-w-full whitespace-normal border-background py-3"
            >
              <Link href={cta.href}>{cta.label}</Link>
            </Button>
          </div>
        </section>
      </main>

      <footer className="border-t-2 border-foreground">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-5 py-8 text-sm font-semibold">
          <span className="flex items-center gap-2">
            <PulseLogo className="size-5" />© 2026 Pulse
          </span>
          <nav aria-label="Footer" className="flex flex-wrap gap-x-6 gap-y-2">
            <Link href="/restaurants" className="hover:underline">
              For restaurants
            </Link>
            <Link href="/compare/google-reviews" className="hover:underline">
              Pulse vs Google reviews
            </Link>
            <Link href="/about" className="hover:underline">
              About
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
            <a href="mailto:support@pulseapp.click" className="hover:underline">
              support@pulseapp.click
            </a>
          </nav>
        </div>
      </footer>
    </div>
  )
}
