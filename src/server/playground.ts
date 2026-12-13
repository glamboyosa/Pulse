import { randomUUID } from 'node:crypto'
import { and, eq, isNull, sql } from 'drizzle-orm'
import { db, inSandbox } from '@/db/partner-context'
import { feedback, partners, spots, users, partnerApiKeys } from '@/db/schema'
import {
  accountView,
  feedbackForEvent,
  issueApiKey,
  partnerBySlug,
  putAccount,
  putSpot,
  spotView,
} from '@/server/partners'
import { enqueueEvent } from '@/server/webhooks'

const day = 86400000
const expiry = (partner: typeof partners.$inferSelect) =>
  new Date(
    partner.createdAt.getTime() +
      (partner.slug.startsWith('guest-') ? day / 48 : 30 * day),
  )

// Use a fresh identity on reset so outstanding test credentials stop working.
const workspace = async (owner: string | null, reset = false) => {
  const slug = owner ?? 'guest-' + randomUUID()
  await db.execute(sql`select pg_advisory_xact_lock(hashtext(${slug}))`)
  const current = await partnerBySlug(slug)
  if (current) {
    if (!reset && expiry(current).getTime() > Date.now()) return current
    await db.delete(partners).where(eq(partners.id, current.id))
  }
  const [created] = await db
    .insert(partners)
    .values({
      slug,
      name: 'Test workspace',
      contactEmail: slug + '@example.test',
      pulsesRemaining: owner ? 100 : 5,
    })
    .returning()
  return created
}

export const rotateTestKey = (owner: string, reset: boolean) =>
  inSandbox(async () => {
    const partner = await workspace(owner, reset)
    await db
      .delete(partnerApiKeys)
      .where(eq(partnerApiKeys.partnerId, partner.id))
    return issueApiKey(partner.id, 'Sandbox')
  })

export const createPreview = (
  owner: string | null,
  name: string,
  table: string,
) =>
  inSandbox(async () => {
    const partner = await workspace(owner)
    const id = randomUUID()
    const { account } = await putAccount(partner, id, {
      name,
      email: id + '@example.test',
      email_alerts: false,
    })
    const { spot } = await putSpot(account.id, 'table-1', table)
    const result = await db.execute<{ token: string }>(
      sql`insert into previews(spot_id) values (${spot.id}) returning token`,
    )
    return {
      token: result.rows[0].token,
      account: accountView(account),
      spot: spotView(account, spot),
      expiresAt: expiry(partner).toISOString(),
    }
  })

export const readPreview = (token: string) =>
  inSandbox(async () => {
    const result = await db.execute<{
      id: string | null
      payload: unknown
    }>(sql`
 select f.id,(select payload from webhook_deliveries where feedback_id=f.id and event_type='feedback.created' limit 1) as payload from previews v join spots s on s.id=v.spot_id
 join users u on u.id=s.user_id join partners p on p.id=u.partner_id
 left join feedback f on f.spot_id=s.id
 where v.token=${token} and p.created_at > now() - case when p.slug like 'guest-%' then interval '30 minutes' else interval '30 days' end
 order by f.created_at desc limit 1`)
    const row = result.rows[0]
    if (!row) return null
    if (row.payload) return { event: row.payload }
    const note = row.id ? await feedbackForEvent(row.id) : null
    return {
      event: note
        ? {
            id: 'evt_' + row.id?.replaceAll('-', ''),
            type: 'feedback.created',
            created_at: note.feedback.created_at,
            data: { feedback: note.feedback },
          }
        : null,
    }
  })

export const findSample = async (code: string, slug: string | null) => {
  const [row] = await db
    .select({ account: users, partner: partners })
    .from(users)
    .innerJoin(partners, eq(users.partnerId, partners.id))
    .where(eq(users.uniqueCode, code))
  if (!row || expiry(row.partner).getTime() <= Date.now()) return null
  const [spot] =
    slug === null
      ? []
      : await db
          .select()
          .from(spots)
          .where(
            and(
              eq(spots.userId, row.account.id),
              eq(spots.slug, slug),
              isNull(spots.archivedAt),
            ),
          )
  if (slug !== null && !spot) return null
  return { ...row, spot }
}

export const submitSample = (
  code: string,
  slug: string | null,
  text: string | null,
) =>
  inSandbox(async () => {
    const sample = await findSample(code, slug)
    if (!sample) return null
    const { account, partner, spot } = sample
    const debit = await db.execute(
      sql`update partners set pulses_remaining=pulses_remaining-1 where id=${partner.id} and pulses_remaining>0 returning id`,
    )
    if (!debit.rows.length) return null
    const [saved] = await db
      .insert(feedback)
      .values({
        userId: account.id,
        partnerId: partner.id,
        spotId: spot?.id,
        source: 'text',
        channel: 'qr',
        status: 'ready',
        transcript:
          text ??
          'The plantain was perfect, but we waited half an hour for lunch.',
        ...(!text && {
          language: 'English',
          summary: 'Great plantain, slow lunch service.',
          sentiment: 'neutral',
          likes: ['plantain'],
          dislikes: ['30-minute wait'],
          themes: ['food', 'service'],
        }),
      })
      .returning({ id: feedback.id })
    await db.execute(sql`insert into partner_pulse_usage(partner_id,account_id,account_external_id,account_name,month,pulses)
 values(${partner.id},${account.id},${account.partnerExternalId},${account.businessName},to_char(now(),'YYYY-MM'),1)
 on conflict(partner_id,month,account_id) do update set pulses=partner_pulse_usage.pulses+1`)
    const note = await feedbackForEvent(saved.id)
    if (!note) throw new Error('Missing sandbox feedback')
    return enqueueEvent(
      partner.id,
      'feedback.created',
      { feedback: note.feedback },
      { feedbackId: saved.id },
    )
  })

export const pruneSandboxes = () =>
  inSandbox(async () => {
    await db.execute(sql`delete from rate_limits where reset_at<=now()`)
    await db.execute(
      sql`delete from partners where created_at <= now() - case when slug like 'guest-%' then interval '30 minutes' else interval '30 days' end`,
    )
  })
