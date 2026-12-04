import { env } from '@/env'
import { partnerApiMarkdown } from '@/lib/partner-docs'

export const GET = () =>
  new Response(
    partnerApiMarkdown(env.SERVER_URL ?? 'https://www.pulseapp.click'),
    {
      headers: { 'content-type': 'text/markdown; charset=utf-8' },
    },
  )
