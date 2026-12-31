// MIACARD.1 — "I've updated my card": the tool that starts a payment watch,
// and the two rules behind it (does an offer still cover this charge; what
// does the watch do next).
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/glofox', () => ({
  glofoxCredentialsForLocation: vi.fn(),
  getGlofoxOverdueInvoices: vi.fn(),
  GLOFOX_OVERDUE_INVOICES_PAGE_CAP: 20,
}))
vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logInfo: vi.fn(), logError: vi.fn() }))
vi.mock('@/lib/membership/source', () => ({
  resolveMembershipSource: vi.fn(async () => ({ key: 'glofox', capabilities: { invoices: true, bookings: true } })),
}))

import { glofoxCredentialsForLocation, getGlofoxOverdueInvoices } from '@/lib/glofox'
import { resolveMembershipSource } from '@/lib/membership/source'
import { memoryDb } from './payment-watch.test-helpers'
import { offerCoversCharge, decideWatch, startPaymentWatch, PAYMENT_WATCH_HOURS } from './payment-watch'

const NOW = Date.UTC(2026, 11, 30, 17, 31)
const HOUR = 3600_000
const at = (ms) => new Date(ms).toISOString()

describe('offerCoversCharge', () => {
  const offer = (over) => ({
    paidAt: '2026-11-27T12:00:00Z', name: '1 Month Membership', bonus: '+2 WEEKS FREE', ...over,
  })
  it('a charge inside the paid month plus the free weeks is a mismatch', () => {
    expect(offerCoversCharge(offer(), Date.UTC(2026, 11, 29))).toBe('covered')
  })
  it('a charge after the free weeks is a normal renewal', () => {
    expect(offerCoversCharge(offer(), Date.UTC(2027, 0, 11))).toBe('not_covered')
  })
  it.each([
    ['12 Month Membership', '+3 MONTHS FREE', Date.UTC(2028, 0, 27), Date.UTC(2028, 1, 28)],
    ['1 Year Membership', '+8 WEEKS FREE', Date.UTC(2028, 0, 20), Date.UTC(2028, 0, 23)],
    ['Monthly Membership', 'FIRST MONTH €99', Date.UTC(2026, 11, 26), Date.UTC(2026, 11, 28)],
    ['3 Month Membership', '', Date.UTC(2027, 1, 26), Date.UTC(2027, 1, 28)],
  ])('%s %s', (name, bonus, inside, after) => {
    expect(offerCoversCharge(offer({ name, bonus }), inside)).toBe('covered')
    expect(offerCoversCharge(offer({ name, bonus }), after)).toBe('not_covered')
  })
  it('an offer whose length cannot be read is unclear, never assumed fine', () => {
    expect(offerCoversCharge(offer({ name: 'Festive Membership' }), NOW)).toBe('unclear')
    expect(offerCoversCharge(offer({ bonus: '+ EXTRA TIME FREE' }), NOW)).toBe('unclear')
    expect(offerCoversCharge(offer({ paidAt: null }), NOW)).toBe('unclear')
  })
})

