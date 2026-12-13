import { notFound } from 'next/navigation'
import { inSandbox } from '@/db/partner-context'
import { findSample } from '@/server/playground'
import { SampleForm } from './sample-form'

export const metadata = {
  title: 'Sample feedback',
  robots: { index: false },
  referrer: 'no-referrer' as const,
}
export default async function SamplePage({
  params,
  searchParams,
}: {
  params: Promise<{ code: string }>
  searchParams: Promise<{ spot?: string }>
}) {
  const { code } = await params
  const { spot } = await searchParams
  if (spot !== undefined && typeof spot !== 'string') notFound()
  const found = await inSandbox(() => findSample(code, spot ?? null))
  if (!found)
    return (
      <main className="p-8 text-center">
        This test link has expired. Create a new one in the playground.
      </main>
    )
  return (
    <main className="mx-auto max-w-lg space-y-6 px-5 py-16">
      <p className="font-mono uppercase">Pulse / Test mode</p>
      <h1 className="text-4xl font-black wrap-anywhere">
        {found.account.businessName}
      </h1>
      <p className="text-xl font-bold wrap-anywhere">{found.spot?.name}</p>
      <SampleForm />
    </main>
  )
}
