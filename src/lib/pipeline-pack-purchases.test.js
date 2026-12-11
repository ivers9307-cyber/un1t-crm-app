// PACKCONVERT.1 — the class packs a studio's own record says a person bought,
// for the boards of a studio that reads contacts (Stillorgan, the offers page).
import { describe, it, expect } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'
import {
  loadPackPurchasesForContact, loadPackPurchasesForLocation, withPackPurchases, PACK_PURCHASES_UNREADABLE,
} from './pipeline-pack-purchases.js'
import { classifyContact } from '../../shared/pipeline-classifier.js'

const STUDIO = 'a0000000-0000-4000-8000-000000000001'
const OTHER = 'a0000000-0000-4000-8000-000000000002'
const MAEVE = 'c0000000-0000-4000-8000-000000000001'
const CONOR = 'c0000000-0000-4000-8000-000000000002'
const PACK = 'f0000000-0000-4000-8000-000000000001'
const MEMBERSHIP = 'f0000000-0000-4000-8000-000000000002'
const GIFT = 'f0000000-0000-4000-8000-000000000003'
const OTHER_PACK = 'f0000000-0000-4000-8000-000000000004'

const OFFERS = [
  { id: PACK, location_id: STUDIO, slug: 'pack-20', category: 'class_pack', name: '20 Class Pack' },
  { id: MEMBERSHIP, location_id: STUDIO, slug: 'six-weeks', category: 'membership', name: '6 weeks' },
  { id: GIFT, location_id: STUDIO, slug: 'gift', category: 'gift_card', name: 'Gift card' },
  { id: OTHER_PACK, location_id: OTHER, slug: 'pack-10', category: 'class_pack', name: '10 Class Pack' },
]
let n = 0
const purchase = (over = {}) => ({
  id: `e0000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
  offer_id: PACK, location_id: STUDIO, contact_id: MAEVE, state: 'paid', paid_at: '2026-11-28T10:00:00.000Z', ...over,
})
const dbWith = (purchases, errors) => createFakeDb({ tables: { sale_offers: OFFERS, offer_purchases: purchases }, errors })

describe('loadPackPurchasesForContact', () => {
  it('lists a paid class pack by the time it was paid, oldest first', async () => {
    const db = dbWith([
      purchase({ paid_at: '2026-11-28T10:00:00.000Z' }),
      purchase({ paid_at: '2026-08-10T09:00:00.000Z' }),
    ])
    expect(await loadPackPurchasesForContact(db, { locationId: STUDIO, contactId: MAEVE }))
      .toEqual({ ok: true, boughtAt: ['2026-08-10T09:00:00.000Z', '2026-11-28T10:00:00.000Z'] })
  })

  it('a membership offer or a gift card is not a class pack', async () => {
    const db = dbWith([purchase({ offer_id: MEMBERSHIP }), purchase({ offer_id: GIFT })])
    expect(await loadPackPurchasesForContact(db, { locationId: STUDIO, contactId: MAEVE })).toEqual({ ok: true, boughtAt: [] })
  })

  it('a checkout that was started, failed or cancelled is not a purchase', async () => {
    const db = dbWith([
      purchase({ state: 'created', paid_at: null }), purchase({ state: 'failed', paid_at: null }), purchase({ state: 'cancelled', paid_at: null }),
    ])
    expect(await loadPackPurchasesForContact(db, { locationId: STUDIO, contactId: MAEVE })).toEqual({ ok: true, boughtAt: [] })
  })

  it('another person\'s pack, and a pack bought at another studio, are not this card\'s', async () => {
    const db = dbWith([
      purchase({ contact_id: CONOR }),
      purchase({ location_id: OTHER, offer_id: OTHER_PACK }),
    ])
    expect(await loadPackPurchasesForContact(db, { locationId: STUDIO, contactId: MAEVE })).toEqual({ ok: true, boughtAt: [] })
  })

  it('a paid row with no readable time cannot date a conversion and is left out', async () => {
    const db = dbWith([purchase({ paid_at: null }), purchase({ paid_at: '2026-11-28T10:00:00.000Z' })])
    expect(await loadPackPurchasesForContact(db, { locationId: STUDIO, contactId: MAEVE }))
      .toEqual({ ok: true, boughtAt: ['2026-11-28T10:00:00.000Z'] })
  })

  it('a read that fails is "could not tell", never "bought nothing"', async () => {
    const db = dbWith([purchase()], { offer_purchases: { select: { message: 'connection reset' } } })
    const res = await loadPackPurchasesForContact(db, { locationId: STUDIO, contactId: MAEVE })
    expect(res).toMatchObject({ ok: false, reason: PACK_PURCHASES_UNREADABLE })
    expect(res.boughtAt).toBeUndefined()
  })

  it('scopes the read to the studio and the person', async () => {
    const db = dbWith([purchase()])
    await loadPackPurchasesForContact(db, { locationId: STUDIO, contactId: MAEVE })
    const call = db.calls.find((c) => c.table === 'offer_purchases')
    expect(call.filters).toEqual(expect.arrayContaining([
      { column: 'location_id', op: 'eq', value: STUDIO },
      { column: 'contact_id', op: 'eq', value: MAEVE },
      { column: 'state', op: 'eq', value: 'paid' },
    ]))
  })

  it('with no studio or no person there is nothing to read, and nothing is read', async () => {
    const db = dbWith([purchase()])
    expect(await loadPackPurchasesForContact(db, { locationId: null, contactId: MAEVE })).toEqual({ ok: true, boughtAt: [] })
    expect(await loadPackPurchasesForContact(db, { locationId: STUDIO, contactId: null })).toEqual({ ok: true, boughtAt: [] })
    expect(db.calls).toEqual([])
  })
})

describe('loadPackPurchasesForLocation', () => {
  it('groups every buyer\'s class packs at the studio, oldest first, in one paged read', async () => {
    const db = dbWith([
      purchase({ contact_id: MAEVE, paid_at: '2026-11-28T10:00:00.000Z' }),
      purchase({ contact_id: MAEVE, paid_at: '2026-11-02T10:00:00.000Z' }),
      purchase({ contact_id: CONOR, paid_at: '2026-11-03T10:00:00.000Z' }),
      purchase({ contact_id: CONOR, offer_id: MEMBERSHIP }),
      purchase({ contact_id: null }),
      purchase({ location_id: OTHER, offer_id: OTHER_PACK, contact_id: CONOR }),
      purchase({ contact_id: CONOR, state: 'created', paid_at: null }),
    ])
    const res = await loadPackPurchasesForLocation(db, { locationId: STUDIO })
    expect(res.ok).toBe(true)
    expect([...res.boughtAtByContact.entries()]).toEqual([
      [MAEVE, ['2026-11-02T10:00:00.000Z', '2026-11-28T10:00:00.000Z']],
      [CONOR, ['2026-11-03T10:00:00.000Z']],
    ])
    expect(db.calls.filter((c) => c.table === 'offer_purchases')).toHaveLength(1)
  })

  it('a read that fails is "could not tell"', async () => {
    const db = dbWith([purchase()], { offer_purchases: { select: { message: 'timeout' } } })
    const res = await loadPackPurchasesForLocation(db, { locationId: STUDIO })
    expect(res).toMatchObject({ ok: false, reason: PACK_PURCHASES_UNREADABLE })
    expect(res.boughtAtByContact).toBeUndefined()
  })

  it('with no studio there is nothing to read', async () => {
    const db = dbWith([purchase()])
    const res = await loadPackPurchasesForLocation(db, { locationId: null })
    expect(res.ok).toBe(true)
    expect(res.boughtAtByContact.size).toBe(0)
    expect(db.calls).toEqual([])
  })
})

describe('withPackPurchases', () => {
  const NOW = Date.parse('2026-12-01T12:00:00.000Z')
  const trialDone = {
    glofox_membership_status: 'trial', joined_at: '2026-11-10T12:00:00.000Z', last_attended_at: '2026-11-27T12:00:00.000Z',
    trial_credits_remaining: 0,
    recent_bookings: [1, 2, 3].map((d) => ({ status: 'BOOKED', attended: true, time_start: Math.floor((NOW - d * 5 * 86_400_000) / 1000) })),
  }

  it('attaches the purchases the classifier reads, without touching the contact', async () => {
    const db = dbWith([purchase()])
    const { boughtAt } = await loadPackPurchasesForContact(db, { locationId: STUDIO, contactId: MAEVE })
    const input = withPackPurchases(trialDone, boughtAt)
    expect(input).toEqual({ ...trialDone, packs_bought_at: ['2026-11-28T10:00:00.000Z'] })
    expect(trialDone.packs_bought_at).toBeUndefined()
    expect(classifyContact(trialDone, NOW)).toBe('trial_done')
    expect(classifyContact(input, NOW)).toBe('converted')
  })

  it('nothing bought, or a list that is not a list, attaches an empty list', () => {
    expect(withPackPurchases(trialDone, []).packs_bought_at).toEqual([])
    expect(withPackPurchases(trialDone, undefined).packs_bought_at).toEqual([])
    expect(withPackPurchases(null, null)).toEqual({ packs_bought_at: [] })
  })
})
