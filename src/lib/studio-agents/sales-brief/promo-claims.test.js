// MCPAGENT.3 — promo claimers with nothing bought since (Review Focus 4), on
// the schema-checked fake database.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/paid-trial-products', () => ({ paidTrialProductIdsFor: vi.fn() }))

import { paidTrialProductIdsFor } from '@/lib/paid-trial-products'
import { promoClaimersWithoutPurchase, readPromoClaims } from './promo-claims.js'
import {
  GLO, UNI, PAID_TRIAL_PRODUCT, PACK_PRODUCT, at, id, studioOf, promo, promoClaim, un1tTx, makeDb,
} from './sales-brief.test-helpers.js'

const A = id(201)
const B = id(202)
const C = id(203)
const D = id(204)
const E = id(205)

const invoice = (contactId, n, over = {}) => ({
  id: `inv-${n}`, contact_id: contactId, location_id: GLO, amount_cents: 9900, status: 'PAID',
  line_item_subtypes: 'SUBSCRIPTION_PAYMENT', invoice_date: at(-2), raw_payload: {}, ...over,
})
const run = (db, studioId, contactIds) => promoClaimersWithoutPurchase(db, { studio: studioOf(studioId), contactIds })

beforeEach(() => {
  vi.clearAllMocks()
  paidTrialProductIdsFor.mockResolvedValue(new Set([PAID_TRIAL_PRODUCT]))
})

