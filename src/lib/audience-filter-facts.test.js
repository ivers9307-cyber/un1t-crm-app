// AUDFACTS.1 — the fact fields: current member, bought within, attended
// between, sent a campaign / broadcast.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { MEMBER_STATUSES } from './person-accounts'

import {
  resolveVirtualIdSets, applyAudienceFilter, applyAudienceFilterAsync, validateAudienceFilter, InvalidAudienceFilterError,
  AUDIENCE_FIELDS, VIRTUAL_FIELD_TYPES, AUDIENCE_ID_URL_BUDGET, idPredicateUrlLength,
} from './audience-filter'
import {
  classifyGlofoxInvoice, parseDateRange, currentMemberIds, buyerIds, attendedBetweenIds,
  campaignSentIds, broadcastSentIds, EMAIL_SENT_STATUSES, WHATSAPP_SENT_STATUSES, GLOFOX_MEMBER_STATUSES,
  smallGlofoxPackAmounts, MIN_PACK_CLASSES, contactListIds, classPackHolderIds,
} from './audience-fact-loaders'

const STILLORGAN = 'a0000000-0000-4000-8000-000000000001'
const HATCH = 'a0000000-0000-4000-8000-000000000002'
const ORG = 'b0000000-0000-4000-8000-000000000001'
const LOCATIONS = [
  { id: STILLORGAN, organization_id: ORG, membership_source: 'glofox', timezone: 'Europe/Dublin' },
  { id: HATCH, organization_id: ORG, membership_source: 'un1t_online', timezone: 'Europe/Dublin', settings: { pipelines: { paid_trial: { un1t_product_ids: ['prod-paid-trial'] } } } },
]

// A recording fake: `tables[name]` is (filters) => rows. Every chained call is
// recorded; a paged read answers on its first page; a bare await or
// maybeSingle answers with the same rows.
function fakeDb(tables) {
  const calls = []
  return {
    calls,
    from(table) {
      const c = { table, filters: [] }
      calls.push(c)
      const rows = () => (tables[table] ? tables[table](c.filters) : [])
      const b = {
        select: (cols) => { c.select = cols; return b },
        order: () => b,
        range: (from) => Promise.resolve({ data: from === 0 ? rows() : [], error: null }),
        maybeSingle: () => Promise.resolve({ data: rows()[0] ?? null, error: null }),
        then: (ok, fail) => Promise.resolve({ data: rows(), error: null }).then(ok, fail),
      }
      for (const op of ['eq', 'in', 'gte', 'lt', 'gt', 'not', 'is']) {
        b[op] = (...a) => { c.filters.push([op, ...a]); return b }
      }
      return b
    },
  }
}
const eqOf = (filters, col) => filters.find((f) => f[0] === 'eq' && f[1] === col)?.[2]
const locations = (filters) => {
  const id = eqOf(filters, 'id')
  const org = eqOf(filters, 'organization_id')
  if (id) return LOCATIONS.filter((l) => l.id === id)
  return LOCATIONS.filter((l) => l.organization_id === org)
}
const one = (field, op, value) => ({ logic: 'and', filters: [{ field, op, value }] })

