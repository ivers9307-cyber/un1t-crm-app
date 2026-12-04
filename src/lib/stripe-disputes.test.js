import { describe, it, expect, vi, beforeEach } from 'vitest'

const sendOpsAlert = vi.fn(async () => ({ channel: 'email' }))
vi.mock('./ops-alerts', () => ({ sendOpsAlert: (...a) => sendOpsAlert(...a) }))
vi.mock('./log', () => ({ logWarn: vi.fn(), logError: vi.fn() }))
const alertMastersOfDispute = vi.fn(async () => true)
vi.mock('./dispute-master-alert', () => ({ alertMastersOfDispute: (...a) => alertMastersOfDispute(...a) }))

import {
  DEDUCTING_DISPUTE_STATUSES,
  disputeDeductsFunds,
  resolveStripeDisputeSource,
  stripeDisputeRow,
  noteStripeDisputeOnOrder,
  alertStaffOfStripeDispute,
  recordStripeDispute,
} from './stripe-disputes'
import { logWarn } from './log'

// Minimal db: results keyed by table; records the filters, upserts and updates.
function fakeDb(results = {}) {
  const db = {
    queries: [],
    upserts: [],
    updates: [],
    from(table) {
      const r = results[table] ?? { data: [], error: null }
      const ops = []
      db.queries.push({ table, ops })
      const chain = {
        select: (...a) => { ops.push(['select', ...a]); return chain },
        eq: (...a) => { ops.push(['eq', ...a]); return chain },
        limit: async () => r,
        maybeSingle: async () => ({ data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data, error: r.error ?? null }),
        upsert: async (row, opts) => { db.upserts.push({ table, row, opts }); return { error: r.upsertError ?? null } },
        update: (u) => ({ eq: async () => { db.updates.push({ table, u }); return { error: r.updateError ?? null } } }),
      }
      return chain
    },
  }
  return db
}

const DISPUTE = {
  id: 'du_1',
  charge: 'ch_1',
  payment_intent: 'pi_1',
  status: 'needs_response',
  reason: 'fraudulent',
  amount: 4500,
  currency: 'eur',
  evidence_details: { due_by: 1796990400, has_evidence: false },
  evidence: { customer_name: 'Jane Payer', customer_email_address: 'jane@example.com', customer_purchase_ip: '1.2.3.4' },
  payment_method_details: { type: 'card', card: { brand: 'visa' } },
}

const stripeFor = ({ dispute = DISPUTE, sessions = [{ id: 'cs_1' }], retrieveError = null, listError = null } = {}) => ({
  disputes: { retrieve: vi.fn(async () => { if (retrieveError) throw retrieveError; return dispute }) },
  checkout: { sessions: { list: vi.fn(async () => { if (listError) throw listError; return { data: sessions } }) } },
})

const eventOf = (type, object = DISPUTE) => ({ type, account: 'acct_1', data: { object } })

beforeEach(() => { vi.clearAllMocks() })

describe('disputeDeductsFunds', () => {
  it('deducts while a chargeback is open or lost', () => {
    for (const s of ['needs_response', 'under_review', 'appeal_needs_response', 'appeal_under_review', 'lost']) {
      expect(disputeDeductsFunds(s)).toBe(true)
    }
    expect(DEDUCTING_DISPUTE_STATUSES).toHaveLength(5)
  })
  it('never deducts an inquiry, a won dispute or an unknown status', () => {
    for (const s of ['warning_needs_response', 'warning_under_review', 'warning_closed', 'won', 'prevented', 'something_new', null, undefined]) {
      expect(disputeDeductsFunds(s)).toBe(false)
    }
  })
})

describe('resolveStripeDisputeSource', () => {
  it('finds a race payment and its location through the event, on the Stripe rail only', async () => {
    const db = fakeDb({ race_payments: { data: [{ id: 'rp1', race: { location_id: 'locR' } }], error: null } })
    expect(await resolveStripeDisputeSource(db, 'cs_1')).toMatchObject({ source_type: 'race_registration', source_id: 'rp1', location_id: 'locR' })
    const q = db.queries.find((x) => x.table === 'race_payments')
    expect(q.ops).toContainEqual(['eq', 'payment_provider_ref', 'cs_1'])
    expect(q.ops).toContainEqual(['eq', 'payment_provider', 'stripe_connect'])
  })
  it('finds a donation and a paid class booking', async () => {
    expect(await resolveStripeDisputeSource(fakeDb({ donations: { data: [{ id: 'd1', location_id: 'locD' }], error: null } }), 'cs_1'))
      .toMatchObject({ source_type: 'donation', source_id: 'd1', location_id: 'locD' })
    expect(await resolveStripeDisputeSource(fakeDb({ class_booking_requests: { data: [{ id: 'c1', location_id: 'locC' }], error: null } }), 'cs_1'))
      .toMatchObject({ source_type: 'class_booking', source_id: 'c1', location_id: 'locC' })
  })
  it('null when no ledger owns the session, or there is no session', async () => {
    expect(await resolveStripeDisputeSource(fakeDb({}), 'cs_1')).toBeNull()
    expect(await resolveStripeDisputeSource(fakeDb({}), null)).toBeNull()
  })
  it('throws on a read error rather than reporting "not ours"', async () => {
    await expect(resolveStripeDisputeSource(fakeDb({ race_payments: { data: null, error: new Error('x') } }), 'cs_1')).rejects.toThrow('x')
  })
})