describe('promoClaimersWithoutPurchase', () => {
  it('flags a promo made later, with a key and kind this code has never seen, under its own name', async () => {
    const db = makeDb({
      corp_promos: [promo(GLO, 'spring-2032-xyz', 'Spring Open Fortnight', { kind: 'a_kind_made_next_month' })],
      corp_promo_claims: [promoClaim(GLO, A, 'spring-2032-xyz')],
    })
    const out = await run(db, GLO, [A, B])
    expect(out.get(A)).toEqual([{ name: 'Spring Open Fortnight', claimed_at: at(-10) }])
    expect(out.has(B)).toBe(false)
  })

  it('drops a claimer who bought a membership or a pack AFTER the claim, on any of the three rails', async () => {
    const db = makeDb({
      corp_promos: [promo(GLO, 'k', 'Open Week')],
      corp_promo_claims: [A, B, C, D, E].map((c) => promoClaim(GLO, c, 'k')),
      glofox_invoices: [
        // A: a first subscription payment.
        invoice(A, 1),
        // B: a class pack (a lone upfront payment whose receipt names it).
        invoice(B, 2, { line_item_subtypes: 'UPFRONT_PAYMENT', raw_payload: { Payload: { line_items: [{ name: 'The 20 Class Pack' }] } } }),
        // E: a renewal and an unpaid first payment are not a purchase.
        invoice(E, 3, { line_item_subtypes: 'SUBSCRIPTION_RENEWAL' }),
        invoice(E, 4, { status: 'UNPAID' }),
      ],
      // C bought a pack at the organisation's OTHER studio.
      un1t_transactions: [un1tTx(C, 'u-c', PACK_PRODUCT, { amount_cents: 15000, remote_created_at: at(-1) })],
      sale_offers: [{ id: id(900), location_id: GLO, slug: 's', category: 'class_pack', name: '20+5' }],
      offer_purchases: [{ id: id(901), offer_id: id(900), location_id: GLO, contact_id: D, state: 'paid', paid_at: at(-3) }],
    })
    const out = await run(db, GLO, [A, B, C, D, E])
    expect([...out.keys()]).toEqual([E])
  })

  it('keeps a claimer whose only purchase was BEFORE the claim', async () => {
    const db = makeDb({
      corp_promos: [promo(GLO, 'k', 'Open Week')],
      corp_promo_claims: [promoClaim(GLO, A, 'k')],
      glofox_invoices: [invoice(A, 1, { invoice_date: at(-40) })],
    })
    expect((await run(db, GLO, [A])).get(A)).toEqual([{ name: 'Open Week', claimed_at: at(-10) }])
  })

  it('a paid trial bought after the claim is not a pack; a refunded pack is not a purchase', async () => {
    const db = makeDb({
      corp_promos: [promo(UNI, 'k', 'Three free')],
      corp_promo_claims: [promoClaim(UNI, A, 'k'), promoClaim(UNI, B, 'k'), promoClaim(UNI, C, 'k')],
      un1t_transactions: [
        un1tTx(A, 'u-a', PAID_TRIAL_PRODUCT, { amount_cents: 3900, remote_created_at: at(-1) }),
        un1tTx(B, 'u-b', PACK_PRODUCT, { amount_cents: 15000, remote_created_at: at(-1), refunded: true }),
        un1tTx(C, 'u-c', 'p-sub', { type: 'sub_initial', product_type: 'subscription', amount_cents: 9900, remote_created_at: at(-1) }),
      ],
    })
    const out = await run(db, UNI, [A, B, C])
    expect([...out.keys()].sort()).toEqual([A, B].sort())
    expect(paidTrialProductIdsFor).toHaveBeenCalledWith(db, UNI)
  })

  it('takes granted and handled claims at THIS studio only, one entry per promo (the latest claim), oldest first', async () => {
    const db = makeDb({
      corp_promos: [promo(GLO, 'k1', 'First'), promo(GLO, 'k2', 'Second'), promo(UNI, 'k1', 'Other studio promo')],
      corp_promo_claims: [
        promoClaim(GLO, A, 'k2', { created_at: at(-3) }),
        promoClaim(GLO, A, 'k1', { created_at: at(-30), status: 'handled' }),
        promoClaim(GLO, A, 'k1', { created_at: at(-20) }),
        promoClaim(GLO, B, 'k1', { status: 'failed' }),
        promoClaim(GLO, B, 'k1', { status: 'ineligible' }),
        promoClaim(GLO, B, 'k1', { status: 'processing' }),
        promoClaim(UNI, C, 'k1'),
        // The promo row is gone: the claim still counts, with no name.
        promoClaim(GLO, D, 'deleted-promo'),
      ],
    })
    const out = await run(db, GLO, [A, B, C, D])
    expect(out.get(A)).toEqual([{ name: 'First', claimed_at: at(-20) }, { name: 'Second', claimed_at: at(-3) }])
    expect(out.has(B)).toBe(false)
    expect(out.has(C)).toBe(false)
    expect(out.get(D)).toEqual([{ name: '', claimed_at: at(-10) }])
  })

  it('uses claims the caller already read, and reads no purchase table when nobody claimed', async () => {
    const db = makeDb({ corp_promos: [promo(GLO, 'k', 'Open Week')], corp_promo_claims: [promoClaim(GLO, A, 'k')] })
    const claims = await readPromoClaims(db, { studio: studioOf(GLO), contactIds: [A] })
    db.calls.length = 0
    const out = await promoClaimersWithoutPurchase(db, { studio: studioOf(GLO), contactIds: [A], claims })
    expect(out.has(A)).toBe(true)
    expect(db.calls.some((c) => c.table === 'corp_promo_claims')).toBe(false)

    const empty = makeDb({})
    expect((await run(empty, GLO, [A])).size).toBe(0)
    expect(empty.calls.map((c) => c.table)).toEqual(['corp_promo_claims'])
  })

  it('throws on a failed read, a purchase table and the paid-trial setting included', async () => {
    const tables = {
      corp_promos: [promo(UNI, 'k', 'Three free')],
      corp_promo_claims: [promoClaim(UNI, A, 'k')],
      un1t_transactions: [un1tTx(A, 'u-a', PACK_PRODUCT, { amount_cents: 15000, remote_created_at: at(-1) })],
    }
    for (const table of ['corp_promo_claims', 'corp_promos', 'glofox_invoices', 'un1t_transactions', 'offer_purchases']) {
      await expect(run(makeDb(tables, { [table]: { select: { message: 'boom' } } }), UNI, [A]), table).rejects.toThrow()
    }
    paidTrialProductIdsFor.mockRejectedValue(new Error('settings unreadable'))
    await expect(run(makeDb(tables), UNI, [A])).rejects.toThrow(/settings unreadable/)
  })
})