describe('classifyGlofoxInvoice', () => {
  const inv = (subtypes, amount, name) => ({
    line_item_subtypes: subtypes, amount_cents: amount, raw_payload: { Payload: { line_items: [{ name }] } },
  })
  it('a lone paid upfront payment named as a class pack is a class pack', () => {
    expect(classifyGlofoxInvoice(inv('UPFRONT_PAYMENT', 51000, 'BLACK FRIDAY CLASS PACKS')))
      .toEqual({ membership: false, classPack: true, anything: true })
    expect(classifyGlofoxInvoice(inv('UPFRONT_PAYMENT', 20000, '20 Class Credits')).classPack).toBe(true)
  })
  it('a paid trial is a purchase but never a class pack or a membership', () => {
    expect(classifyGlofoxInvoice(inv('UPFRONT_PAYMENT', 3900, '1) The UN1T 14 Day Reset')))
      .toEqual({ membership: false, classPack: false, anything: true })
  })
  it('a free trial or open week claim is not a purchase at all', () => {
    expect(classifyGlofoxInvoice(inv('UPFRONT_PAYMENT', 0, '2) Black Friday Open Week.')))
      .toEqual({ membership: false, classPack: false, anything: false })
    expect(classifyGlofoxInvoice(inv('UPFRONT_PAYMENT', 0, 'Class Packs')).classPack).toBe(false)
  })
  it('the first payment of a subscription is a membership, even at €0 upfront', () => {
    expect(classifyGlofoxInvoice(inv('SUBSCRIPTION_PAYMENT,UPFRONT_PAYMENT', 9900, '2) The Monthly Membership')))
      .toEqual({ membership: true, classPack: false, anything: true })
    expect(classifyGlofoxInvoice(inv('SUBSCRIPTION_PAYMENT,UPFRONT_PAYMENT', 0, 'Black Friday 3 Month')).membership).toBe(true)
  })
  it('a renewal, a fee and a wallet top-up are not purchases', () => {
    expect(classifyGlofoxInvoice(inv('SUBSCRIPTION_RENEWAL', 20900, 'Subscription Renewal')).anything).toBe(false)
    expect(classifyGlofoxInvoice(inv('CUSTOM_CHARGE', 1000, 'No Show Fee')).anything).toBe(false)
    expect(classifyGlofoxInvoice(inv('WALLET_TOP_UP', 5000, 'Wallet Top Up')).anything).toBe(false)
  })
  // PACKSIZE.1 — "packs of 5 or more only" (Richard, 30 Nov 2026).
  it('a pack under five classes is a purchase but not a class pack', () => {
    const catalogue = [{ plans: [
      { type: 'num_classes', price: 25, credits: [{ num_sessions: 1 }] },
      { type: 'num_classes', price: 120, credits: [{ num_sessions: 5 }] },
      { type: 'num_classes', price: 510, credits: [{ num_sessions: 30 }] },
      { type: 'time', price: 25, credits: [] },
    ] }]
    const smallPackAmounts = smallGlofoxPackAmounts(catalogue)
    expect(MIN_PACK_CLASSES).toBe(5)
    expect([...smallPackAmounts]).toEqual([2500])
    expect(classifyGlofoxInvoice(inv('UPFRONT_PAYMENT', 2500, 'BLACK FRIDAY CLASS PACKS'), { smallPackAmounts }))
      .toEqual({ membership: false, classPack: false, anything: true })
    expect(classifyGlofoxInvoice(inv('UPFRONT_PAYMENT', 12000, 'BLACK FRIDAY CLASS PACKS'), { smallPackAmounts }).classPack).toBe(true)
    // An amount no catalogue plan explains (a discount) still counts as a pack.
    expect(classifyGlofoxInvoice(inv('UPFRONT_PAYMENT', 9900, 'Class Packs'), { smallPackAmounts }).classPack).toBe(true)
  })
  it('an amount that buys both a small and a large pack is not treated as small', () => {
    const catalogue = [{ plans: [
      { type: 'num_classes', price: 100, credits: [{ num_sessions: 4 }] },
      { type: 'num_classes', price: 100, credits: [{ num_sessions: 5 }] },
      { type: 'num_classes', price: 20, credits: [] },
    ] }]
    expect([...smallGlofoxPackAmounts(catalogue)]).toEqual([])
    expect([...smallGlofoxPackAmounts(null)]).toEqual([])
  })
  it('a paid drop-in class is a purchase', () => {
    expect(classifyGlofoxInvoice(inv('BOOK_CLASS', 2500, 'ARENA')).anything).toBe(true)
  })
})

describe('parseDateRange', () => {
  it('reads two real dates in order', () => {
    expect(parseDateRange('2026-11-23..2026-11-29')).toEqual({ from: '2026-11-23', to: '2026-11-29' })
    expect(parseDateRange(' 2026-11-23..2026-11-23 ')).toEqual({ from: '2026-11-23', to: '2026-11-23' })
  })
  it('refuses a reversed, unreal, overlong or malformed range', () => {
    for (const bad of ['2026-11-29..2026-11-23', '2026-02-31..2026-03-02', '2025-01-01..2026-11-29', '2026-11-23', '', null, '23/11/2026..29/11/2026']) {
      expect(parseDateRange(bad)).toBe(null)
    }
  })
})

