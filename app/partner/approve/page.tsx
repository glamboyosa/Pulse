import Link from 'next/link'

import { approvePartnerAction } from '../../actions/partner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { PulseLogo } from '@/components/pulse-logo'
import { PILOT_PULSES } from '@/server/partners'

export const metadata = {
  title: 'Approve partner',
  robots: { index: false },
}

const one = (value: string | Array<string> | undefined) =>
  typeof value === 'string' ? value : ''

export default async function ApprovePartnerPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | Array<string> | undefined>>
}) {
  const params = await searchParams
  const email = one(params.email)
  const name = one(params.name)
  const token = one(params.token)
  const outcome = one(params.outcome)
  const error = one(params.error)

  const message =
    outcome === 'approved'
      ? `${email} is a partner now. The welcome email with their sign-in link and API key is on its way.`
      : outcome === 'exists'
        ? `${email} was already a partner. Nothing changed and no email went out.`
        : null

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
          <h1 className="text-4xl font-black text-balance">Approve partner</h1>
        </div>

        {message ? (
          <p className="rounded-lg border-2 border-foreground bg-background p-5 font-semibold">
            {message}
          </p>
        ) : email && token ? (
          <form
            action={approvePartnerAction}
            className="flex flex-col gap-5 rounded-lg border-2 border-foreground bg-background p-6"
          >
            <input type="hidden" name="email" value={email} />
            <input type="hidden" name="token" value={token} />
            <p className="font-semibold">
              Contact: <span className="break-all">{email}</span>
            </p>
            <div className="flex flex-col gap-2">
              <Label htmlFor="name">Partner name</Label>
              <Input
                id="name"
                name="name"
                defaultValue={name}
                required
                maxLength={100}
              />
            </div>
            {error && (
              <p role="alert" className="font-semibold text-destructive">
                {error}
              </p>
            )}
            <Button type="submit" size="lg">
              Approve and send welcome email
            </Button>
            <p className="text-sm font-semibold text-muted-foreground">
              They get {PILOT_PULSES} pilot pulses, an API key and a link to
              sign in.
            </p>
          </form>
        ) : (
          <p className="rounded-lg border-2 border-foreground bg-background p-5 font-semibold">
            This approval link is incomplete. Open it again from the forwarded
            email.
          </p>
        )}
      </div>
    </main>
  )
}
