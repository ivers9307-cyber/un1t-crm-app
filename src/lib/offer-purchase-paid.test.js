// PACKCONVERT.1 — the side effects of an offers-page purchase that was just
// marked paid, and the one this change adds: a class pack bought moves the
// buyer's pipeline card to Converted at once (Richard, 9 Dec 2026).
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('./sale-offers', () => ({
  linkOrCreateContactForPurchase: vi.fn(),
  notifyStaffOfPaidPurchase: vi.fn(),
}))
vi.mock('./offer-purchase-emails', () => ({ sendOfferPurchaseEmail: vi.fn() }))
vi.mock('./offer-purchase-conversion', () => ({ sendOfferPurchaseConversion: vi.fn() }))
vi.mock('./pipeline-place-now', () => ({ placeContactNow: vi.fn() }))
vi.mock('./log', () => ({ logWarn: vi.fn(), logError: vi.fn(), logInfo: vi.fn() }))
// IPLOG.1 — the buyer's address goes on their contact's IP log (its module is tested beside it).
vi.mock('./contact-ip-log', () => ({ recordContactIp: vi.fn() }))

import { linkOrCreateContactForPurchase, notifyStaffOfPaidPurchase } from './sale-offers'
import { sendOfferPurchaseEmail } from './offer-purchase-emails'
import { sendOfferPurchaseConversion } from './offer-purchase-conversion'
import { placeContactNow } from './pipeline-place-now'
import { logWarn } from './log'
import { recordContactIp } from './contact-ip-log'
import { runOfferPaidSideEffects } from './offer-purchase-paid'

const STUDIO = 'loc-studio'
// The one read this function makes itself (IPLOG.1): the row's attribution.
// Here the row holds no address; the IP log cases below use their own.
const db = {
  marker: 'db',
  from: () => {
    const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: { attribution: null }, error: null }) }
    return q
  },
}
const purchase = (category = 'class_pack', over = {}) => ({
  id: 'op-1', location_id: STUDIO, buyer_name: 'Maeve Example', buyer_email: 'maeve@example.test', buyer_phone: null,
  amount_cents: 20000, contact_id: null, offer: { id: 'offer-1', name: '20 class pack', bonus_headline: '5 extra classes', category }, ...over,
})
const order = []

beforeEach(() => {
  order.length = 0
  vi.mocked(sendOfferPurchaseConversion).mockReset().mockImplementation(async () => { order.push('conversion') })
  vi.mocked(linkOrCreateContactForPurchase).mockReset().mockImplementation(async () => { order.push('link'); return { contactId: 'c-maeve' } })
  vi.mocked(notifyStaffOfPaidPurchase).mockReset().mockImplementation(async () => { order.push('staff') })
  vi.mocked(sendOfferPurchaseEmail).mockReset().mockImplementation(async () => { order.push('receipt') })
  vi.mocked(placeContactNow).mockReset().mockImplementation(async () => {
    order.push('place')
    return { ok: true, deal: { action: 'move', deal_id: 'd1', from_slug: 'trial_done', to_slug: 'converted' } }
  })
  vi.mocked(logWarn).mockClear()
  vi.mocked(recordContactIp).mockReset().mockImplementation(async () => { order.push('record'); return true })
})

describe('runOfferPaidSideEffects', () => {
  it('a class pack paid for: the buyer is linked, told and receipted, then placed on the studio\'s boards now', async () => {
    await runOfferPaidSideEffects(db, purchase())
    expect(placeContactNow).toHaveBeenCalledTimes(1)
    expect(placeContactNow).toHaveBeenCalledWith(db, { locationId: STUDIO, contactId: 'c-maeve', moveFollowUps: true })
    // the receipt and the staff alert never wait on the board
    expect(order).toEqual(['conversion', 'link', 'staff', 'receipt', 'place'])
  })

  it('the receipt still carries the linked contact', async () => {
    await runOfferPaidSideEffects(db, purchase())
    expect(vi.mocked(sendOfferPurchaseEmail).mock.calls[0][1]).toMatchObject({ kind: 'paid', purchase: { id: 'op-1', contact_id: 'c-maeve' } })
  })

  it('a membership offer, a gift card, or an offer with no category places nobody', async () => {
    // (an explicit `offer` each time: `undefined` would take the fixture's default)
    for (const category of ['membership', 'gift_card', undefined, null, '']) {
      await runOfferPaidSideEffects(db, purchase('class_pack', { offer: { id: 'offer-1', name: 'Offer', bonus_headline: '', category } }))
    }
    await runOfferPaidSideEffects(db, purchase('class_pack', { offer: null }))
    expect(placeContactNow).not.toHaveBeenCalled()
    expect(sendOfferPurchaseEmail).toHaveBeenCalledTimes(6)
  })

  it('no contact could be linked: nobody to place', async () => {
    vi.mocked(linkOrCreateContactForPurchase).mockResolvedValue({ contactId: null })
    await runOfferPaidSideEffects(db, purchase())
    expect(placeContactNow).not.toHaveBeenCalled()
    expect(sendOfferPurchaseEmail).toHaveBeenCalledTimes(1)
  })

  it('a placement that could not be made is logged with ids only and never fails the purchase', async () => {
    vi.mocked(placeContactNow).mockResolvedValueOnce({ ok: false, reason: 'contact_unreadable' })
    await expect(runOfferPaidSideEffects(db, purchase())).resolves.toBeUndefined()
    vi.mocked(placeContactNow).mockResolvedValueOnce({ ok: true, deal: { action: 'error', error: 'pack purchases unavailable: pack_purchases_unreadable' } })
    await expect(runOfferPaidSideEffects(db, purchase())).resolves.toBeUndefined()
    vi.mocked(placeContactNow).mockRejectedValueOnce(new Error('boom'))
    await expect(runOfferPaidSideEffects(db, purchase())).resolves.toBeUndefined()
    const warned = vi.mocked(logWarn).mock.calls.filter((c) => c[0] === 'offer-purchase-paid')
    expect(warned).toHaveLength(3)
    for (const call of warned) {
      expect(call[2]).toMatchObject({ purchaseId: 'op-1', locationId: STUDIO, contactId: 'c-maeve' })
      expect(JSON.stringify(call)).not.toMatch(/maeve@example\.test|Maeve Example/)
    }
  })

  it('a card left where it is, or moved, logs nothing', async () => {
    vi.mocked(placeContactNow).mockResolvedValueOnce({ ok: true, deal: { action: 'leave', deal_id: 'd1', stage_slug: 'member' } })
    await runOfferPaidSideEffects(db, purchase())
    await runOfferPaidSideEffects(db, purchase())
    expect(logWarn).not.toHaveBeenCalled()
  })

  it('a failure before the board (the contact link) still throws for the caller to log, as before', async () => {
    vi.mocked(linkOrCreateContactForPurchase).mockRejectedValue(new Error('contacts down'))
    await expect(runOfferPaidSideEffects(db, purchase())).rejects.toThrow('contacts down')
    expect(placeContactNow).not.toHaveBeenCalled()
  })
})

