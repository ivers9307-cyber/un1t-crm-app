import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/postmark', () => ({ sendTransactionalEmail: vi.fn() }))
vi.mock('@/lib/host-org-brand', () => ({ resolveHostOrgBrand: vi.fn() }))
vi.mock('@/lib/tenant-host', () => ({ resolveCustomerBaseUrl: vi.fn() }))
vi.mock('@/lib/sale-alert', () => ({ notifyNewSale: vi.fn() }))
vi.mock('@/lib/ops-alerts', () => ({ sendOpsAlert: vi.fn() }))
vi.mock('@/lib/location-time', async (orig) => ({ ...(await orig()), getLocationZone: vi.fn() }))
vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn(), logInfo: vi.fn() }))

import { sendTransactionalEmail } from '@/lib/postmark'
import { resolveHostOrgBrand } from '@/lib/host-org-brand'
import { resolveCustomerBaseUrl } from '@/lib/tenant-host'
import { notifyNewSale } from '@/lib/sale-alert'
import { sendOpsAlert } from '@/lib/ops-alerts'
import { getLocationZone } from '@/lib/location-time'
import { logWarn } from '@/lib/log'
import { notifyHireFeeCharged, notifyHireFeeOutstanding } from './host-hire-fee-notify'

const fee = { id: 'fee-1', organization_id: 'org-1', venue_location_id: 'venue-1', amount_cents: 15000, currency: 'eur', failure_message: null }
const event = { name: 'Spring Run', race_date: '2026-12-05' }
const host = { id: 'h1', name: 'Sam', email: 'Sam@Example.com', organization_id: 'org-1', anchor_location_id: 'anchor-1' }

function makeDb(links = [{ email: 'login@example.com' }], eventHost = { name: 'Sam', email: 'Sam@Example.com', anchor_location_id: 'anchor-1' }) {
  return {
    from: vi.fn((table) => ({
      select: () => ({
        eq: () => (table === 'event_hosts'
          ? { maybeSingle: async () => (eventHost instanceof Error ? { data: null, error: { message: 'read failed' } } : { data: eventHost, error: null }) }
          : Promise.resolve({ data: links, error: null })),
      }),
    })),
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  resolveHostOrgBrand.mockResolvedValue({ name: 'Acme Fitness', shortName: 'ACME' })
  resolveCustomerBaseUrl.mockResolvedValue('https://host.acme.example')
  getLocationZone.mockResolvedValue('Europe/Dublin')
  sendTransactionalEmail.mockResolvedValue({})
  notifyNewSale.mockResolvedValue({ sent: true })
  sendOpsAlert.mockResolvedValue({ channel: 'email' })
})

describe('notifyHireFeeCharged', () => {
  it('emails every recipient and rings a venue_hire sale at the venue studio', async () => {
    const db = makeDb()
    const res = await notifyHireFeeCharged(db, { fee, event, host })
    expect(res).toEqual({ sent: true })
    expect(sendTransactionalEmail).toHaveBeenCalledTimes(2)
    expect(sendTransactionalEmail.mock.calls[0][0]).toMatchObject({ to: 'sam@example.com', locationId: 'venue-1' })
    expect(sendTransactionalEmail.mock.calls[0][0].htmlBody).toContain('€150.00')
    expect(notifyNewSale).toHaveBeenCalledWith(db, {
      source: 'venue_hire', saleId: 'fee-1', locationId: 'venue-1', itemName: 'Venue hire: Spring Run', amountCents: 15000,
    })
  })

  it('still rings the sale when the email throws', async () => {
    sendTransactionalEmail.mockRejectedValue(new Error('smtp down'))
    await expect(notifyHireFeeCharged(makeDb(), { fee, event, host })).resolves.toBeDefined()
    expect(notifyNewSale).toHaveBeenCalledTimes(1)
    expect(logWarn).toHaveBeenCalled()
  })

  it('still rings the sale when the recipients read throws', async () => {
    const db = { from: () => { throw new Error('db down') } }
    await notifyHireFeeCharged(db, { fee, event, host })
    expect(notifyNewSale).toHaveBeenCalledTimes(1)
  })

  it('with no host sends no email but still rings the sale', async () => {
    const res = await notifyHireFeeCharged(makeDb(), { fee, event: null, host: null })
    expect(res).toEqual({ sent: false })
    expect(sendTransactionalEmail).not.toHaveBeenCalled()
    expect(notifyNewSale).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ itemName: 'Venue hire: event' }))
  })

  it('never throws when the sale alert rejects', async () => {
    notifyNewSale.mockRejectedValue(new Error('x'))
    await expect(notifyHireFeeCharged(makeDb(), { fee, event, host })).resolves.toEqual({ sent: true })
  })
})