describe('decideWatch', () => {
  const base = { watchedIds: ['a'], statuses: { a: 'PAST_DUE' }, overdue: { ok: true, ids: ['a'] }, nowMs: NOW, deadlineMs: NOW + HOUR }
  const go = (over) => decideWatch({ ...base, ...over })
  it('waits while the payment is still due and there is time', () => {
    expect(go()).toEqual({ action: 'wait' })
  })
  it('confirms only once Glofox says PAID', () => {
    expect(go({ statuses: { a: 'PAID' }, overdue: { ok: true, ids: [] } })).toEqual({ action: 'paid' })
  })
  it('off the overdue list but not marked paid is not a payment: waits, then hands over', () => {
    const gone = { overdue: { ok: true, ids: [] } }
    expect(go(gone)).toEqual({ action: 'wait' })
    expect(go({ ...gone, deadlineMs: NOW })).toEqual({ action: 'handoff', reason: 'not_confirmed' })
  })
  it('a forgiven or cancelled invoice is handed over, never called paid', () => {
    for (const s of ['FORGIVEN', 'CANCELLED', 'REFUNDED']) {
      expect(go({ statuses: { a: s }, overdue: { ok: true, ids: [] } })).toEqual({ action: 'handoff', reason: 'settled_without_payment' })
    }
  })
  it('a new overdue invoice means the payment failed', () => {
    expect(go({ overdue: { ok: true, ids: ['a', 'b'] } })).toEqual({ action: 'handoff', reason: 'payment_failed' })
    expect(go({ statuses: { a: 'PAID' }, overdue: { ok: true, ids: ['b'] } })).toEqual({ action: 'handoff', reason: 'payment_failed' })
  })
  it('two watched invoices: one paid is not enough', () => {
    expect(go({ watchedIds: ['a', 'b'], statuses: { a: 'PAID', b: 'PAST_DUE' }, overdue: { ok: true, ids: ['b'] } })).toEqual({ action: 'wait' })
  })
  it('still overdue at the deadline is handed over', () => {
    expect(go({ deadlineMs: NOW })).toEqual({ action: 'handoff', reason: 'still_unpaid' })
  })
  it('Glofox unreadable: waits, then hands over; a PAID invoice still confirms', () => {
    const bad = { overdue: { ok: false, ids: [] } }
    expect(go(bad)).toEqual({ action: 'wait' })
    expect(go({ ...bad, deadlineMs: NOW })).toEqual({ action: 'handoff', reason: 'not_confirmed' })
    expect(go({ ...bad, statuses: { a: 'PAID' } })).toEqual({ action: 'paid' })
  })
})

