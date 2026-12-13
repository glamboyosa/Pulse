import { redirect } from 'next/navigation'
import Link from 'next/link'
import { getCurrentPartner } from '../../actions/partner'
import { PartnerPlayground } from '@/components/partner-playground'
import { rotateTestKey } from '@/server/playground'
import { TestKeys } from './test-keys'

const issue = async (reset: boolean) => {
  'use server'
  const partner = await getCurrentPartner()
  if (!partner) redirect('/partner/login')
  return rotateTestKey(partner.id, reset === true)
}
export default async function PartnerTest() {
  if (!(await getCurrentPartner())) redirect('/partner/login')
  return (
    <div className="mx-auto max-w-6xl px-4 py-6">
      <nav className="mb-6 flex justify-between font-bold">
        <Link href="/partner">← Live dashboard</Link>
        <Link href="/docs/partners#sandbox">API docs</Link>
      </nav>
      <TestKeys issue={issue} />
      <PartnerPlayground authenticated />
    </div>
  )
}