describe('stripeDisputeRow', () => {
  it('maps the Stripe fields, upper-cases the currency and turns the deadline into a date', () => {
    const row = stripeDisputeRow(DISPUTE, { sessionId: 'cs_1', account: 'acct_1', source: { source_type: 'donation', source_id: 'd1', location_id: 'loc1' } })
    expect(row).toMatchObject({
      dispute_id: 'du_1', charge_id: 'ch_1', payment_intent_id: 'pi_1', checkout_session_id: 'cs_1', connected_account_id: 'acct_1',
      location_id: 'loc1', source_type: 'donation', source_id: 'd1',
      status: 'needs_response', reason: 'fraudulent', amount_cents: 4500, currency: 'EUR',
      due_at: new Date(1796990400 * 1000).toISOString(),
    })
  })
  it('keeps no evidence and no payment method details in raw', () => {
    const row = stripeDisputeRow(DISPUTE, { sessionId: 'cs_1', account: 'acct_1', source: null })
    expect(row.raw.evidence).toBeUndefined()
    expect(row.raw.payment_method_details).toBeUndefined()
    expect(JSON.stringify(row.raw)).not.toContain('Jane')
    expect(row.raw.evidence_details.due_by).toBe(1796990400)
    expect(row).toMatchObject({ source_type: null, source_id: null, location_id: null })
  })
  it('reads expanded charge and payment intent objects, and a missing deadline', () => {
    const row = stripeDisputeRow({ ...DISPUTE, charge: { id: 'ch_9' }, payment_intent: { id: 'pi_9' }, evidence_details: null }, { sessionId: 'cs_1', account: null, source: null })
    expect(row).toMatchObject({ charge_id: 'ch_9', payment_intent_id: 'pi_9', due_at: null, connected_account_id: null })
  })
})

describe('noteStripeDisputeOnOrder', () => {
  it('merges the dispute into orders.metadata and leaves status alone', async () => {
    const db = fakeDb({ orders: { data: [{ id: 'ord1', metadata: { utm: 'x' } }], error: null } })
    expect(await noteStripeDisputeOnOrder(db, 'cs_1', { dispute_id: 'du_1', status: 'lost', amount_cents: 4500 })).toBe(true)
    const u = db.updates[0].u
    expect(Object.keys(u)).toEqual(['metadata'])
    expect(u.metadata.utm).toBe('x')
    expect(u.metadata.stripe_dispute).toMatchObject({ dispute_id: 'du_1', status: 'lost', amount_cents: 4500 })
  })
  it('false when there is no ledger row; throws when the write fails', async () => {
    expect(await noteStripeDisputeOnOrder(fakeDb({}), 'cs_1', { dispute_id: 'du_1' })).toBe(false)
    const db = fakeDb({ orders: { data: [{ id: 'ord1', metadata: null }], error: null, updateError: new Error('nope') } })
    await expect(noteStripeDisputeOnOrder(db, 'cs_1', { dispute_id: 'du_1' })).rejects.toThrow('nope')
  })
})