describe('currentMemberIds', () => {
  const tables = {
    locations,
    contact_studios: (filters) => {
      const loc = eqOf(filters, 'location_id')
      const glofoxRead = filters.some((f) => f[1] === 'contacts.glofox_membership_type')
      if (glofoxRead) return loc === STILLORGAN ? [{ contact_id: 'glofox-member' }] : [{ contact_id: 'WRONG: glofox read at a un1t studio' }]
      return loc === HATCH ? [{ contact_id: 'hatch-member' }] : []
    },
  }
  it('here: a Glofox studio counts time memberships of people with a row at that studio', async () => {
    const db = fakeDb(tables)
    expect(await currentMemberIds(db, STILLORGAN, 'here')).toEqual(['glofox-member'])
    const glofoxRead = db.calls.find((c) => c.filters.some((f) => f[1] === 'contacts.glofox_membership_type'))
    expect(glofoxRead.filters).toContainEqual(['eq', 'location_id', STILLORGAN])
    expect(glofoxRead.filters).toContainEqual(['eq', 'contacts.glofox_membership_type', 'time'])
    expect(glofoxRead.filters).toContainEqual(['in', 'contacts.glofox_membership_status', ['member', 'credit_member']])
  })
  it('here: a un1t.online studio reads the membership on the studio row and never the Glofox columns', async () => {
    const db = fakeDb(tables)
    expect(await currentMemberIds(db, HATCH, 'here')).toEqual(['hatch-member'])
    expect(db.calls.some((c) => c.filters.some((f) => f[1] === 'contacts.glofox_membership_type'))).toBe(false)
  })
  it('anywhere: the union across the organisation', async () => {
    expect((await currentMemberIds(fakeDb(tables), HATCH, 'anywhere')).sort()).toEqual(['glofox-member', 'hatch-member'])
  })
  it('uses the same Glofox member statuses as the rest of the CRM', () => {
    expect([...GLOFOX_MEMBER_STATUSES]).toEqual([...MEMBER_STATUSES])
  })
  it('refuses an unknown scope', async () => {
    await expect(currentMemberIds(fakeDb(tables), HATCH, 'everywhere')).rejects.toThrow(/here.*anywhere/)
  })
})

// PACKHOLD.1 — unused credits from a paid class pack, and no membership.
describe('classPackHolderIds', () => {
  const tables = {
    locations,
    contact_studios: (filters) => {
      const loc = eqOf(filters, 'location_id')
      const credits = filters.some((f) => f[1] === 'contacts.trial_credits_remaining')
      const glofoxMembers = filters.some((f) => f[1] === 'contacts.glofox_membership_type' && f[0] === 'eq')
      if (credits) return loc === STILLORGAN ? [{ contact_id: 'g-holder' }] : [{ contact_id: 'WRONG: glofox credits read at a un1t studio' }]
      if (glofoxMembers) return []
      // un1t.online membership on the studio row
      return loc === HATCH ? [{ contact_id: 'u-member-with-credits' }] : []
    },
    un1t_clients: (filters) => (eqOf(filters, 'location_id') !== HATCH ? [] : [
      { id: 1, un1t_user_id: 'u1', contact_id: 'u-holder', credit_balance: 12, credit_unlimited: false },
      { id: 2, un1t_user_id: 'u2', contact_id: 'u-free-trial', credit_balance: 3, credit_unlimited: false },
      { id: 3, un1t_user_id: 'u3', contact_id: 'u-paid-trial', credit_balance: 5, credit_unlimited: false },
      { id: 4, un1t_user_id: 'u4', contact_id: 'u-member-with-credits', credit_balance: 4, credit_unlimited: false },
      { id: 5, un1t_user_id: 'u5', contact_id: 'u-unlimited', credit_balance: 99, credit_unlimited: true },
    ]),
    un1t_transactions: () => [
      { id: 1, un1t_user_id: 'u1', product_id: 'prod-pack', product_type: 'pack', amount_cents: 40000, remote_created_at: '2026-11-01T10:00:00Z' },
      { id: 2, un1t_user_id: 'u2', product_id: 'prod-free-trial', product_type: 'pack', amount_cents: 0, remote_created_at: '2026-11-01T10:00:00Z' },
      { id: 3, un1t_user_id: 'u3', product_id: 'prod-paid-trial', product_type: 'pack', amount_cents: 3900, remote_created_at: '2026-11-01T10:00:00Z' },
      { id: 4, un1t_user_id: 'u4', product_id: 'prod-pack', product_type: 'pack', amount_cents: 40000, remote_created_at: '2026-11-01T10:00:00Z' },
      { id: 5, un1t_user_id: 'u5', product_id: 'prod-pack', product_type: 'pack', amount_cents: 40000, remote_created_at: '2026-11-01T10:00:00Z' },
    ],
    un1t_products: () => [
      { un1t_id: 'prod-pack', type: 'one_time', price_cents: 40000 },
      { un1t_id: 'prod-paid-trial', type: 'one_time', price_cents: 3900 },
      { un1t_id: 'prod-free-trial', type: 'one_time', price_cents: 0 },
    ],
  }
  it('Glofox studio: a member-status person with a credit balance, on a pack or pay-as-you-go plan', async () => {
    const db = fakeDb(tables)
    expect(await classPackHolderIds(db, STILLORGAN, 'here')).toEqual(['g-holder'])
    const read = db.calls.find((c) => c.filters.some((f) => f[1] === 'contacts.trial_credits_remaining'))
    expect(read.filters).toContainEqual(['eq', 'location_id', STILLORGAN])
    expect(read.filters).toContainEqual(['in', 'contacts.glofox_membership_status', ['member', 'credit_member']])
    expect(read.filters).toContainEqual(['in', 'contacts.glofox_membership_type', ['num_classes', 'payg']])
    expect(read.filters).toContainEqual(['gt', 'contacts.trial_credits_remaining', 0])
  })
  it('un1t.online studio: a paid pack with credits left; never a trial, an unlimited balance or a current member', async () => {
    const db = fakeDb(tables)
    expect(await classPackHolderIds(db, HATCH, 'here')).toEqual(['u-holder'])
    expect(db.calls.some((c) => c.filters.some((f) => f[1] === 'contacts.trial_credits_remaining'))).toBe(false)
  })
  it('anywhere: the union across the organisation', async () => {
    expect((await classPackHolderIds(fakeDb(tables), HATCH, 'anywhere')).sort()).toEqual(['g-holder', 'u-holder'])
  })
  it('refuses an unknown scope', async () => {
    await expect(classPackHolderIds(fakeDb(tables), HATCH, 'everywhere')).rejects.toThrow(/here.*anywhere/)
  })
})

