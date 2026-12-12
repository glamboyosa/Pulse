import { isCronRequest } from '@/server/cron-auth'
import { recoverFeedback } from '@/server/feedback-submission'

export const maxDuration = 300

export const GET = async (request: Request) => {
  if (!isCronRequest(request)) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const result = await recoverFeedback()
  return Response.json(result, { status: result.errors ? 500 : 200 })
}