describe('alertStaffOfStripeDispute', () => {
  const ROW = { dispute_id: 'du_1', location_id: 'loc1', status: 'needs_response', reason: 'fraudulent', amount_cents: 4500, currency: 'EUR', due_at: '2026-12-10T00:00:00.000Z', checkout_session_id: 'cs_1', connected_account_id: 'acct_1' }
  const SOURCE = { source_type: 'race_registration', source_id: 'rp1', location_id: 'loc1', label: 'event entry' }
  const withLocation = () => fakeDb({ locations: { data: { organization_id: 'org1', name: 'Studio A' }, error: null } })

  it('tells the studio organisation who answers the dispute and that the booking fee stays', async () => {
    const res = await alertStaffOfStripeDispute(withLocation(), 'opened', ROW, SOURCE)
    expect(res).toMatchObject({ sent: true })
    const alert = sendOpsAlert.mock.calls[0][0]
    expect(alert).toMatchObject({ organizationId: 'org1', locationId: 'loc1' })
    expect(alert.subject).toBe('CHARGEBACK OPENED: 45.00 EUR (event entry)')
    expect(alert.htmlBody).toContain('own Stripe dashboard')
    expect(alert.htmlBody).toContain('booking fee')
    expect(alertMastersOfDispute).not.toHaveBeenCalled()
  })
  it('words a lost dispute and an inquiry differently', async () => {
    await alertStaffOfStripeDispute(withLocation(), 'lost', { ...ROW, status: 'lost' }, SOURCE)
    expect(sendOpsAlert.mock.calls[0][0].subject).toBe('CHARGEBACK LOST: 45.00 EUR (event entry)')
    await alertStaffOfStripeDispute(withLocation(), 'opened', { ...ROW, status: 'warning_needs_response' }, SOURCE)
    expect(sendOpsAlert.mock.calls[1][0].subject).toBe('CARD PAYMENT INQUIRY: 45.00 EUR (event entry)')
    expect(sendOpsAlert.mock.calls[1][0].htmlBody).toContain('No money has been taken back yet')
  })
  it('falls back to the platform masters when no studio matches', async () => {
    const res = await alertStaffOfStripeDispute(fakeDb({}), 'opened', { ...ROW, location_id: null }, null)
    expect(res).toMatchObject({ sent: true, reason: 'no_location', channel: 'masters' })
    expect(sendOpsAlert).not.toHaveBeenCalled()
    expect(alertMastersOfDispute).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ disputeId: 'du_1', scope: 'stripe-disputes', pushType: 'stripe_dispute' }))
  })
  it('never throws', async () => {
    sendOpsAlert.mockRejectedValueOnce(new Error('boom'))
    expect(await alertStaffOfStripeDispute(withLocation(), 'opened', ROW, SOURCE)).toMatchObject({ sent: false, reason: 'error' })
  })
})

