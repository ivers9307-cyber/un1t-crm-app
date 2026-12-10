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

import { linkOrCreateContactForPurchase, notifyStaffOfPaidPurchase } from './sale-offers'
import { sendOfferPurchaseEmail } from './offer-purchase-emails'
import { sendOfferPurchaseConversion } from './offer-purchase-conversion'
import { placeContactNow } from './pipeline-place-now'
import { logWarn } from './log'
import { runOfferPaidSideEffects } from './offer-purchase-paid'

const STUDIO = 'loc-studio'
const db = { marker: 'db' }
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