describe('buyerIds', () => {
  const NOW = Date.parse('2026-11-30T20:00:00Z')
  const tables = {
    locations,
    glofox_invoices: (filters) => (eqOf(filters, 'location_id') !== STILLORGAN ? [] : [
      { id: 1, contact_id: 'g-pack', amount_cents: 51000, line_item_subtypes: 'UPFRONT_PAYMENT', raw_payload: { Payload: { line_items: [{ name: 'BLACK FRIDAY CLASS PACKS' }] } } },
      { id: 2, contact_id: 'g-reset', amount_cents: 3900, line_item_subtypes: 'UPFRONT_PAYMENT', raw_payload: { Payload: { line_items: [{ name: '1) The UN1T 14 Day Reset' }] } } },
      { id: 3, contact_id: 'g-member', amount_cents: 9900, line_item_subtypes: 'SUBSCRIPTION_PAYMENT,UPFRONT_PAYMENT', raw_payload: { Payload: { line_items: [{ name: 'Monthly' }] } } },
      { id: 4, contact_id: 'g-renewal', amount_cents: 20900, line_item_subtypes: 'SUBSCRIPTION_RENEWAL', raw_payload: { Payload: { line_items: [{ name: 'Subscription Renewal' }] } } },
      { id: 5, contact_id: 'g-one-class', amount_cents: 2500, line_item_subtypes: 'UPFRONT_PAYMENT', raw_payload: { Payload: { line_items: [{ name: 'BLACK FRIDAY CLASS PACKS' }] } } },
    ]),
    glofox_memberships: () => [{ glofox_membership_id: 'm1', plans: [
      { type: 'num_classes', price: 25, credits: [{ num_sessions: 1 }] },
      { type: 'num_classes', price: 510, credits: [{ num_sessions: 30 }] },
    ] }],
    un1t_transactions: (filters) => (eqOf(filters, 'location_id') !== HATCH ? [] : [
      { id: 1, contact_id: 'u-pack', product_id: 'prod-pack', product_type: 'pack', type: 'one_time', amount_cents: 40000, refunded: false },
      { id: 2, contact_id: 'u-refunded', product_id: 'prod-pack', product_type: 'pack', type: 'one_time', amount_cents: 40000, refunded: true },
      { id: 3, contact_id: 'u-paid-trial', product_id: 'prod-paid-trial', product_type: 'pack', type: 'one_time', amount_cents: 3900, refunded: false },
      { id: 4, contact_id: 'u-free-trial', product_id: 'prod-free-trial', product_type: 'pack', type: 'one_time', amount_cents: 0, refunded: false },
      { id: 5, contact_id: 'u-member', product_id: 'prod-sub', product_type: 'subscription', type: 'sub_initial', amount_cents: 9900, refunded: false },
      { id: 6, contact_id: 'u-renewal', product_id: 'prod-sub', product_type: 'subscription', type: 'sub_renewal', amount_cents: 18900, refunded: false },
      { id: 7, contact_id: 'u-one-credit', product_id: 'prod-one-credit', product_type: 'pack', type: 'one_time', amount_cents: 2600, refunded: false },
      { id: 8, contact_id: 'u-deleted-product', product_id: 'prod-gone', product_type: 'pack', type: 'one_time', amount_cents: 12500, refunded: false },
    ]),
    un1t_products: () => [
      { un1t_id: 'prod-pack', type: 'one_time', price_cents: 40000, credits_per_period: 20 },
      { un1t_id: 'prod-one-credit', type: 'one_time', price_cents: 2600, credits_per_period: 1 },
      { un1t_id: 'prod-paid-trial', type: 'one_time', price_cents: 3900 },
      { un1t_id: 'prod-free-trial', type: 'one_time', price_cents: 0 },
    ],
    offer_purchases: (filters) => (eqOf(filters, 'location_id') !== HATCH ? [] : [
      { id: 1, contact_id: 'o-pack', sale_offers: { category: 'class_pack' } },
      { id: 2, contact_id: 'o-member', sale_offers: { category: 'membership' } },
      { id: 3, contact_id: 'o-gift', sale_offers: { category: 'gift_card' } },
    ]),
  }
  const run = (kind, loc = STILLORGAN) => buyerIds(fakeDb(tables), loc, kind, '21', { nowMs: NOW }).then((ids) => ids.sort())

  it('class pack: packs of five or more from every source and studio; a trial, a refund or a single class is never a pack', async () => {
    // u-deleted-product: a pack whose product can no longer be read still counts.
    expect(await run('class_pack')).toEqual(['g-pack', 'o-pack', 'u-deleted-product', 'u-pack'])
  })
  it('membership: new subscriptions only, never a renewal', async () => {
    expect(await run('membership')).toEqual(['g-member', 'o-member', 'u-member'])
  })
  it('anything: every paid purchase a person chose to make', async () => {
    expect(await run('anything')).toEqual(['g-member', 'g-one-class', 'g-pack', 'g-reset', 'o-gift', 'o-member', 'o-pack', 'u-deleted-product', 'u-member', 'u-one-credit', 'u-pack', 'u-paid-trial'])
  })
  it('is organisation wide: the same answer from either studio', async () => {
    expect(await run('class_pack', HATCH)).toEqual(await run('class_pack', STILLORGAN))
  })
  it('reads only paid rows since the window start', async () => {
    const db = fakeDb(tables)
    await buyerIds(db, STILLORGAN, 'membership', '21', { nowMs: NOW })
    const since = '2026-11-09T20:00:00.000Z'
    const glofox = db.calls.find((c) => c.table === 'glofox_invoices')
    expect(glofox.filters).toContainEqual(['eq', 'status', 'PAID'])
    expect(glofox.filters).toContainEqual(['gte', 'invoice_date', since])
    expect(db.calls.find((c) => c.table === 'un1t_transactions').filters).toContainEqual(['gte', 'remote_created_at', since])
    const offers = db.calls.find((c) => c.table === 'offer_purchases')
    expect(offers.filters).toContainEqual(['eq', 'state', 'paid'])
    expect(offers.filters).toContainEqual(['gte', 'paid_at', since])
  })
  it('only accepts the listed windows', async () => {
    await expect(buyerIds(fakeDb(tables), STILLORGAN, 'membership', '5')).rejects.toThrow(/7, 14, 21/)
  })
})

