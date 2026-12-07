import { describe, it, expect, vi, beforeEach } from 'vitest'

const findOrCreateRaceContact = vi.fn(async () => 'contact-1')
vi.mock('./race-contact-linking', () => ({ findOrCreateRaceContact: (...a) => findOrCreateRaceContact(...a) }))
const writeContactTag = vi.fn(async () => ({ written: true }))
vi.mock('./contact-tags', () => ({ writeContactTag: (...a) => writeContactTag(...a) }))
const sendOpsAlert = vi.fn(async () => ({ channel: 'email' }))
vi.mock('./ops-alerts', () => ({ sendOpsAlert: (...a) => sendOpsAlert(...a) }))
const notifyNewSale = vi.fn(async () => ({ sent: true }))
vi.mock('./sale-alert', () => ({
  notifyNewSale: (...a) => notifyNewSale(...a),
  ringSaleAfterResponse: (fn) => fn().catch(() => {}),
}))

import {
  OFFER_SALE_TAG,
  offerIsOpen,
  offerIsUpcoming,
  offerHasDeadline,
  formatEuro,
  formatSaleDeadline,
  resolveOfferPurchaseByOrderId,
  markOfferPurchaseState,
  linkOrCreateContactForPurchase,
  notifyStaffOfPaidPurchase,
  staffClosingLine,
  isStandingOffer,
  oneLine,
} from './sale-offers'

beforeEach(() => {
  findOrCreateRaceContact.mockClear()
  writeContactTag.mockClear()
  sendOpsAlert.mockClear()
  notifyNewSale.mockClear()
  notifyNewSale.mockImplementation(async () => ({ sent: true }))
})

const openOffer = {
  active: true,
  starts_at: '2026-08-08T00:00:00Z',
  ends_at: '2026-08-11T22:59:59Z', // 23:59:59 Dublin (UTC+1)
}

describe('offerIsOpen', () => {
  it('true inside the window', () => {
    expect(offerIsOpen(openOffer, new Date('2026-08-09T12:00:00Z'))).toBe(true)
  })
  it('false when inactive', () => {
    expect(offerIsOpen({ ...openOffer, active: false }, new Date('2026-08-09T12:00:00Z'))).toBe(false)
  })
  it('false before starts_at', () => {
    expect(offerIsOpen(openOffer, new Date('2026-08-07T12:00:00Z'))).toBe(false)
  })
  it('false after ends_at (first second past midnight Monday Dublin)', () => {
    expect(offerIsOpen(openOffer, new Date('2026-08-11T23:00:00Z'))).toBe(false)
  })
  it('true at the final second', () => {
    expect(offerIsOpen(openOffer, new Date('2026-08-11T22:59:59Z'))).toBe(true)
  })
})

describe('offerIsUpcoming', () => {
  const o = { active: true, starts_at: '2026-11-23T00:00:00Z' }
  it('true just before starts_at, false at it', () => {
    expect(offerIsUpcoming(o, new Date('2026-11-22T23:59:59Z'))).toBe(true)
    expect(offerIsUpcoming(o, new Date('2026-11-23T00:00:00Z'))).toBe(false)
  })
  it('false when inactive', () => {
    expect(offerIsUpcoming({ ...o, active: false }, new Date('2026-11-01T00:00:00Z'))).toBe(false)
  })
  it('the sale tag is the Black Friday one', () => {
    expect(OFFER_SALE_TAG).toBe('offer-sale-bf-2026')
  })
})

describe('formatEuro', () => {
  it('whole euros, thousands separator, no cents', () => {
    expect(formatEuro(49700)).toBe('€497')
    expect(formatEuro(104400)).toBe('€1,044')
    expect(formatEuro(206800)).toBe('€2,068')
  })
})

describe('evergreen offers (gift cards, GIFTCARD.1)', () => {
  const evergreen = { active: true, starts_at: '2026-08-01T00:00:00Z', ends_at: null }

  // new Date(null) is the epoch, so an unguarded `now <= ends_at` closes an
  // evergreen offer instantly. This is the regression that guard exists for.
  it('is open indefinitely when ends_at is null', () => {
    expect(offerIsOpen(evergreen, new Date('2026-08-12T10:00:00Z'))).toBe(true)
    expect(offerIsOpen(evergreen, new Date('2035-01-01T00:00:00Z'))).toBe(true)
  })

  it('still respects starts_at and active', () => {
    expect(offerIsOpen(evergreen, new Date('2026-07-01T00:00:00Z'))).toBe(false)
    expect(offerIsOpen({ ...evergreen, active: false }, new Date('2026-09-01T00:00:00Z'))).toBe(false)
  })

  it('offerHasDeadline separates a timed sale from an evergreen product', () => {
    expect(offerHasDeadline(evergreen)).toBe(false)
    expect(offerHasDeadline({ ends_at: '2026-08-10T22:59:59Z' })).toBe(true)
  })
})

