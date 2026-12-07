import { redirect } from 'next/navigation'
import Link from 'next/link'

import { getCurrentUser } from '../actions/auth'
import { LoginForm } from '@/components/login-form'
import { PulseLogo } from '@/components/pulse-logo'
import { dashboardReturnPath } from '@/lib/return-path'

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | Array<string> }>
}) {
  const next = dashboardReturnPath((await searchParams).next)
  const user = await getCurrentUser()

  if (user) {
    if (user.uniqueCode) {
      redirect(next)
    } else {
      redirect('/onboarding')
    }
  }

  return (
    <main
      id="main"
      className="min-h-screen flex items-center justify-center bg-secondary p-4"
    >
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <Link href="/" className="inline-flex items-center gap-3 mb-6">
            <PulseLogo className="w-12 h-12 text-primary" />
            <span className="text-3xl font-bold tracking-tight">Pulse</span>
          </Link>
          <h1 className="text-4xl font-black mb-2">Welcome back</h1>
          <p className="text-lg font-semibold">Log in to your account</p>
        </div>
        <LoginForm next={next} />
        <p className="mt-6 text-center font-semibold">
          Offering Pulse on your platform?{' '}
          <Link href="/partner/login" className="underline underline-offset-4">
            Partner sign in
          </Link>
        </p>
      </div>
    </main>
  )
}
