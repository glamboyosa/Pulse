import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ArrowLeft, Zap } from 'lucide-react'

import { getCurrentUser } from '../../actions/auth'
import { openCustomerPortalAction } from '../../actions/billing'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { billingHistory } from '@/server/billing'
import { formatUsd } from '@/lib/pricing'

const formatDate = (date: Date) =>
  new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date)

const label = 'text-xs font-bold uppercase tracking-wider text-muted-foreground'
const figure = 'font-display text-3xl font-extrabold tabular-nums md:text-4xl'

export default async function BillingPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login?next=/dashboard/billing')

  const { purchases, usedThisMonth, usedAllTime } = await billingHistory(
    user.id,
  )

  return (
    <main id="main" className="min-h-dvh bg-secondary p-4 md:p-8">
      <div className="mx-auto max-w-3xl">
        <Link
          href="/dashboard"
          className="mb-8 inline-flex items-center gap-2 border-2 border-transparent px-3 py-2 font-bold hover:border-foreground"
        >
          <ArrowLeft className="size-4" />
          Back to Dashboard
        </Link>
        <h1 className="mb-8 text-4xl font-black md:text-5xl">Billing</h1>

        <Card className="gap-5 border-2 border-foreground bg-card p-6 shadow-brutal">
          <dl
            className={`grid gap-4 ${user.partnerName ? 'grid-cols-2' : 'grid-cols-3'}`}
          >
            {!user.partnerName && (
              <div className="flex flex-col justify-between gap-1">
                <dt className={label}>Pulses left</dt>
                <dd className={figure}>{user.pulsesRemaining}</dd>
              </div>
            )}
            <div className="flex flex-col justify-between gap-1">
              <dt className={label}>Used this month</dt>
              <dd className={figure}>{usedThisMonth}</dd>
            </div>
            <div className="flex flex-col justify-between gap-1">
              <dt className={label}>Used all time</dt>
              <dd className={figure}>{usedAllTime}</dd>
            </div>
          </dl>
          {user.freePulsesWithheld && (
            <p className="font-semibold">
              {user.freePulsesWithheld === 'inbox'
                ? 'This account started without free pulses because this email already had them on another Pulse account.'
                : 'This account started without free pulses because several new accounts were set up from this connection recently.'}{' '}
              If that&apos;s not right, email{' '}
              <a
                href="mailto:support@pulseapp.click?subject=Free%20pulses"
                className="underline underline-offset-4"
              >
                support@pulseapp.click
              </a>
              .
            </p>
          )}
          {user.partnerName ? (
            <p className="font-semibold">
              Your pulses come with {user.partnerName}.
            </p>
          ) : (
            <Button
              asChild
              variant="accent"
              size="lg"
              className="w-full sm:w-auto sm:self-start"
            >
              <Link href="/buy-pulses">
                <Zap className="size-4" fill="currentColor" />
                Buy more pulses
              </Link>
            </Button>
          )}
        </Card>

        {!(user.partnerName && purchases.length === 0) && (
          <>
            <section aria-labelledby="purchases" className="mt-10">
              <h2 id="purchases" className="mb-4 text-xl font-black uppercase">
                Purchases
              </h2>
              {purchases.length === 0 ? (
                <p className="rounded-lg border-2 border-foreground bg-card p-4 font-semibold">
                  No purchases yet.
                </p>
              ) : (
                <div className="overflow-hidden rounded-lg border-2 border-foreground bg-card shadow-brutal">
                  <table className="w-full text-left text-sm md:text-base">
                    <thead className="border-b-2 border-foreground">
                      <tr>
                        <th scope="col" className={`p-3 md:px-4 ${label}`}>
                          Date
                        </th>
                        <th scope="col" className={`p-3 md:px-4 ${label}`}>
                          Pulses
                        </th>
                        <th scope="col" className={`p-3 md:px-4 ${label}`}>
                          Price
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y-2 divide-foreground/15 font-semibold tabular-nums">
                      {purchases.map((purchase) => (
                        <tr key={purchase.id}>
                          <td className="p-3 md:px-4">
                            {formatDate(purchase.createdAt)}
                          </td>
                          <td className="p-3 md:px-4">{purchase.pulses}</td>
                          <td className="p-3 md:px-4">
                            {formatUsd(purchase.priceCents)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section aria-labelledby="payment" className="mt-10">
              <h2 id="payment" className="mb-4 text-xl font-black uppercase">
                Payment
              </h2>
              <div className="space-y-4 rounded-lg border-2 border-foreground bg-card p-4 md:p-6">
                <p className="font-semibold">
                  Payment goes through a secure checkout, so we never see or
                  store your card details.
                </p>
                {purchases.length > 0 && (
                  <form action={openCustomerPortalAction}>
                    <Button type="submit" variant="outline">
                      Receipts and invoices
                    </Button>
                  </form>
                )}
              </div>
            </section>
          </>
        )}
      </div>
    </main>
  )
}