describe('formatSaleDeadline', () => {
  it('renders the Dublin wall-clock weekday/date/time, uppercased', () => {
    // 2026-08-10 23:59:59+01 (Dublin summer time) = 22:59:59Z
    expect(formatSaleDeadline('2026-08-10T22:59:59Z')).toBe('MONDAY 10 AUGUST, 23:59')
  })
  it('uses Dublin time, not UTC (an instant just past Dublin midnight is the NEXT day)', () => {
    expect(formatSaleDeadline('2026-08-10T23:30:00Z')).toBe('TUESDAY 11 AUGUST, 00:30')
  })
  it('honours uppercase:false for sentence copy', () => {
    expect(formatSaleDeadline('2026-08-10T22:59:59Z', { uppercase: false })).toBe('Monday 10 August, 23:59')
  })
  it('empty for missing or unparseable input', () => {
    expect(formatSaleDeadline(null)).toBe('')
    expect(formatSaleDeadline('not a date')).toBe('')
  })
})

describe('resolveOfferPurchaseByOrderId', () => {
  it('returns the row joined to its offer, null when absent', async () => {
    const row = { id: 'p1', state: 'created', offer: { id: 'o1', slug: '3-month-membership' } }
    const db = {
      from() { return this }, select() { return this }, eq() { return this },
      maybeSingle: async () => ({ data: row }),
    }
    expect(await resolveOfferPurchaseByOrderId(db, 'ord_1')).toEqual(row)
    db.maybeSingle = async () => ({ data: null })
    expect(await resolveOfferPurchaseByOrderId(db, 'ord_2')).toBeNull()
  })
})

function makeUpdateDb(updates) {
  return {
    from() { return this },
    update(u) { updates.push(u); return this },
    eq() { return this },
  }
}

describe('markOfferPurchaseState casOnState (REVPAY.3, the reconcile cron)', () => {
  function makeCasDb(rowsWritten) {
    const calls = []
    const b = {
      from() { return b },
      update(u) { calls.push(['update', u]); return b },
      eq(c, v) { calls.push(['eq', c, v]); return b },
      select() { return Promise.resolve({ data: rowsWritten, error: null }) },
    }
    return { db: b, calls }
  }
  it('writes only while the row still holds the state it was read in', async () => {
    const { db, calls } = makeCasDb([{ id: 'p1' }])
    const r = await markOfferPurchaseState({ db, purchase: { id: 'p1', state: 'created', paid_at: null }, providerState: 'completed', casOnState: true })
    expect(r).toEqual({ changed: true, state: 'paid' })
    expect(calls).toContainEqual(['eq', 'state', 'created'])
  })
  it('zero rows (the webhook settled it first) → no change, so no second set of side effects', async () => {
    const { db } = makeCasDb([])
    const r = await markOfferPurchaseState({ db, purchase: { id: 'p1', state: 'created', paid_at: null }, providerState: 'completed', casOnState: true })
    expect(r).toEqual({ changed: false, state: 'created' })
  })
})

describe('markOfferPurchaseState', () => {
  it('completed → paid, stamps paid_at', async () => {
    const updates = []
    const r = await markOfferPurchaseState({ db: makeUpdateDb(updates), purchase: { id: 'p1', state: 'created', paid_at: null }, providerState: 'completed' })
    expect(r).toEqual({ changed: true, state: 'paid' })
    expect(updates[0].state).toBe('paid')
    expect(updates[0].paid_at).toBeTruthy()
  })
  it('idempotent: already paid → no update, never downgrades', async () => {
    const updates = []
    const paid = { id: 'p1', state: 'paid', paid_at: '2026-08-08T10:00:00Z' }
    expect(await markOfferPurchaseState({ db: makeUpdateDb(updates), purchase: paid, providerState: 'completed' })).toEqual({ changed: false, state: 'paid' })
    expect(await markOfferPurchaseState({ db: makeUpdateDb(updates), purchase: paid, providerState: 'failed' })).toEqual({ changed: false, state: 'paid' })
    expect(updates).toHaveLength(0)
  })
  it('failed / cancelled map through; unknown states no-op', async () => {
    const updates = []
    const created = { id: 'p1', state: 'created', paid_at: null }
    expect((await markOfferPurchaseState({ db: makeUpdateDb(updates), purchase: created, providerState: 'failed' })).state).toBe('failed')
    expect((await markOfferPurchaseState({ db: makeUpdateDb(updates), purchase: created, providerState: 'cancelled' })).state).toBe('cancelled')
    expect(await markOfferPurchaseState({ db: makeUpdateDb(updates), purchase: created, providerState: 'processing' })).toEqual({ changed: false, state: 'created' })
    expect(updates.map((u) => u.state)).toEqual(['failed', 'cancelled'])
    expect(updates.every((u) => !u.paid_at)).toBe(true)
  })
})