describe('attendedBetweenIds', () => {
  it('reads attended bookings at this studio between the two studio days', async () => {
    const db = fakeDb({ locations, class_bookings: () => [{ id: 1, contact_id: 'c1' }, { id: 2, contact_id: 'c1' }, { id: 3, contact_id: 'c2' }] })
    expect((await attendedBetweenIds(db, STILLORGAN, '2026-11-23..2026-11-29')).sort()).toEqual(['c1', 'c2'])
    const read = db.calls.find((c) => c.table === 'class_bookings')
    expect(read.filters).toContainEqual(['eq', 'location_id', STILLORGAN])
    expect(read.filters).toContainEqual(['eq', 'attended', true])
    // Dublin is on UTC in November: the range is local midnight to local midnight.
    expect(read.filters).toContainEqual(['gte', 'starts_at', '2026-11-23T00:00:00.000Z'])
    expect(read.filters).toContainEqual(['lt', 'starts_at', '2026-11-30T00:00:00.000Z'])
  })
  it('refuses a bad range before reading anything', async () => {
    const db = fakeDb({ locations })
    await expect(attendedBetweenIds(db, STILLORGAN, '2026-11-29..2026-11-23')).rejects.toThrow(/two dates/)
    expect(db.calls).toEqual([])
  })
})