// IPLOG.1 — a Revolut-rail buyer is linked to a contact only once paid, and
// the Purchase step removes the buyer's address from the row: so the address
// is read first and recorded once the contact is known.
describe('runOfferPaidSideEffects — the IP log (IPLOG.1)', () => {
  /** A database whose offer_purchases row holds `attribution`. */
  const dbHolding = (attribution, { error = null, throws = false } = {}) => {
    const reads = []
    return {
      reads,
      from(table) {
        if (throws) throw new Error('no client')
        const read = { table, cols: null, filters: [] }
        const q = {
          select: (cols) => { read.cols = cols; return q },
          eq: (col, val) => { read.filters.push([col, val]); return q },
          maybeSingle: async () => { order.push('held'); reads.push(read); return { data: error ? null : { attribution }, error } },
        }
        return q
      },
    }
  }
  const HELD = { fbc: 'fb.1.1.CLICK', client_ip: '203.0.113.7', client_user_agent: 'UA' }

  it('reads the address before the Purchase step removes it, and records it for the linked contact', async () => {
    const held = dbHolding(HELD)
    await runOfferPaidSideEffects(held, purchase())
    expect(held.reads).toEqual([{ table: 'offer_purchases', cols: 'attribution', filters: [['id', 'op-1']] }])
    expect(recordContactIp).toHaveBeenCalledTimes(1)
    expect(recordContactIp).toHaveBeenCalledWith(held, {
      contactId: 'c-maeve', locationId: STUDIO, action: 'purchase', detail: '20 class pack',
      sourceType: 'offer_purchase', sourceId: 'op-1', ip: '203.0.113.7', userAgent: 'UA',
    })
    expect(order).toEqual(['held', 'conversion', 'link', 'record', 'staff', 'receipt', 'place'])
  })

  it('records nothing when the row held no address', async () => {
    await runOfferPaidSideEffects(dbHolding({ fbc: 'fb.1.1.CLICK' }), purchase())
    await runOfferPaidSideEffects(dbHolding(null), purchase())
    expect(recordContactIp).not.toHaveBeenCalled()
    expect(sendOfferPurchaseEmail).toHaveBeenCalledTimes(2)
  })

  it('records nothing when no contact could be linked', async () => {
    vi.mocked(linkOrCreateContactForPurchase).mockResolvedValue({ contactId: null })
    await runOfferPaidSideEffects(dbHolding(HELD), purchase())
    expect(recordContactIp).not.toHaveBeenCalled()
  })

  it('a row that could not be read records nothing and costs the buyer nothing', async () => {
    await expect(runOfferPaidSideEffects(dbHolding(HELD, { error: { code: 'XX000', message: 'boom' } }), purchase())).resolves.toBeUndefined()
    await expect(runOfferPaidSideEffects(dbHolding(HELD, { throws: true }), purchase())).resolves.toBeUndefined()
    expect(recordContactIp).not.toHaveBeenCalled()
    expect(sendOfferPurchaseEmail).toHaveBeenCalledTimes(2)
    expect(sendOfferPurchaseConversion).toHaveBeenCalledTimes(2)
  })

  it('still sends the receipt when the record fails', async () => {
    vi.mocked(recordContactIp).mockResolvedValueOnce(false)
    await expect(runOfferPaidSideEffects(dbHolding(HELD), purchase())).resolves.toBeUndefined()
    vi.mocked(recordContactIp).mockRejectedValueOnce(new Error('boom'))
    await expect(runOfferPaidSideEffects(dbHolding(HELD), purchase())).resolves.toBeUndefined()
    expect(sendOfferPurchaseEmail).toHaveBeenCalledTimes(2)
    expect(JSON.stringify(vi.mocked(logWarn).mock.calls)).not.toMatch(/203\.0\.113\.7|maeve@example\.test/)
  })
})
