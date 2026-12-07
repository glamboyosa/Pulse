import type { Badge } from '@/server/branding'
import { PulseLogo } from '@/components/pulse-logo'

const PULSE_URL = 'https://www.pulseapp.click'

/**
 * The footer of a feedback page. Normally "Powered by Pulse"; a partner's
 * deal can add its own label next to it, or replace it with a privacy link.
 */
export function PageBadge({
  badge,
  className,
  logoClassName,
  newTab = false,
  privacy = (label) => (label ? `${label} privacy` : 'Privacy'),
}: {
  badge: Badge
  className: string
  logoClassName: string
  newTab?: boolean
  /** The privacy link's text, in the page's language. */
  privacy?: (label: string | null) => string
}) {
  const linkProps = newTab ? { target: '_blank', rel: 'noreferrer' } : {}
  const poweredBy = (
    <>
      <PulseLogo className={logoClassName} />
      Powered by Pulse
    </>
  )

  if (badge.mode === 'none') {
    return badge.privacyUrl ? (
      <a href={badge.privacyUrl} className={className} {...linkProps}>
        {privacy(badge.label)}
      </a>
    ) : null
  }

  if (badge.mode === 'cobrand' && badge.label) {
    return (
      <p className={className}>
        {badge.url ? (
          <a href={badge.url} {...linkProps}>
            {badge.label}
          </a>
        ) : (
          <span>{badge.label}</span>
        )}
        <span aria-hidden="true">·</span>
        <a
          href={PULSE_URL}
          className="inline-flex items-center gap-2"
          {...linkProps}
        >
          {poweredBy}
        </a>
      </p>
    )
  }

  return (
    <a href={PULSE_URL} className={className} {...linkProps}>
      {poweredBy}
    </a>
  )
}