describe('startPaymentWatch', () => {
  let tables
  const ctx = (db, over) => ({
    db, conversationId: 'conv1', contactId: 'c1', verifiedContactId: 'c1', locationId: 'loc1', channel: 'whatsapp', nowMs: NOW, ...over,
  })
  const start = (over, opts) => { const db = memoryDb(tables, opts); return startPaymentWatch(ctx(db, over)) }
  beforeEach(() => {
    tables = {
      contacts: [{ id: 'c1', location_id: 'loc1', glofox_member_id: '64aa00000000000000000001' }],
      glofox_invoices: [{ id: 'inv1', status: 'PAST_DUE', invoice_date: '2026-12-29T19:00:00Z' }],
      offer_purchases: [], sale_offers: [], mia_payment_watches: [], person_group_members: [],
    }
    vi.mocked(glofoxCredentialsForLocation).mockReset().mockResolvedValue({ branchId: 'b', apiKey: 'k', apiToken: 't' })
    vi.mocked(getGlofoxOverdueInvoices).mockReset().mockResolvedValue({ ok: true, status: 200, invoiceIds: ['inv1'], error: null })
  })

  it('stores one watch on the overdue invoice, with an 8 hour deadline', async () => {
    const res = await start()
    expect(res).toMatchObject({ watching: true })
    expect(PAYMENT_WATCH_HOURS).toBe(8)
    expect(tables.mia_payment_watches).toHaveLength(1)
    expect(tables.mia_payment_watches[0]).toMatchObject({
      conversation_id: 'conv1', contact_id: 'c1', location_id: 'loc1', glofox_member_id: '64aa00000000000000000001',
      invoice_ids: ['inv1'], status: 'watching', deadline_at: at(NOW + 8 * HOUR),
    })
  })
  it('Glofox settings that could not be read: handed over, even with keys present', async () => {
    vi.mocked(glofoxCredentialsForLocation).mockResolvedValue({ branchId: 'b', apiKey: 'k', apiToken: 't', readError: 'db down' })
    expect(await start()).toMatchObject({ handoff: true, reason: 'overdue_unreadable' })
  })
  it('two Glofox accounts for one person: handed over, never guessed', async () => {
    tables.contacts.push({ id: 'c2', location_id: 'loc2', glofox_member_id: '64aa00000000000000000002' })
    tables.person_group_members = [{ group_id: 'g', contact_id: 'c1' }, { group_id: 'g', contact_id: 'c2' }]
    expect(await start()).toMatchObject({ handoff: true, reason: 'no_single_account' })
  })
  it('a second message keeps the one watch', async () => {
    await start()
    expect(await start()).toMatchObject({ watching: true })
    expect(tables.mia_payment_watches).toHaveLength(1)
  })
  it('nothing overdue: says so and starts nothing', async () => {
    vi.mocked(getGlofoxOverdueInvoices).mockResolvedValue({ ok: true, status: 200, invoiceIds: [], error: null })
    expect(await start()).toMatchObject({ watching: false, nothing_overdue: true })
    expect(tables.mia_payment_watches).toHaveLength(0)
  })
  it('refuses before verification', async () => {
    expect(await start({ verifiedContactId: null })).toMatchObject({ error: 'not_verified' })
    expect(getGlofoxOverdueInvoices).not.toHaveBeenCalled()
  })

  const handsOver = async (reason, over, opts) => {
    expect(await start(over, opts)).toMatchObject({ watching: false, handoff: true, reason })
    expect(tables.mia_payment_watches).toHaveLength(0)
  }
  it('a charge inside a paid offer is handed over', async () => {
    tables.offer_purchases = [{ contact_id: 'c1', state: 'paid', paid_at: '2026-11-27T12:00:00Z', offer_id: 'o1' }]
    tables.sale_offers = [{ id: 'o1', category: 'membership', name: '1 Month Membership', bonus_headline: '+2 WEEKS FREE' }]
    await handsOver('offer_mismatch')
  })
  it('judges the offer against the invoice date, not the day they replied', async () => {
    tables.offer_purchases = [{ contact_id: 'c1', state: 'paid', paid_at: '2026-11-15T12:00:00Z', offer_id: 'o1' }]
    tables.sale_offers = [{ id: 'o1', category: 'membership', name: '1 Month Membership', bonus_headline: '+2 WEEKS FREE' }]
    tables.glofox_invoices[0].invoice_date = '2026-12-28T19:00:00Z' // covered to 29 Dec; they replied on the 30th
    await handsOver('offer_mismatch')
  })
  it('a class pack never counts as an offer mismatch', async () => {
    tables.offer_purchases = [{ contact_id: 'c1', state: 'paid', paid_at: '2026-12-27T12:00:00Z', offer_id: 'o1' }]
    tables.sale_offers = [{ id: 'o1', category: 'class_pack', name: '20 Class Pack', bonus_headline: '+5 CLASSES FREE' }]
    expect(await start()).toMatchObject({ watching: true })
  })
  it('offers unreadable: handed over', () => handsOver('offer_unreadable', {}, { errors: { 'offer_purchases.select': { message: 'x' } } }))
  it('Glofox unreadable: handed over', () => {
    vi.mocked(getGlofoxOverdueInvoices).mockResolvedValue({ ok: false, status: 500, invoiceIds: [], error: 'x' })
    return handsOver('overdue_unreadable')
  })
  it('a studio that is not on Glofox is handed over with no Glofox read', async () => {
    vi.mocked(resolveMembershipSource).mockResolvedValueOnce({ key: 'un1t_online', capabilities: { invoices: true } })
    await handsOver('overdue_unreadable')
    expect(getGlofoxOverdueInvoices).not.toHaveBeenCalled()
  })
  it('not WhatsApp: handed over', () => handsOver('not_whatsapp', { channel: 'instagram' }))
  it('a watch that could not be saved is handed over, never promised', () =>
    handsOver('not_saved', {}, { errors: { 'mia_payment_watches.insert': { message: 'x' } } }))
})