describe('thin host row (what the charge run passes)', () => {
  const thin = { id: 'h1', organization_id: 'org-1' }
  it('emails the host\'s own address, greets by name and links via the anchor location', async () => {
    await notifyHireFeeOutstanding(makeDb([]), { fee, event, host: thin, reason: 'declined' })
    expect(sendTransactionalEmail).toHaveBeenCalledTimes(1)
    const sent = sendTransactionalEmail.mock.calls[0][0]
    expect(sent.to).toBe('sam@example.com')
    expect(sent.htmlBody).toContain('Hi Sam')
    expect(resolveCustomerBaseUrl).toHaveBeenCalledWith(expect.anything(), 'anchor-1')
  })
  it('a failed event_hosts read is logged and the notifier carries on', async () => {
    const res = await notifyHireFeeOutstanding(makeDb([{ email: 'login@example.com' }], new Error('x')), { fee, event, host: thin, reason: 'declined' })
    expect(logWarn).toHaveBeenCalled()
    expect(sendTransactionalEmail.mock.calls[0][0].to).toBe('login@example.com')
    expect(sendOpsAlert).toHaveBeenCalledTimes(1)
    expect(res).toEqual({ sent: true })
  })
})

describe('sent flag', () => {
  it('is false when every send throws', async () => {
    sendTransactionalEmail.mockRejectedValue(new Error('down'))
    expect(await notifyHireFeeCharged(makeDb(), { fee, event, host })).toEqual({ sent: false })
    expect(await notifyHireFeeOutstanding(makeDb(), { fee, event, host, reason: 'declined' })).toEqual({ sent: false })
  })
  it('ops alert says the host was emailed only when one went', async () => {
    await notifyHireFeeOutstanding(makeDb(), { fee, event, host, reason: 'declined' })
    expect(sendOpsAlert.mock.calls[0][0].htmlBody).toContain('has been emailed')
    sendOpsAlert.mockClear()
    await notifyHireFeeOutstanding(makeDb(), { fee, event: null, host: null, reason: 'declined' })
    expect(sendOpsAlert.mock.calls[0][0].htmlBody).not.toContain('has been emailed')
    expect(sendOpsAlert.mock.calls[0][0].htmlBody).toContain('could not be emailed')
  })
})

describe('notifyHireFeeOutstanding', () => {
  it('emails the host a Billing link on the host tenant and raises the ops alert', async () => {
    await notifyHireFeeOutstanding(makeDb(), { fee, event, host, reason: 'declined' })
    expect(resolveCustomerBaseUrl).toHaveBeenCalledWith(expect.anything(), 'anchor-1')
    expect(sendTransactionalEmail.mock.calls[0][0].htmlBody).toContain('https://host.acme.example/host/billing')
    expect(sendOpsAlert).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: 'org-1', locationId: 'venue-1', subject: expect.any(String), htmlBody: expect.any(String), pushBody: expect.any(String) }),
      expect.anything(),
    )
  })

  it('a throwing email sender still reaches sendOpsAlert', async () => {
    sendTransactionalEmail.mockRejectedValue(new Error('smtp down'))
    await expect(notifyHireFeeOutstanding(makeDb(), { fee, event, host, reason: 'no_card' })).resolves.toBeDefined()
    expect(sendOpsAlert).toHaveBeenCalledTimes(1)
  })

  it('null host and event: no email, ops alert still goes', async () => {
    const res = await notifyHireFeeOutstanding(makeDb(), { fee, event: null, host: null, reason: 'in_doubt_timeout' })
    expect(res).toEqual({ sent: false })
    expect(sendTransactionalEmail).not.toHaveBeenCalled()
    expect(sendOpsAlert).toHaveBeenCalledTimes(1)
    expect(sendOpsAlert.mock.calls[0][0].htmlBody).toContain('check the fee in Stripe before retrying')
  })

  it('never throws when the ops alert rejects', async () => {
    sendOpsAlert.mockRejectedValue(new Error('x'))
    await expect(notifyHireFeeOutstanding(makeDb(), { fee, event, host, reason: 'declined' })).resolves.toBeDefined()
  })
})
