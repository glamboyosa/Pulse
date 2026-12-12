'use client'

import Link from 'next/link'
import { LogOut, Receipt, Settings, Zap } from 'lucide-react'

import { logoutAction } from '../../app/actions/auth'
import { Button } from '@/components/ui/button'
import { PulseLogo } from '@/components/pulse-logo'
import { Tooltip } from '@/components/ui/tooltip'

interface DashboardHeaderProps {
  user: {
    name: string
    email: string
    businessName: string | null
    pulsesRemaining?: number
    partnerName?: string | null
  }
}

const handleLogout = async () => {
  await logoutAction()
}

export function DashboardHeader({ user }: DashboardHeaderProps) {
  const pulsesRemaining = user.pulsesRemaining || 0
  const isLowPulse = pulsesRemaining <= 3

  return (
    <header className="border-b-2 border-foreground bg-background">
      <div className="mx-auto max-w-7xl px-4 py-4">
        <div className="flex items-center justify-between">
          <Link href="/" className="flex items-center gap-3">
            <PulseLogo className="size-8" />
            <span className="font-display text-2xl font-extrabold tracking-tight max-[359px]:sr-only">
              Pulse
            </span>
          </Link>
          <div className="flex items-center gap-2 sm:gap-4">
            {!user.partnerName && (
              <Tooltip content="Buy more pulses">
                <Button
                  asChild
                  variant="outline"
                  className="font-bold border-2 border-foreground shadow-brutal-sm bg-accent hover:bg-accent/80"
                >
                  <Link href="/buy-pulses">
                    <Zap className="w-4 h-4 mr-2" fill="currentColor" />
                    <span className="hidden sm:inline">
                      {isLowPulse
                        ? `Buy More (${pulsesRemaining} left)`
                        : `${pulsesRemaining} Pulses`}
                    </span>
                    <span className="sm:hidden">
                      {isLowPulse ? 'Buy' : pulsesRemaining}
                      <span className="sr-only">
                        {isLowPulse
                          ? ` more (${pulsesRemaining} left)`
                          : ' pulses'}
                      </span>
                    </span>
                  </Link>
                </Button>
              </Tooltip>
            )}
            <div className="hidden md:block text-right">
              <p className="font-bold">{user.name}</p>
              <p className="text-sm font-medium text-muted-foreground">
                {user.email}
              </p>
            </div>
            <Tooltip content="Billing">
              <Link
                href="/dashboard/billing"
                aria-label="Billing"
                className="inline-flex size-10 items-center justify-center border-2 border-foreground shadow-brutal-sm bg-background"
              >
                <Receipt className="size-4" />
              </Link>
            </Tooltip>
            <Tooltip content="Feedback page settings">
              <Link
                href="/settings"
                aria-label="Feedback page settings"
                className="inline-flex size-10 items-center justify-center border-2 border-foreground shadow-brutal-sm bg-background"
              >
                <Settings className="size-4" />
              </Link>
            </Tooltip>
            {/* Only where the word is hidden. */}
            <Tooltip content="Log out" className="sm:hidden">
              <Button
                variant="outline"
                onClick={handleLogout}
                className="font-bold border-2 border-foreground shadow-brutal-sm bg-transparent"
              >
                <LogOut className="w-4 h-4 sm:mr-2" />
                <span className="sr-only sm:not-sr-only">Logout</span>
              </Button>
            </Tooltip>
          </div>
        </div>
      </div>
    </header>
  )
}
