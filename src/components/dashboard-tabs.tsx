'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'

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

/** Feedback and Insights. The tab follows the address, so it switches on click. */
export const DashboardTabs = () => {
  const pathname = usePathname()
  return (
    <nav aria-label="Dashboard" className="mt-8 flex gap-3">
      {TABS.map((tab) => {
        const active = pathname === tab.href
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={active ? 'page' : undefined}
            className={tabClass(active)}
          >
            {tab.label}
          </Link>
        )
      })}
    </nav>
  )
}