const purchase = {
  id: 'p1', location_id: 'loc1', buyer_name: 'Jane Doe',
  buyer_email: 'Jane@Example.com', buyer_phone: '0871234567', amount_cents: 49700,
}

function makeContactDb({ existingTags = [] } = {}) {
  const updates = []
  const db = {
    _table: null,
    from(t) { this._table = t; return this },
    select() { return this },
    update(u) { updates.push({ table: this._table, patch: u }); return this },
    eq() { return this },
    maybeSingle: async () => ({ data: db._table === 'contacts' ? { tags: existingTags } : null }),
  }
  return { db, updates }
}

describe('linkOrCreateContactForPurchase', () => {
  it('delegates to findOrCreateRaceContact with restrictToOrg and links the purchase', async () => {
    const { db, updates } = makeContactDb()
    const r = await linkOrCreateContactForPurchase(db, purchase)
    expect(r.contactId).toBe('contact-1')
    expect(findOrCreateRaceContact).toHaveBeenCalledWith(expect.objectContaining({
      locationId: 'loc1', email: 'Jane@Example.com', name: 'Jane Doe', phone: '0871234567', restrictToOrg: true,
    }))
    expect(updates.some((u) => u.table === 'offer_purchases' && u.patch.contact_id === 'contact-1')).toBe(true)
  })
  it('tags BOTH systems: contact_tags row + contacts.tags array', async () => {
    const { db, updates } = makeContactDb({ existingTags: ['member'] })
    await linkOrCreateContactForPurchase(db, purchase)
    expect(writeContactTag).toHaveBeenCalledWith(db, expect.objectContaining({ contactId: 'contact-1', locationId: 'loc1', tag: OFFER_SALE_TAG }))
    const tagUpdate = updates.find((u) => u.table === 'contacts')
    expect(tagUpdate.patch.tags).toEqual(['member', OFFER_SALE_TAG])
  })
  it('does not duplicate an already-present array tag', async () => {
    const { db, updates } = makeContactDb({ existingTags: [OFFER_SALE_TAG] })
    await linkOrCreateContactForPurchase(db, purchase)
    expect(updates.find((u) => u.table === 'contacts')).toBeUndefined()
  })
  // STANDINGOFFER.1 — a standing offer's buyer is linked, never tagged as a sale buyer.
  it('tag: null links the purchase and writes no tag in either system', async () => {
    const { db, updates } = makeContactDb({ existingTags: ['member'] })
    const r = await linkOrCreateContactForPurchase(db, purchase, { tag: null })
    expect(r.contactId).toBe('contact-1')
    expect(updates.some((u) => u.table === 'offer_purchases' && u.patch.contact_id === 'contact-1')).toBe(true)
    expect(writeContactTag).not.toHaveBeenCalled()
    expect(updates.find((u) => u.table === 'contacts')).toBeUndefined()
  })
  it('no contact resolvable → returns null contactId, writes nothing', async () => {
    findOrCreateRaceContact.mockResolvedValueOnce(null)
    const { db, updates } = makeContactDb()
    const r = await linkOrCreateContactForPurchase(db, purchase)
    expect(r.contactId).toBeNull()
    expect(updates).toHaveLength(0)
    expect(writeContactTag).not.toHaveBeenCalled()
  })
})

