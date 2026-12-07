import { beforeEach, describe, expect, it, vi } from 'vitest'

import { resetDatabase } from './support/db'
import {
  approvalUrl,
  approvePartner,
  isPartnerApprovalToken,
  isPartnerRequest,
  partnerApprovalToken,
  senderAddress,
  suggestedPartnerName,
} from '@/server/partner-approval'
import { createPartner, partnerForAuthorization } from '@/server/partners'

const welcome = vi.hoisted(() => ({ send: vi.fn() }))
vi.mock('@/lib/email/partner-welcome', () => ({
  sendPartnerWelcomeEmail: welcome.send,
}))

beforeEach(async () => {
  await resetDatabase()
  welcome.send.mockReset()
})

describe('partner requests', () => {
  it('treats new emails about partnering as requests, but not replies', () => {
    expect(isPartnerRequest('Pulse partner')).toBe(true)
    expect(isPartnerRequest('Partnership with Test Platform 130')).toBe(true)
    expect(isPartnerRequest('Pulse Parrtner')).toBe(true)
    expect(isPartnerRequest('PARTTNER request')).toBe(true)
    expect(isPartnerRequest('Re: Pulse partner')).toBe(false)
    expect(isPartnerRequest('Automatic reply: Pulse partner')).toBe(false)
    expect(isPartnerRequest('Question about my QR code')).toBe(false)
    expect(isPartnerRequest('Undeliverable: Pulse partner')).toBe(false)
    expect(isPartnerRequest('Abwesenheitsnotiz: Pulse partner')).toBe(false)
  })

  it('reads the sender and a starting name from the From header', () => {
    expect(senderAddress('Ada Lane <Ada@Test-Platform.example>')).toBe(
      'ada@test-platform.example',
    )
    expect(senderAddress('not an email')).toBeNull()
    expect(suggestedPartnerName('Test Platform 130 <hi@tp.example>')).toBe(
      'Test Platform 130',
    )
    expect(suggestedPartnerName('ops@testplatform.example')).toBe(
      'Testplatform',
    )
  })

  it('signs approval links per email, and they expire', () => {
    const now = Date.now()
    const token = partnerApprovalToken('ops@tp.example', now)
    expect(isPartnerApprovalToken('OPS@tp.example', token)).toBe(true)
    expect(isPartnerApprovalToken('other@tp.example', token)).toBe(false)
    expect(
      isPartnerApprovalToken('ops@tp.example', token, now + 15 * 86_400_000),
    ).toBe(false)
  })

  it('builds an approval link that carries a valid token', () => {
    const url = new URL(approvalUrl('Test Platform 130 <ops@tp.example>')!)
    expect(url.pathname).toBe('/partner/approve')
    expect(url.searchParams.get('name')).toBe('Test Platform 130')
    expect(
      isPartnerApprovalToken(
        url.searchParams.get('email')!,
        url.searchParams.get('token')!,
      ),
    ).toBe(true)
  })
})

describe('approvePartner', () => {
  it('creates the partner with pilot pulses and emails a working API key', async () => {
    const email = 'ops@tp.example'
    const { partner, created } = await approvePartner({
      email,
      name: 'Test Platform 130',
      token: partnerApprovalToken(email),
    })
    expect(created).toBe(true)
    expect(partner.slug).toBe('test-platform-130')
    expect(partner.pulsesRemaining).toBe(30)

    expect(welcome.send).toHaveBeenCalledOnce()
    const [{ to, apiKey, pulses }] = welcome.send.mock.calls[0]
    expect(to).toBe(email)
    expect(pulses).toBe(30)
    expect((await partnerForAuthorization(`Bearer ${apiKey}`))?.id).toBe(
      partner.id,
    )
  })

  it('does nothing the second time', async () => {
    const email = 'ops@tp.example'
    const token = partnerApprovalToken(email)
    await approvePartner({ email, name: 'Test Platform 130', token })
    const again = await approvePartner({ email, name: 'Other', token })
    expect(again.created).toBe(false)
    expect(welcome.send).toHaveBeenCalledOnce()
  })

  it('picks a free slug when the name is taken', async () => {
    await createPartner({
      slug: 'test-platform-130',
      name: 'Test Platform 130',
      contactEmail: 'first@tp.example',
    })
    const email = 'second@tp.example'
    const { partner } = await approvePartner({
      email,
      name: 'Test Platform 130',
      token: partnerApprovalToken(email),
    })
    expect(partner.slug).toBe('test-platform-130-2')
  })

  it('drops the key when the welcome email fails, and a second click retries', async () => {
    const email = 'ops@tp.example'
    const token = partnerApprovalToken(email)
    welcome.send.mockRejectedValueOnce(new Error('Resend is down'))
    await expect(
      approvePartner({ email, name: 'Test Platform 130', token }),
    ).rejects.toThrow("didn't send")
    const lostKey = welcome.send.mock.calls[0][0].apiKey
    expect(await partnerForAuthorization(`Bearer ${lostKey}`)).toBeNull()

    const retry = await approvePartner({
      email,
      name: 'Test Platform 130',
      token,
    })
    expect(retry.created).toBe(true)
    expect(retry.partner.pulsesRemaining).toBe(30)
    const { apiKey } = welcome.send.mock.calls[1][0]
    expect((await partnerForAuthorization(`Bearer ${apiKey}`))?.id).toBe(
      retry.partner.id,
    )
  })

  it('refuses a forged link', async () => {
    await expect(
      approvePartner({
        email: 'ops@tp.example',
        name: 'Test Platform 130',
        token: partnerApprovalToken('someone@else.example'),
      }),
    ).rejects.toThrow('invalid or expired')
    expect(welcome.send).not.toHaveBeenCalled()
  })
})
