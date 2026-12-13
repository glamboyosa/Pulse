import { pageMetadata } from '../../layout'
import { PartnerPlayground } from '@/components/partner-playground'

const title = 'Partner API playground'
const description =
  'Try the Pulse Partner API in your browser: create a location and table link, scan the QR or send a sample, and inspect the webhook. No signup, no downloads.'

export const metadata = pageMetadata({
  title,
  description,
  path: '/partners/playground',
})

export default function PartnersPlaygroundPage() {
  return <PartnerPlayground />
}
