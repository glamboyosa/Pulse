'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useState } from 'react'

const TABS = [
  { href: '/dashboard', label: 'Feedback' },
  { href: '/dashboard/insights', label: 'Insights' },
]

const tabClass = (active: boolean) =>
  `relative rounded-md border-2 border-foreground px-5 py-2 before:absolute before:-inset-0.5 font-bold transition-[transform,box-shadow] duration-150 ${
    active
      ? 'bg-foreground text-background'
      : 'bg-card shadow-brutal-sm hover:-translate-y-0.5 hover:shadow-brutal hover:before:translate-y-0.5'
  }`

/**
 * Feedback and Insights. The tab follows the address, so it switches on click.
 * Pointing at the other tab (hover or focus) prefetches its data as well as
 * its skeleton, so the click usually lands on real content. Only on intent: a
 * full prefetch runs the tab's queries, and most visits never open Insights.
 */
export const DashboardTabs = () => {
  const pathname = usePathname()
  // Which tab to fully prefetch, for the page it was pointed at from, so
  // landing on that tab doesn't prefetch the one just left.
  const [intent, setIntent] = useState<{ from: string; href: string } | null>(
    null,
  )
  const wanted = intent?.from === pathname ? intent.href : null
  return (
    <nav aria-label="Dashboard" className="mt-8 flex gap-3">
      {TABS.map((tab) => {
        const active = pathname === tab.href
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={active ? 'page' : undefined}
            prefetch={wanted === tab.href ? true : null}
            onPointerEnter={() => {
              if (!active) setIntent({ from: pathname, href: tab.href })
            }}
            onFocus={() => {
              if (!active) setIntent({ from: pathname, href: tab.href })
            }}
            className={tabClass(active)}
          >
            {tab.label}
          </Link>
        )
      })}
    </nav>
  )
}
