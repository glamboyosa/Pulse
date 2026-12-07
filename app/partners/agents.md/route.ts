import { env } from '@/env'
import { partnerAgentsMarkdown } from '@/lib/partner-agents'

export const GET = () =>
  new Response(
    partnerAgentsMarkdown(env.SERVER_URL ?? 'https://www.pulseapp.click'),
    {
      headers: { 'content-type': 'text/markdown; charset=utf-8' },
    },
  )
