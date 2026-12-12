import { headers } from 'next/headers'
import { notFound } from 'next/navigation'

import { AppCloseButton } from '@/components/app-close-button'
import { FeedbackForm } from '@/components/feedback-form'
import { PageBadge } from '@/components/page-badge'
import { ReportHeight } from '@/components/report-height'
import { RECORDER_COPY, recorderLanguage } from '@/lib/recorder-copy'
import { brandingFor } from '@/server/branding'
import { widgetByKey } from '@/server/widget'

export const metadata = { title: 'Feedback', robots: { index: false } }

/** The website widget's panel, shown in an iframe on the owner's own site. */
export default async function EmbedPage({
  params,
  searchParams,
}: {
  params: Promise<{ key: string }>
  searchParams: Promise<{
    heading?: string | Array<string>
    lang?: string | Array<string>
    theme?: string | Array<string>
  }>
}) {
  const { key } = await params
  // The site may set its own panel title in the snippet (data-heading), or
  // the app in its component. Only there: as a shared link, a made-up title
  // on the owner's branded page could be used for phishing. A browser can't
  // add the app's header to a link.
  const { heading, lang, theme } = await searchParams
  // Both follow the host page; the widget script reads them from it.
  const language = recorderLanguage(lang)
  const dark = theme === 'dark'
  const requestHeaders = await headers()
  const framed = requestHeaders.get('sec-fetch-dest') === 'iframe'
  const inApp = requestHeaders.get('x-pulse-app') === '1'
  const customHeading =
    (framed || inApp) && typeof heading === 'string'
      ? heading.trim().slice(0, 120)
      : ''
  const widget = await widgetByKey(key)
  const branding = widget?.code ? await brandingFor(widget.code) : null
  if (!widget?.code || !branding) notFound()

  return (
    <main
      id="main"
      lang={language}
      className={`relative min-h-dvh bg-secondary p-4 text-foreground ${dark ? 'dark' : ''}`}
    >
      {inApp && <AppCloseButton />}
      <ReportHeight>
        {/* Right padding clears the close button. */}
        <h1 className="mb-4 pr-12 text-2xl font-black text-balance">
          {customHeading ||
            branding.question ||
            RECORDER_COPY[language].defaultHeading}
        </h1>
        <FeedbackForm
          key={widget.code}
          accepting={branding.accepting}
          businessId={widget.code}
          spot={null}
          accent={branding.accent}
          thankYouMessage={branding.thankYouMessage}
          googleReviewUrl={null}
          widget={{ key }}
          language={language}
        />
        <PageBadge
          badge={branding.badge}
          className="mt-4 flex items-center justify-center gap-2 text-xs font-bold text-muted-foreground"
          logoClassName="size-4"
          newTab
          privacy={RECORDER_COPY[language].privacyOf}
        />
      </ReportHeight>
    </main>
  )
}
