import Link from 'next/link'
import { redirect } from 'next/navigation'

import { getCurrentPartner, partnerLoginAction } from '../../actions/partner'
import { LoginForm } from '@/components/login-form'
import { PulseLogo } from '@/components/pulse-logo'
import { PARTNER_GMAIL, PARTNER_MAILTO } from '@/lib/partner-contact'

export const metadata = {
  title: 'Partner sign in',
  robots: { index: false },
}

export default async function PartnerLoginPage() {
  if (await getCurrentPartner()) redirect('/partner')

  return (
    <main
      id="main"
      className="flex min-h-dvh items-center justify-center bg-secondary p-4"
    >
      <div className="w-full max-w-md">
        <div className="mb-8 text-center">
          <Link
            href="/partners"
            className="mb-6 inline-flex items-center gap-3"
          >
            <PulseLogo className="size-12 text-primary" />
            <span className="text-3xl font-bold tracking-tight">Pulse</span>
          </Link>
          <h1 className="mb-2 text-4xl font-black">Partner sign in</h1>
          <p className="text-lg font-semibold">
            Use your partner contact email.
          </p>
        </div>
        <LoginForm next="/partner" action={partnerLoginAction} />
        <p className="mt-6 text-center font-semibold">
          Not a partner yet?{' '}
          <a href={PARTNER_MAILTO} className="underline underline-offset-4">
            Email us
          </a>{' '}
          (or{' '}
          <a
            href={PARTNER_GMAIL}
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-4"
          >
            write from Gmail
          </a>
          ). We set up new partners within one business day.
        </p>
        <p className="mt-3 text-center font-semibold">
          <Link href="/login" className="underline underline-offset-4">
            Business owner sign in
          </Link>
        </p>
      </div>
    </main>
  )
}