describe('campaignSentIds / broadcastSentIds', () => {
  it('reads the recipients a campaign actually went to', async () => {
    const db = fakeDb({ campaigns: () => [{ id: 'camp', location_id: STILLORGAN }], campaign_recipients: () => [{ contact_id: 'c1' }, { contact_id: 'c2' }] })
    expect(await campaignSentIds(db, 'camp', STILLORGAN)).toEqual(['c1', 'c2'])
    expect(db.calls.find((c) => c.table === 'campaign_recipients').filters).toContainEqual(['in', 'status', EMAIL_SENT_STATUSES])
    expect(EMAIL_SENT_STATUSES).not.toContain('bounced')
  })
  it('reads the recipients a broadcast actually went to', async () => {
    const db = fakeDb({ whatsapp_broadcasts: () => [{ id: 'b', location_id: HATCH }], whatsapp_broadcast_recipients: () => [{ contact_id: 'c9' }] })
    expect(await broadcastSentIds(db, 'b', HATCH)).toEqual(['c9'])
    expect(db.calls.find((c) => c.table === 'whatsapp_broadcast_recipients').filters).toContainEqual(['in', 'status', WHATSAPP_SENT_STATUSES])
    expect(WHATSAPP_SENT_STATUSES).not.toContain('failed')
  })
  it("refuses another studio's campaign or broadcast, and never reads its recipients", async () => {
    const db = fakeDb({ campaigns: () => [{ id: 'camp', location_id: HATCH }], whatsapp_broadcasts: () => [{ id: 'b', location_id: HATCH }] })
    await expect(campaignSentIds(db, 'camp', STILLORGAN)).rejects.toThrow(/not at this studio/)
    await expect(broadcastSentIds(db, 'b', STILLORGAN)).rejects.toThrow(/not at this studio/)
    expect(db.calls.some((c) => c.table.endsWith('_recipients'))).toBe(false)
  })
})

describe('contactListIds (AUDLISTS.1)', () => {
  it('reads the members of one of this studio\'s saved lists', async () => {
    const db = fakeDb({ contact_lists: () => [{ id: 'list', location_id: HATCH }], contact_list_members: () => [{ contact_id: 'c1' }, { contact_id: 'c2' }] })
    expect(await contactListIds(db, 'list', HATCH)).toEqual(['c1', 'c2'])
    expect(db.calls.find((c) => c.table === 'contact_list_members').filters).toContainEqual(['eq', 'list_id', 'list'])
  })
  it("refuses another studio's list, and never reads its members", async () => {
    const db = fakeDb({ contact_lists: () => [{ id: 'list', location_id: HATCH }] })
    await expect(contactListIds(db, 'list', STILLORGAN)).rejects.toThrow(/not at this studio/)
    expect(db.calls.some((c) => c.table === 'contact_list_members')).toBe(false)
  })
})

