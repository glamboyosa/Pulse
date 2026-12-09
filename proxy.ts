import { NextResponse } from 'next/server'
import type { NextFetchEvent, NextRequest } from 'next/server'

import {
  SIGNUP_SOURCE_COOKIE,
  SIGNUP_SOURCE_MAX_AGE,
  signupSourceFrom,
} from '@/lib/signup-source'
import { env } from '@/env'
import { sendLandingAlert } from '@/lib/email/source-alerts'
import { RateLimitError, clientIp, enforceRateLimit } from '@/server/rate-limit'
import { embedHeaders, widgetByKey } from '@/server/widget'

const HOUR_MS = 60 * 60 * 1000

// Link previews (X, WhatsApp, Slack…) fetch tagged links too, without cookies,
// so each would look like a new visitor.
const NOT_A_PERSON =
  /bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|telegram|embedly|headless|curl|wget|python|node-fetch|axios|go-http/i

export async function proxy(request: NextRequest, event: NextFetchEvent) {
  const { pathname } = request.nextUrl

  // The website widget's page: only the owner's listed sites may frame it.
  // Any other path under /embed/ (a 404) may be framed by nobody.
  if (pathname.startsWith('/embed/')) {
    const key = pathname.slice('/embed/'.length)
    const widget = /^[\w-]+$/.test(key) ? await widgetByKey(key) : null
    const response = NextResponse.next()
    for (const [name, value] of Object.entries(
      embedHeaders(widget?.origins ?? []),
    )) {
      response.headers.set(name, value)
    }
    return response
  }

  const isAuthRoute =
    pathname.startsWith('/dashboard') || pathname.startsWith('/onboarding')

  if (isAuthRoute) {
    const session = request.cookies.get('session')

    if (!session) {
      const login = new URL('/login', request.url)
      login.searchParams.set('next', `${pathname}${request.nextUrl.search}`)
      return NextResponse.redirect(login)
    }
  }

  const response = NextResponse.next()
  // Remember the first tagged link someone arrived from, for their signup.
  const source = signupSourceFrom(request.nextUrl.searchParams)
  if (source && !request.cookies.has(SIGNUP_SOURCE_COOKIE)) {
    response.cookies.set(SIGNUP_SOURCE_COOKIE, source, {
      maxAge: SIGNUP_SOURCE_MAX_AGE,
      httpOnly: true,
      sameSite: 'lax',
      secure: request.nextUrl.protocol === 'https:',
      path: '/',
    })
    const alertTo = env.SIGNUP_ALERT_EMAIL
    const userAgent = request.headers.get('user-agent') ?? ''
    if (alertTo && userAgent && !NOT_A_PERSON.test(userAgent)) {
      const referrer = request.headers.get('referer')
      // Capped so a script, or a link scanner posing as a browser, can't flood
      // the inbox or use up the email quota that login codes need.
      const alertOnce = async () => {
        await enforceRateLimit(
          `visit-alert:ip:${clientIp(request)}`,
          5,
          HOUR_MS,
        )
        await enforceRateLimit('visit-alert:all', 50, HOUR_MS)
        await sendLandingAlert({
          to: alertTo,
          source,
          path: pathname,
          referrer:
            referrer && URL.canParse(referrer) ? new URL(referrer).host : null,
          country: request.headers.get('x-vercel-ip-country'),
        })
      }
      event.waitUntil(
        alertOnce().catch((error: unknown) => {
          if (error instanceof RateLimitError) return
          console.error('[landing alert]', error)
        }),
      )
    }
  }
  return response
}

export const config = {
  // Every page, so a tagged link to any of them is remembered. Not the API,
  // Next's own files or static assets; Markdown docs are pages here.
  matcher: [
    '/((?!api/|_next/|.*\\.(?:ico|png|jpe?g|gif|svg|webp|avif|woff2?|txt|xml|webmanifest|js|css|map|mp3|mp4|webm)$).*)',
  ],
}