describe('notifyStaffOfPaidPurchase', () => {
  const offer = { name: '3 Month Membership', bonus_headline: '+2 WEEKS FREE' }
  it('resolves the org from the location and sends an ops alert', async () => {
    const db = {
      from() { return this }, select() { return this }, eq() { return this },
      maybeSingle: async () => ({ data: { organization_id: 'org1', name: 'UN1T Stillorgan', membership_source: 'glofox' } }),
    }
    const r = await notifyStaffOfPaidPurchase(db, purchase, offer)
    expect(r.sent).toBe(true)
    expect(sendOpsAlert).toHaveBeenCalledWith(expect.objectContaining({
      organizationId: 'org1', locationId: 'loc1',
      subject: expect.stringContaining('3 Month Membership'),
    }), expect.objectContaining({ db }))
    const alert = sendOpsAlert.mock.calls[0][0]
    expect(alert.htmlBody).toContain('Jane Doe')
    expect(alert.htmlBody).toContain('€497')
    expect(alert.htmlBody).toContain('Glofox')
  })
  it('un1t_online purchase: staff copy says add the bonus there, no Glofox', async () => {
    const db = {
      from() { return this }, select() { return this }, eq() { return this },
      maybeSingle: async () => ({ data: { organization_id: 'org1', name: 'UN1T Hatch Street' } }),
    }
    await notifyStaffOfPaidPurchase(db, { ...purchase, payment_provider: 'un1t_online' }, offer)
    const html = sendOpsAlert.mock.calls[0][0].htmlBody
    expect(html).toContain('Add the bonus (+2 WEEKS FREE) there')
    expect(html).toContain('Already paid in un1t.online')
    expect(html).not.toContain('Glofox')
  })
  // BLACKFRIDAY.9 — escaped HTML, one-line subjects, a closing line per studio.
  const dbFor = (loc) => ({
    from() { return this }, select() { return this }, eq() { return this },
    maybeSingle: async () => ({ data: loc }),
  })
  it('escapes every interpolated field in the alert HTML', async () => {
    const db = dbFor({ organization_id: 'org1', name: 'UN1T <b>Hatch</b>', membership_source: 'un1t_online' })
    await notifyStaffOfPaidPurchase(db, {
      ...purchase, buyer_name: 'Eve <a href=x>click</a>', buyer_email: 'e<x>@example.com', buyer_phone: '<script>',
    }, { name: 'Pack <i>', bonus_headline: '+1 <u>' })
    const html = sendOpsAlert.mock.calls[0][0].htmlBody
    expect(html).not.toContain('<a href=x>')
    expect(html).toContain('Eve &lt;a href=x&gt;click&lt;/a&gt;')
    for (const raw of ['<x>', '<script>', '<i>', '<u>', '<b>Hatch']) expect(html).not.toContain(raw)
  })
  it('collapses newlines in the subject and push body', async () => {
    const db = dbFor({ organization_id: 'org1', name: 'UN1T Stillorgan', membership_source: 'glofox' })
    await notifyStaffOfPaidPurchase(db, { ...purchase, buyer_name: 'Jane\r\nBcc: x@y.z  Doe' }, { ...offer, name: '3 Month\nMembership' })
    const alert = sendOpsAlert.mock.calls[0][0]
    expect(alert.subject).toBe('NEW SALE: 3 Month Membership (€497) - Jane Bcc: x@y.z Doe')
    expect(alert.subject).not.toMatch(/[\r\n]/)
    expect(alert.pushBody).not.toMatch(/[\r\n]/)
  })
  it('a Hatch Revolut gift card says issue the gift card, never Glofox', async () => {
    const db = dbFor({ organization_id: 'org1', name: 'UN1T Hatch Street', membership_source: 'un1t_online' })
    await notifyStaffOfPaidPurchase(db, purchase, { ...offer, category: 'gift_card' })
    const html = sendOpsAlert.mock.calls[0][0].htmlBody
    expect(html).toContain('Issue the gift card, then mark the sale fulfilled in Approvals.')
    expect(html).not.toContain('Glofox')
  })
  it('staffClosingLine: un1t.online, gift card, Glofox and neutral', () => {
    expect(staffClosingLine({ payment_provider: 'un1t_online' }, offer, { membership_source: 'un1t_online' })).toMatch(/^Already paid in un1t.online/)
    expect(staffClosingLine({ payment_provider: 'revolut' }, { category: 'gift_card' }, { membership_source: 'glofox' })).toBe('Issue the gift card, then mark the sale fulfilled in Approvals.')
    expect(staffClosingLine({ payment_provider: 'revolut' }, { category: 'class_pack' }, { membership_source: 'glofox' })).toBe('Set them up in Glofox, then mark the sale fulfilled in Approvals.')
    expect(staffClosingLine({ payment_provider: 'revolut' }, { category: 'membership' }, { membership_source: 'un1t_online' })).toBe('Set them up, then mark the sale fulfilled in Approvals.')
    expect(staffClosingLine({ payment_provider: 'revolut' }, { category: 'membership' }, {})).toBe('Set them up, then mark the sale fulfilled in Approvals.')
  })
  // STANDINGOFFER.1 — a standing offer has no bonus for staff to add.
  it('a standing un1t.online offer tells staff there is nothing to add', async () => {
    const db = dbFor({ organization_id: 'org1', name: 'UN1T Hatch Street', membership_source: 'un1t_online' })
    await notifyStaffOfPaidPurchase(db, { ...purchase, payment_provider: 'un1t_online', un1t_transaction_id: 'tx1' },
      { name: 'Monthly Membership', bonus_headline: 'FIRST MONTH €99', ends_at: null })
    const html = sendOpsAlert.mock.calls[0][0].htmlBody
    expect(html).toContain('Already paid in un1t.online and on their account: nothing to add. Mark the sale fulfilled in Approvals.')
    expect(html).not.toContain('Add the bonus')
  })
  it('an offer whose end date was never read is not treated as standing', () => {
    // The Revolut path joins the offer without ends_at: unread is not "no end".
    expect(isStandingOffer({ name: 'x' })).toBe(false)
    expect(isStandingOffer(null)).toBe(false)
    expect(isStandingOffer({ ends_at: '2026-11-30T23:59:59Z' })).toBe(false)
    expect(isStandingOffer({ ends_at: null })).toBe(true)
    expect(staffClosingLine({ payment_provider: 'un1t_online' }, { bonus_headline: '+2 WEEKS FREE' }, {}))
      .toBe('Already paid in un1t.online. Add the bonus (+2 WEEKS FREE) there, then mark the sale fulfilled in Approvals.')
  })
  it('oneLine collapses whitespace and tolerates non-strings', () => {
    expect(oneLine(' a\n\tb  c ')).toBe('a b c')
    expect(oneLine(null)).toBe('')
  })
  // SALEALERT.1 — the owners-and-managers sale push, both rails.
  describe('sale alert push', () => {
    const db = dbFor({ organization_id: 'org1', name: 'UN1T Stillorgan', membership_source: 'glofox' })
    it('a paid Revolut offer rings the offer source, keyed on the purchase id', async () => {
      await notifyStaffOfPaidPurchase(db, { ...purchase, contact_id: 'c1' }, offer)
      expect(notifyNewSale).toHaveBeenCalledTimes(1)
      expect(notifyNewSale).toHaveBeenCalledWith(db, {
        source: 'offer', saleId: 'p1', locationId: 'loc1', itemName: '3 Month Membership',
        amountCents: 49700, buyerFirstName: 'Jane', locationName: 'UN1T Stillorgan', contactId: 'c1',
      })
    })
    it('a un1t.online offer rings the un1t source, keyed on the transaction id', async () => {
      await notifyStaffOfPaidPurchase(db, { ...purchase, payment_provider: 'un1t_online', un1t_transaction_id: '9981' }, offer)
      expect(notifyNewSale).toHaveBeenCalledWith(db, expect.objectContaining({ source: 'un1t', saleId: '9981' }))
    })
    it('a un1t.online offer with no transaction id does not ring under the wrong key', async () => {
      await notifyStaffOfPaidPurchase(db, { ...purchase, payment_provider: 'un1t_online' }, offer)
      expect(notifyNewSale).not.toHaveBeenCalled()
    })
    it('the ops alert drops its push fallback so the sale push is the only push', async () => {
      await notifyStaffOfPaidPurchase(db, purchase, offer)
      expect(sendOpsAlert.mock.calls[0][0].pushFallback).toBe(false)
    })
    it('a rejecting notifyNewSale leaves the result and the email unchanged', async () => {
      notifyNewSale.mockRejectedValueOnce(new Error('boom'))
      const r = await notifyStaffOfPaidPurchase(db, purchase, offer)
      expect(r).toEqual({ sent: true })
      expect(sendOpsAlert).toHaveBeenCalledTimes(1)
    })
    it('no organisation means no sale push either', async () => {
      await notifyStaffOfPaidPurchase(dbFor(null), purchase, offer)
      expect(notifyNewSale).not.toHaveBeenCalled()
    })
  })
  it('missing org → sent:false, no alert', async () => {
    const db = {
      from() { return this }, select() { return this }, eq() { return this },
      maybeSingle: async () => ({ data: null }),
    }
    expect((await notifyStaffOfPaidPurchase(db, purchase, offer)).sent).toBe(false)
    expect(sendOpsAlert).not.toHaveBeenCalled()
  })
})
