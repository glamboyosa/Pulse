import { NextFetchEvent, NextRequest } from 'next/server'
import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { config, proxy } from '../proxy'
import { createBusiness, resetDatabase } from './support/db'
import { db } from '@/db/index'
import { users } from '@/db/schema'

const sendLandingAlert = await vi.hoisted(async () => {
  // Next's matcher helper expects the edge runtime's global.
  const { AsyncLocalStorage } = await import('node:async_hooks')
  Object.assign(globalThis, { AsyncLocalStorage })
  process.env.SIGNUP_ALERT_EMAIL = 'founder@example.test'
  return vi.fn().mockResolvedValue(undefined)
})
vi.mock('@/lib/email/source-alerts', () => ({ sendLandingAlert }))

// For requests whose alerts these tests don't inspect.
const ignored = { waitUntil: () => {} } as unknown as NextFetchEvent

beforeEach(async () => {
  await resetDatabase()
  sendLandingAlert.mockClear()
})

const embed = async (path: string) =>
  proxy(new NextRequest(`https://pulse.test${path}`), ignored)

describe('the embed page headers', () => {
  it("let only the account's listed sites frame its widget", async () => {
    await createBusiness()
    await db.update(users).set({
      widgetKey: 'pk_test_proxy_key',
      widgetOrigins: ['https://conclave.click', 'http://localhost:4500'],
    })
    const response = await embed('/embed/pk_test_proxy_key')
    expect(response.headers.get('content-security-policy')).toBe(
      'frame-ancestors https://conclave.click http://localhost:4500',
    )
    expect(response.headers.get('permissions-policy')).toContain(
      'microphone=(self)',
    )
  })

  it.each([
    '/embed/pk_unknown',
    '/embed/pk_test_proxy_key/extra',
    '/embed/%E0%A4%A',
  ])('let nobody frame %s', async (path) => {
    await createBusiness()
    await db.update(users).set({
      widgetKey: 'pk_test_proxy_key',
      widgetOrigins: ['https://conclave.click'],
    })
    const response = await embed(path)
    expect(response.headers.get('content-security-policy')).toBe(
      "frame-ancestors 'none'",
    )
  })
})

describe('the signup source cookie', () => {
  const visit = (path: string, cookie?: string) =>
    proxy(
      new NextRequest(`https://pulse.test${path}`, {
        headers: cookie ? { cookie } : {},
      }),
      ignored,
    )

  it('remembers the first tagged link someone arrives from', async () => {
    const response = await visit(
      '/software?utm_source=Meta&utm_campaign=NG-Founders',
    )
    const cookie = response.cookies.get('pulse_ref')
    expect(cookie?.value).toBe('meta/ng-founders')
    expect(cookie?.httpOnly).toBe(true)
  })

  it('keeps the first source when a later link is tagged too', async () => {
    const response = await visit(
      '/?utm_source=x&utm_campaign=later',
      'pulse_ref=meta/us-founders',
    )
    expect(response.cookies.get('pulse_ref')).toBeUndefined()
  })

  it.each(['/', '/?utm_source=a%20b', '/?utm_campaign=only'])(
    'sets nothing for %s',
    async (path) => {
      expect((await visit(path)).cookies.get('pulse_ref')).toBeUndefined()
    },
  )
})

describe('which paths remember a tagged link', () => {
  it.each([
    '/',
    '/partners',
    '/partner/login',
    '/buy-pulses',
    '/docs/partners.md',
    '/f/test-cafe',
    '/compare/tally',
    '/dashboard',
    '/onboarding/logo',
    '/embed/pk_test_proxy_key',
  ])('runs on %s', (path) => {
    expect(
      unstable_doesMiddlewareMatch({ config, url: `${path}?utm_source=remi` }),
    ).toBe(true)
  })

  it.each([
    '/api/auth/send-otp',
    '/_next/static/chunks/app.js',
    '/_next/image',
    '/logo.png',
    '/favicon.ico',
  ])('skips %s', (path) => {
    expect(unstable_doesMiddlewareMatch({ config, url: path })).toBe(false)
  })
})

describe('the landing alert', () => {
  const BROWSER =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'

  const land = async (
    path: string,
    headers: Record<string, string> = { 'user-agent': BROWSER },
  ) => {
    const pending: Promise<unknown>[] = []
    const event = {
      waitUntil: (promise: Promise<unknown>) => pending.push(promise),
    } as unknown as NextFetchEvent
    const response = await proxy(
      new NextRequest(`https://pulse.test${path}`, { headers }),
      event,
    )
    await Promise.all(pending)
    return response
  }

  it('emails the founder where a tagged visitor first landed', async () => {
    await land('/partners?utm_source=remi', {
      'user-agent': BROWSER,
      referer: 'https://t.co/abc123',
      'x-vercel-ip-country': 'NG',
    })
    expect(sendLandingAlert).toHaveBeenCalledWith({
      to: 'founder@example.test',
      source: 'remi',
      path: '/partners',
      referrer: 't.co',
      country: 'NG',
    })
  })

  it('stays quiet when the visitor already has a source', async () => {
    await land('/?utm_source=remi', {
      'user-agent': BROWSER,
      cookie: 'pulse_ref=fromage',
    })
    expect(sendLandingAlert).not.toHaveBeenCalled()
  })

  it.each([
    'Twitterbot/1.0',
    'WhatsApp/2.23.20.0',
    'facebookexternalhit/1.1',
    'Slackbot-LinkExpanding 1.0',
  ])('ignores the %s link preview but still sets the cookie', async (agent) => {
    const response = await land('/?utm_source=remi', { 'user-agent': agent })
    expect(sendLandingAlert).not.toHaveBeenCalled()
    expect(response.cookies.get('pulse_ref')?.value).toBe('remi')
  })

  it('ignores a request with no user agent', async () => {
    await land('/?utm_source=remi', {})
    expect(sendLandingAlert).not.toHaveBeenCalled()
  })

  it('emails at most five visits an hour from one address', async () => {
    for (let visit = 0; visit < 7; visit++) {
      await land('/?utm_source=remi', {
        'user-agent': BROWSER,
        'x-forwarded-for': '203.0.113.7',
      })
    }
    expect(sendLandingAlert).toHaveBeenCalledTimes(5)
  })

  it('emails at most fifty visits an hour in all', async () => {
    for (let visit = 0; visit < 52; visit++) {
      await land('/?utm_source=remi', {
        'user-agent': BROWSER,
        'x-forwarded-for': `198.51.100.${visit}`,
      })
    }
    expect(sendLandingAlert).toHaveBeenCalledTimes(50)
  })

  it('still loads the page when the referrer is malformed', async () => {
    const response = await land('/?utm_source=remi', {
      'user-agent': BROWSER,
      referer: 'not a url',
    })
    expect(response.cookies.get('pulse_ref')?.value).toBe('remi')
    expect(sendLandingAlert).toHaveBeenCalledWith(
      expect.objectContaining({ referrer: null }),
    )
  })
})
