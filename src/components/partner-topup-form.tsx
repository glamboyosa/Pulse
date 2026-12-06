'use client'

import { useActionState, useState } from 'react'
import { Zap } from 'lucide-react'

import { buyPartnerPulsesAction } from '../../app/actions/partner'
import {
  PARTNER_PULSE_PRICE_CENTS,
  PARTNER_TOPUPS,
  formatUsd,
} from '@/lib/pricing'

/** One button per top-up size; each starts a checkout for that many pulses. */
export function PartnerTopupForm() {
  const [state, action, isPending] = useActionState(
    buyPartnerPulsesAction,
    undefined,
  )
  const [chosen, setChosen] = useState<number | null>(null)

  return (
    <form action={action} className="space-y-3">
      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        {PARTNER_TOPUPS.map((pulses) => (
          <button
            key={pulses}
            type="submit"
            name="pulses"
            value={pulses}
            disabled={isPending}
            onClick={() => setChosen(pulses)}
            className="group relative flex flex-col items-start gap-1 rounded-md border-2 border-foreground bg-card p-3 text-left shadow-brutal-sm transition-[transform,box-shadow,background-color] duration-150 ease-out before:absolute before:-inset-0.5 hover:-translate-y-0.5 hover:bg-accent hover:shadow-brutal hover:before:translate-y-0.5 active:translate-x-[3px] active:translate-y-[3px] active:shadow-none disabled:pointer-events-none disabled:opacity-60 sm:p-4"
          >
            <span className="font-display text-2xl font-extrabold tabular-nums sm:text-3xl">
              {pulses.toLocaleString('en-US')}
              <span className="sr-only"> pulses,</span>
            </span>
            <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground group-hover:text-foreground">
              {isPending && chosen === pulses
                ? 'Opening…'
                : formatUsd(pulses * PARTNER_PULSE_PRICE_CENTS)}
            </span>
          </button>
        ))}
      </div>
      <p className="flex items-start gap-1.5 text-sm font-semibold text-muted-foreground">
        <Zap
          className="mt-[3px] size-3.5 shrink-0"
          fill="currentColor"
          aria-hidden="true"
        />
        {formatUsd(PARTNER_PULSE_PRICE_CENTS)} a pulse, paid by card at a secure
        checkout.
      </p>
      {state?.error && (
        <p
          role="alert"
          className="rounded-md border-2 border-destructive bg-destructive/10 p-3 text-sm font-bold"
        >
          {state.error}
        </p>
      )}
    </form>
  )
}