// AUDLISTS.1 — a pasted `id in [...]` row used to go straight onto the request
// URL whatever its length. It now joins the id sets, so it is measured against
// the URL budget and travels in the POST body when it does not fit.
describe('a pasted id list is resolved with the id sets', () => {
  const uuid = (i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`
  const pasted = (ids) => ({ logic: 'and', filters: [{ field: 'id', op: 'in', value: ids }] })
  const recorder = () => {
    const seen = []
    const q = { in: (...a) => { seen.push(['in', ...a]); return q }, eq: (...a) => { seen.push(['eq', ...a]); return q }, or: () => q }
    return { q, seen }
  }

  it('a short list is one id predicate, applied once', async () => {
    const { q, seen } = recorder()
    await applyAudienceFilterAsync({ db: fakeDb({}), query: q, filter: pasted([uuid(1), uuid(2)]), locationId: HATCH })
    expect(seen).toEqual([['in', 'id', [uuid(1), uuid(2)]]])
  })

  it('a list too long for the URL goes through the scoped source, never onto the URL', async () => {
    const ids = Array.from({ length: 1600 }, (_, i) => uuid(i))
    expect(idPredicateUrlLength(ids)).toBeGreaterThan(AUDIENCE_ID_URL_BUDGET)
    const { q, seen } = recorder()
    const rebased = recorder()
    let rebasedWith = null
    await applyAudienceFilterAsync({
      db: fakeDb({}), query: q, filter: pasted(ids), locationId: HATCH,
      rebase: (sets) => { rebasedWith = sets; return rebased.q },
    })
    expect(seen).toEqual([])
    expect(rebased.seen).toEqual([])
    expect(rebasedWith.include.size).toBe(1600)
  })

  it('without a scoped source a long list is a clear error, not a hung request', async () => {
    const ids = Array.from({ length: 1600 }, (_, i) => uuid(i))
    await expect(applyAudienceFilterAsync({ db: fakeDb({}), query: recorder().q, filter: pasted(ids), locationId: HATCH }))
      .rejects.toThrow(/too many contacts \(1600\)/)
  })

  it('combines with a saved-list exclusion as one predicate', async () => {
    const db = fakeDb({ contact_lists: () => [{ id: uuid(900), location_id: HATCH }], contact_list_members: () => [{ contact_id: uuid(2) }] })
    const { q, seen } = recorder()
    const filter = { logic: 'and', filters: [{ field: 'id', op: 'in', value: [uuid(1), uuid(2), uuid(3)] }, { field: 'contact_list', op: 'neq', value: uuid(900) }] }
    await applyAudienceFilterAsync({ db, query: q, filter, locationId: HATCH })
    expect(seen).toEqual([['in', 'id', [uuid(1), uuid(3)]]])
  })

  it('an empty list matches nobody, and a value that is not a list is refused', async () => {
    const { q, seen } = recorder()
    await applyAudienceFilterAsync({ db: fakeDb({}), query: q, filter: pasted([]), locationId: HATCH })
    expect(seen).toEqual([['eq', 'id', '00000000-0000-0000-0000-000000000000']])
    await expect(applyAudienceFilterAsync({ db: fakeDb({}), query: recorder().q, filter: pasted('abc'), locationId: HATCH }))
      .rejects.toBeInstanceOf(InvalidAudienceFilterError)
  })

  it('the plain (sync) filter and OR logic still apply the row as a column predicate', () => {
    const { q, seen } = recorder()
    applyAudienceFilter(q, pasted([uuid(1)]))
    expect(seen).toEqual([['in', 'id', [uuid(1)]]])
  })
})

describe('the loaders stay off the provider clients (UN1TWRITE.8)', () => {
  // The audience filter is on the import path of the un1t.online refund card,
  // which may reach no Glofox or un1t.online module. tests/un1t-online-write-
  // guard.test.js walks that path; this pins the reason next to the code.
  it('audience-fact-loaders.js and pack-purchase-rules.js import no glofox or un1t-online module', () => {
    for (const file of ['audience-fact-loaders.js', 'pack-purchase-rules.js']) {
      const text = readFileSync(path.join(import.meta.dirname, file), 'utf8')
      const imports = [...text.matchAll(/(?:from|import\()\s*['"]([^'"]+)['"]/g)].map((m) => m[1])
      expect(imports.filter((i) => /glofox|un1t-online|paid-trial-products|person-accounts/.test(i)), file).toEqual([])
    }
  })
})

describe('the fact fields in an audience filter', () => {
  const FACTS = ['current_member', 'class_pack_holder', 'bought_membership_within', 'bought_class_pack_within', 'bought_anything_within', 'attended_between', 'campaign_sent', 'broadcast_sent', 'contact_list']
  const memberTables = { locations, contact_studios: (filters) => (eqOf(filters, 'location_id') === HATCH && !filters.some((f) => f[1] === 'contacts.glofox_membership_type') ? [{ contact_id: 'm1' }, { contact_id: 'm2' }] : []) }

  it('are virtual, eq / neq only, and carry a value hint for the agent tools', () => {
    for (const field of FACTS) {
      const cfg = AUDIENCE_FIELDS[field]
      expect(VIRTUAL_FIELD_TYPES.has(cfg.type), field).toBe(true)
      expect(cfg.ops).toEqual(['eq', 'neq'])
      expect(typeof cfg.valueHint).toBe('string')
    }
  })
  it('eq restricts the audience to the fact, neq removes it', async () => {
    const is = await resolveVirtualIdSets({ db: fakeDb(memberTables), filter: one('current_member', 'eq', 'here'), locationId: HATCH })
    expect([...is.include].sort()).toEqual(['m1', 'm2'])
    const isNot = await resolveVirtualIdSets({ db: fakeDb(memberTables), filter: one('current_member', 'neq', 'here'), locationId: HATCH })
    expect(isNot.include).toBe(null)
    expect([...isNot.exclude].sort()).toEqual(['m1', 'm2'])
  })
  it('two exclusions union; an inclusion has the exclusions taken out', async () => {
    const db = fakeDb({ ...memberTables, class_bookings: () => [{ id: 1, contact_id: 'm1' }, { id: 2, contact_id: 'visitor' }] })
    const sets = await resolveVirtualIdSets({
      db,
      filter: { logic: 'and', filters: [{ field: 'attended_between', op: 'eq', value: '2026-11-23..2026-11-29' }, { field: 'current_member', op: 'neq', value: 'anywhere' }] },
      locationId: HATCH,
    })
    expect([...sets.include]).toEqual(['visitor'])
    expect(sets.exclude.size).toBe(0)
  })
  it('accepts the day count as a number from an agent', async () => {
    const db = fakeDb({ locations })
    const sets = await resolveVirtualIdSets({ db, filter: one('bought_anything_within', 'neq', 21), locationId: HATCH })
    expect(sets.present).toBe(true)
    expect(() => validateAudienceFilter(one('bought_anything_within', 'neq', 21))).not.toThrow()
  })
  it('refuses a bad value when the filter is saved and when it is resolved', async () => {
    const bad = [['current_member', 'everywhere'], ['class_pack_holder', 'yes'], ['bought_class_pack_within', '5'], ['attended_between', '2026-11-29'], ['campaign_sent', ''], ['broadcast_sent', '  '], ['contact_list', '']]
    for (const [field, value] of bad) {
      expect(() => validateAudienceFilter(one(field, 'neq', value)), field).toThrow(InvalidAudienceFilterError)
      await expect(resolveVirtualIdSets({ db: fakeDb({ locations }), filter: one(field, 'neq', value), locationId: HATCH }), field)
        .rejects.toBeInstanceOf(InvalidAudienceFilterError)
    }
  })
  it('a failed read is an error, never an empty exclusion', async () => {
    const db = fakeDb({ locations })
    db.from = () => { throw new Error('connection reset') }
    const err = await resolveVirtualIdSets({ db, filter: one('current_member', 'neq', 'here'), locationId: HATCH }).catch((e) => e)
    expect(err).toBeInstanceOf(InvalidAudienceFilterError)
    expect(err.message).toMatch(/current_member lookup failed: connection reset/)
    // AUDREFUSE.1 — marked as a failed READ: its database text is not for the person.
    expect(err.lookupFailed).toBe(true)
  })

  // AUDREFUSE.1 — what the person can fix is said plainly, and is not a failed read.
  it("a list, campaign or broadcast that is not at this studio is refused in a sentence", async () => {
    const ID = '11111111-1111-4111-8111-111111111111'
    const cases = [
      ['contact_list', { contact_lists: () => [] }, 'The contact_list filter cannot be used: that list is not at this studio.'],
      ['campaign_sent', { campaigns: () => [{ id: ID, location_id: STILLORGAN }] }, 'The campaign_sent filter cannot be used: that campaign is not at this studio.'],
      ['broadcast_sent', { whatsapp_broadcasts: () => [] }, 'The broadcast_sent filter cannot be used: that broadcast is not at this studio.'],
    ]
    for (const [field, tables, sentence] of cases) {
      const err = await resolveVirtualIdSets({ db: fakeDb(tables), filter: one(field, 'neq', ID), locationId: HATCH }).catch((e) => e)
      expect(err, field).toBeInstanceOf(InvalidAudienceFilterError)
      expect(err.message, field).toBe(sentence)
      expect(err.lookupFailed, field).toBe(false)
    }
  })
  it('a list, campaign or broadcast value that is not an id is refused before the database is asked', async () => {
    for (const field of ['contact_list', 'campaign_sent', 'broadcast_sent']) {
      const db = fakeDb({})
      const err = await resolveVirtualIdSets({ db, filter: one(field, 'eq', 'Sale buyers'), locationId: HATCH }).catch((e) => e)
      expect(err, field).toBeInstanceOf(InvalidAudienceFilterError)
      expect(err.lookupFailed, field).toBe(false)
      expect(db.calls, field).toEqual([])
      expect(() => validateAudienceFilter(one(field, 'eq', 'Sale buyers')), field).toThrow(InvalidAudienceFilterError)
    }
  })
  it('an ordinary filter mistake is not marked as a failed read', () => {
    let err
    try { validateAudienceFilter(one('no_such_field', 'eq', 'x')) } catch (e) { err = e }
    expect(err).toBeInstanceOf(InvalidAudienceFilterError)
    expect(err.lookupFailed).toBe(false)
  })
  // AUDONCE.1 — a caller that already resolved the fields passes them in.
  it('uses the sets a caller resolved, with no second lookup', async () => {
    const db = { from: () => { throw new Error('must not look anything up') } }
    const seen = []
    const query = { in: (col, ids) => { seen.push(['in', col, ids]); return query }, eq: () => query, or: () => query }
    const virtualSets = { include: new Set(['c1', 'c2']), exclude: new Set(), present: true }
    await applyAudienceFilterAsync({ db, query, filter: one('current_member', 'eq', 'here'), locationId: HATCH, virtualSets })
    expect(seen).toEqual([['in', 'id', ['c1', 'c2']]])
  })
  it('are never applied as columns, and refuse OR logic and groups like the other virtual fields', () => {
    const q = { eq: () => { throw new Error('should not be a column') }, or: () => { throw new Error('should not be a column') } }
    for (const field of FACTS) {
      const value = AUDIENCE_FIELDS[field].type === 'attended_between' ? '2026-11-23..2026-11-29' : (field === 'current_member' || field === 'class_pack_holder') ? 'here' : '21'
      expect(() => applyAudienceFilter(q, one(field, 'eq', value)), field).not.toThrow()
      expect(() => applyAudienceFilter(q, { logic: 'or', filters: [{ field, op: 'eq', value }, { field: 'email', op: 'eq', value: 'x' }] }), field)
        .toThrow(InvalidAudienceFilterError)
      expect(() => applyAudienceFilter(q, { logic: 'and', filters: [{ group: { logic: 'or', filters: [{ field, op: 'eq', value }] } }] }), field)
        .toThrow(InvalidAudienceFilterError)
    }
  })
})
