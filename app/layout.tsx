import { Bricolage_Grotesque, Inter } from 'next/font/google'
import type { Metadata } from 'next'
import './globals.css'
import { Providers } from '@/components/providers'

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
  display: 'swap',
})

// One display face for headings, Inter for everything else.
const bricolage = Bricolage_Grotesque({
  subsets: ['latin'],
  variable: '--font-bricolage',
  display: 'swap',
})

export const appUrl =
  process.env.NEXT_PUBLIC_APP_URL || 'https://www.pulseapp.click'
export const title = 'Pulse: hear what your customers really think'
export const description =
  'Customers scan a QR code and leave a voice note in their own language. You get the transcript, a translation into your language, alerts when someone is unhappy and a weekly list of what to fix. 5 free pulses to start, no credit card.'

// Link previews: a 1200x630 image of the landing hero, in /public. The home
// page adds a short video of it (see app/page.tsx).
export const preview = {
  url: '/og-preview.jpg',
  width: 1200,
  height: 630,
  alt: 'Pulse: a voice note in Nigerian Pidgin, translated and summarised, with an unhappy-customer alert',
}

/**
 * Metadata for a public page: its own canonical URL and link-preview text.
 * The root openGraph and twitter below describe the homepage, so a page that
 * sets none of its own would be shared with the homepage's title.
 */
export const pageMetadata = ({
  title: pageTitle,
  description: pageDescription,
  path,
}: {
  title: string
  description: string
  path: string
}): Metadata => ({
  title: pageTitle,
  description: pageDescription,
  alternates: { canonical: path },
  openGraph: {
    title: `${pageTitle} | Pulse`,
    description: pageDescription,
    url: path,
    siteName: 'Pulse',
    type: 'website',
    images: [{ ...preview, type: 'image/jpeg' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: `${pageTitle} | Pulse`,
    description: pageDescription,
    images: [preview],
  },
})

export const metadata: Metadata = {
  metadataBase: new URL(appUrl),
  title: {
    default: title,
    template: '%s | Pulse',
  },
  description,
  openGraph: {
    title,
    description,
    url: '/',
    siteName: 'Pulse',
    type: 'website',
    images: [{ ...preview, type: 'image/jpeg' }],
  },
  twitter: {
    card: 'summary_large_image',
    title,
    description,
    images: [preview],
  },
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html
      lang="en"
      data-scroll-behavior="smooth"
      className="has-[[data-sticky-header]]:scroll-pt-20 motion-safe:has-[[data-sticky-header]]:scroll-smooth"
    >
      <head>
        <link rel="icon" href="/favicon.svg" />
      </head>
      <body className={`${inter.variable} ${bricolage.variable} font-sans`}>
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:border-2 focus:border-foreground focus:bg-accent focus:px-4 focus:py-2 focus:font-bold focus:shadow-brutal"
        >
          Skip to content
        </a>
        <Providers>{children}</Providers>
      </body>
    </html>
  )
}