describe('recordStripeDispute', () => {
  const baseTables = (extra = {}) => ({
    race_payments: { data: [{ id: 'rp1', race: { location_id: 'loc1' } }], error: null },
    locations: { data: { organization_id: 'org1', name: 'Studio A' }, error: null },
    orders: { data: [{ id: 'ord1', metadata: {} }], error: null },
    ...extra,
  })

  it('a new dispute is re-read on the connected account, recorded, noted on the order and alerted once', async () => {
    const db = fakeDb(baseTables())
    const stripe = stripeFor()
    const out = await recordStripeDispute(db, eventOf('charge.dispute.created'), stripe)
    expect(stripe.disputes.retrieve).toHaveBeenCalledWith('du_1', undefined, { stripeAccount: 'acct_1' })
    expect(stripe.checkout.sessions.list).toHaveBeenCalledWith({ payment_intent: 'pi_1', limit: 1 }, { stripeAccount: 'acct_1' })
    expect(out).toMatchObject({ recorded: true, status: 'needs_response', alerted: 'opened' })
    expect(db.upserts).toHaveLength(1)
    expect(db.upserts[0]).toMatchObject({ table: 'stripe_disputes', opts: { onConflict: 'dispute_id' } })
    expect(db.upserts[0].row).toMatchObject({ dispute_id: 'du_1', source_type: 'race_registration', source_id: 'rp1', location_id: 'loc1', checkout_session_id: 'cs_1' })
    expect(db.updates[0].u.metadata.stripe_dispute.dispute_id).toBe('du_1')
    expect(sendOpsAlert).toHaveBeenCalledTimes(1)
  })

  it('a redelivered event rewrites the same row and alerts nobody again', async () => {
    const db = fakeDb(baseTables({ stripe_disputes: { data: [{ status: 'needs_response' }], error: null } }))
    const out = await recordStripeDispute(db, eventOf('charge.dispute.created'), stripeFor())
    expect(out).toMatchObject({ recorded: true, alerted: null })
    expect(db.upserts).toHaveLength(1)
    expect(sendOpsAlert).not.toHaveBeenCalled()
  })

  it('an update stores the status Stripe holds now, not the one in the payload', async () => {
    const db = fakeDb(baseTables({ stripe_disputes: { data: [{ status: 'needs_response' }], error: null } }))
    const stripe = stripeFor({ dispute: { ...DISPUTE, status: 'under_review' } })
    const out = await recordStripeDispute(db, eventOf('charge.dispute.updated'), stripe)
    expect(out).toMatchObject({ recorded: true, status: 'under_review', alerted: null })
    expect(db.upserts[0].row.status).toBe('under_review')
  })

  it('closed and won is recorded without an alert', async () => {
    const db = fakeDb(baseTables({ stripe_disputes: { data: [{ status: 'under_review' }], error: null } }))
    const out = await recordStripeDispute(db, eventOf('charge.dispute.closed'), stripeFor({ dispute: { ...DISPUTE, status: 'won' } }))
    expect(out).toMatchObject({ recorded: true, status: 'won', alerted: null })
    expect(sendOpsAlert).not.toHaveBeenCalled()
  })

  it('closed and lost alerts once, and not again on a redelivery', async () => {
    const lost = { ...DISPUTE, status: 'lost' }
    const first = fakeDb(baseTables({ stripe_disputes: { data: [{ status: 'under_review' }], error: null } }))
    expect(await recordStripeDispute(first, eventOf('charge.dispute.closed'), stripeFor({ dispute: lost }))).toMatchObject({ status: 'lost', alerted: 'lost' })
    expect(sendOpsAlert.mock.calls[0][0].subject).toContain('CHARGEBACK LOST')
    const again = fakeDb(baseTables({ stripe_disputes: { data: [{ status: 'lost' }], error: null } }))
    expect(await recordStripeDispute(again, eventOf('charge.dispute.closed'), stripeFor({ dispute: lost }))).toMatchObject({ status: 'lost', alerted: null })
    expect(sendOpsAlert).toHaveBeenCalledTimes(1)
  })

  it('a charge the CRM never took (no checkout session) records nothing and alerts nobody', async () => {
    const db = fakeDb(baseTables())
    const out = await recordStripeDispute(db, eventOf('charge.dispute.created'), stripeFor({ sessions: [] }))
    expect(out).toEqual({ recorded: false, reason: 'not_ours' })
    expect(db.upserts).toHaveLength(0)
    expect(sendOpsAlert).not.toHaveBeenCalled()
    expect(alertMastersOfDispute).not.toHaveBeenCalled()
  })

  it('a session with no ledger row is recorded with no source and goes to the masters', async () => {
    const db = fakeDb({})
    const out = await recordStripeDispute(db, eventOf('charge.dispute.created'), stripeFor())
    expect(out).toMatchObject({ recorded: true, alerted: 'opened' })
    expect(db.upserts[0].row).toMatchObject({ source_type: null, source_id: null, location_id: null, checkout_session_id: 'cs_1' })
    expect(alertMastersOfDispute).toHaveBeenCalledTimes(1)
  })

  it('falls back to the payload when Stripe cannot be re-read', async () => {
    const db = fakeDb(baseTables())
    const out = await recordStripeDispute(db, eventOf('charge.dispute.created'), stripeFor({ retrieveError: new Error('down') }))
    expect(out).toMatchObject({ recorded: true, status: 'needs_response' })
    expect(logWarn).toHaveBeenCalledWith('stripe-disputes', expect.stringContaining('re-read failed'), expect.anything())
  })

  it('a failed write throws, so the webhook can ask Stripe to send it again', async () => {
    const db = fakeDb(baseTables({ stripe_disputes: { data: [], error: null, upsertError: new Error('db down') } }))
    await expect(recordStripeDispute(db, eventOf('charge.dispute.created'), stripeFor())).rejects.toThrow('db down')
    expect(sendOpsAlert).not.toHaveBeenCalled()
  })

  it('a failed session lookup throws too', async () => {
    await expect(recordStripeDispute(fakeDb(baseTables()), eventOf('charge.dispute.created'), stripeFor({ listError: new Error('stripe down') }))).rejects.toThrow('stripe down')
  })

  it('a failed order note or alert does not undo the record', async () => {
    const db = fakeDb(baseTables({ orders: { data: null, error: new Error('orders down') } }))
    sendOpsAlert.mockRejectedValueOnce(new Error('mail down'))
    const out = await recordStripeDispute(db, eventOf('charge.dispute.created'), stripeFor())
    expect(out).toMatchObject({ recorded: true })
    expect(db.upserts).toHaveLength(1)
  })

  it('an inquiry is recorded and alerted as an inquiry', async () => {
    const db = fakeDb(baseTables())
    const out = await recordStripeDispute(db, eventOf('charge.dispute.created'), stripeFor({ dispute: { ...DISPUTE, status: 'warning_needs_response' } }))
    expect(out).toMatchObject({ recorded: true, status: 'warning_needs_response', alerted: 'opened' })
    expect(sendOpsAlert.mock.calls[0][0].subject).toContain('CARD PAYMENT INQUIRY')
  })

  it('a first sighting when the earlier read failed alerts only for the created event', async () => {
    const failing = () => fakeDb(baseTables({ stripe_disputes: { data: null, error: new Error('read down') } }))
    expect(await recordStripeDispute(failing(), eventOf('charge.dispute.updated'), stripeFor())).toMatchObject({ alerted: null })
    expect(await recordStripeDispute(failing(), eventOf('charge.dispute.created'), stripeFor())).toMatchObject({ alerted: 'opened' })
  })
})
