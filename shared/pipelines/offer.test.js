import { describe, it, expect } from 'vitest'
import { parseOfferConfig } from './offer-config.js'
import { stagesFor, classify, offerClaimLive, requiredFields, stages } from './offer.js'

const DAY = 86_400_000
const START = Date.parse('2026-11-01T10:00:00Z')
const claim = { start: START, end: START + 14 * DAY, source: 'trial_purchase' }
const cfg = (stageList, extra = {}) => parseOfferConfig({
  entry: { type: 'tag', values: ['x'] }, stages: stageList, ...extra,
}, { boardKey: 'o_b' }).config
const N = { role: 'new', slug: 'o_b_new', name: 'New' }
const F = { role: 'first_class', slug: 'o_b_first_class', name: '1st' }
const C2 = { role: 'class_n', slug: 'o_b_class_2', name: '2nd', count: 2 }
const D7 = { role: 'checkpoint', slug: 'o_b_day_7', name: 'Day 7', day: 7 }
const DONE = { role: 'done', slug: 'o_b_done', name: 'Done' }
const CONV = { role: 'converted', slug: 'o_b_converted', name: 'Conv' }
const full = cfg([N, F, C2, D7, DONE, CONV])

const attended = (n) => ({
  recent_bookings: Array.from({ length: n }, (_, i) => ({ attended: true, status: 'ATTENDED', time_start: Math.floor((START + (i + 1) * 3600_000) / 1000) })),
  last_attended_at: n ? new Date(START + n * 3600_000).toISOString() : null,
})

describe('offer module', () => {
  it('stagesForRowsAndOrder', () => {
    const rows = stagesFor(full)
    expect(rows.map((r) => r.slug)).toEqual(['o_b_new', 'o_b_first_class', 'o_b_class_2', 'o_b_day_7', 'o_b_done', 'o_b_converted'])
    expect(rows.map((r) => r.display_order)).toEqual([900, 901, 902, 903, 904, 905])
    expect(rows.map((r) => r.color)).toEqual(['#3B82F6', '#10B981', '#14B8A6', '#8B5CF6', '#F59E0B', '#059669'])
    expect(rows[2]).toMatchObject({ stage_role: 'class_n', role_config: { count: 2 }, is_dormant: false })
    expect(rows[3].role_config).toEqual({ day: 7 })
    expect(rows[0].role_config).toEqual({})
    expect(stages).toEqual([])
    expect(requiredFields).toEqual(expect.arrayContaining(['lead_source', 'last_lead_source', 'last_lead_source_at', 'glofox_membership_plan', 'recent_bookings']))
  })

  it('classifyWalksStages', () => {
    expect(classify({}, START + 1000, claim, full)).toBe('o_b_new')
    expect(classify(attended(1), START + DAY, claim, full)).toBe('o_b_first_class')
    expect(classify(attended(2), START + 2 * DAY, claim, full)).toBe('o_b_class_2')
    expect(classify(attended(2), START + 7 * DAY, claim, full)).toBe('o_b_day_7')
    expect(classify(attended(2), claim.end, claim, full)).toBe('o_b_done')
    expect(classify({ glofox_membership_status: 'member', ...attended(2) }, claim.end + DAY, claim, full)).toBe('o_b_converted')
    expect(classify({ pack_customer_at: new Date(claim.end).toISOString() }, claim.end + DAY, claim, full)).toBe('o_b_converted')
    expect(classify({ pack_customer_at: new Date(START + DAY).toISOString() }, START + 2 * DAY, claim, full)).toBe('o_b_new')
    expect(() => classify({}, START, null, full)).toThrow()
  })

  it('missingRolesFallThrough', () => {
    const small = cfg([N, F])
    expect(classify(attended(3), START + 8 * DAY, claim, small)).toBe('o_b_first_class')
    expect(classify({}, claim.end + DAY, claim, small)).toBe('o_b_new')
    expect(classify({ glofox_membership_status: 'member' }, claim.end + DAY, claim, small)).toBe('o_b_new')
    const noFirst = cfg([N, C2])
    expect(classify(attended(1), START + DAY, claim, noFirst)).toBe('o_b_new')
    const two = cfg([N, D7])
    expect(classify(attended(1), START + 8 * DAY, claim, two)).toBe('o_b_day_7')
  })

  it('claimLiveWindows', () => {
    const c = cfg([N], { quiet_days: 10, converted_window_days: 20 })
    expect(offerClaimLive(null, {}, START, c)).toBe(false)
    expect(offerClaimLive(claim, {}, claim.end + 9 * DAY, c)).toBe(true)
    expect(offerClaimLive(claim, {}, claim.end + 11 * DAY, c)).toBe(false)
    const act = { last_attended_at: new Date(claim.end + 5 * DAY).toISOString() }
    expect(offerClaimLive(claim, act, claim.end + 14 * DAY, c)).toBe(true)
    const conv = { glofox_membership_status: 'member', converted_at: new Date(claim.end + DAY).toISOString() }
    expect(offerClaimLive(claim, conv, claim.end + 20 * DAY, c)).toBe(true)
    expect(offerClaimLive(claim, conv, claim.end + 22 * DAY, c)).toBe(false)
  })
})

describe('OPENWEEK.8 — Done only for people who trained enough', () => {
  const DONE2 = { role: 'done', slug: 'o_b_done', name: 'Completed', min_classes: 2 }
  const board = cfg([N, F, DONE2, CONV])
  const after = claim.end + DAY

  it('after the end, 2 or more classes is Done', () => {
    expect(classify(attended(2), after, claim, board)).toBe('o_b_done')
    expect(classify(attended(3), after, claim, board)).toBe('o_b_done')
  })

  it('after the end, 0 or 1 class stays where it was', () => {
    expect(classify(attended(1), after, claim, board)).toBe('o_b_first_class')
    expect(classify(attended(0), after, claim, board)).toBe('o_b_new')
  })

  it('before the end, 2 classes is still Active', () => {
    expect(classify(attended(2), claim.start + DAY, claim, board)).toBe('o_b_first_class')
  })

  it('offerClaimEnd: a fixed end wins over the day count, never before the start', async () => {
    const { offerClaimEnd } = await import('./offer.js')
    const fixed = cfg([N, DONE2], { ends_at: '2026-11-30T00:00:00.000Z' })
    expect(offerClaimEnd(START, fixed)).toBe(Date.parse('2026-11-30T00:00:00.000Z'))
    expect(offerClaimEnd(START, board)).toBe(START + 14 * DAY)
    const past = cfg([N, DONE2], { ends_at: '2026-10-01T00:00:00.000Z' })
    expect(offerClaimEnd(START, past)).toBe(START + 14 * DAY)
  })
})

// PACKCONVERT.1 — a class pack BOUGHT since the offer's claim started is a
// conversion on an offer board too. A Class Pack stamp (pack_customer_at)
// inside the claim never counts, because the offer's own credits can set it;
// so before this, paying for a pack while the offer ran moved nobody to
// Converted. `promoHolder` below carries such a stamp.
describe('a class pack bought (PACKCONVERT.1)', () => {
  const iso = (ms) => new Date(ms).toISOString()
  const promoHolder = { glofox_membership_status: 'trial', trial_credits_remaining: 3, pack_customer_at: iso(START + 60_000) }

  it('bought since the claim started: the Converted column; bought before it: not', () => {
    expect(classify({ ...promoHolder, packs_bought_at: [iso(START + 5 * DAY)] }, START + 6 * DAY, claim, full)).toBe('o_b_converted')
    expect(classify({ ...promoHolder, packs_bought_at: [iso(START + 20 * DAY)] }, START + 21 * DAY, claim, full)).toBe('o_b_converted')
    expect(classify({ ...promoHolder, packs_bought_at: [iso(START - DAY)] }, START + 21 * DAY, claim, full)).toBe('o_b_done')
  })
  it('the promo credits alone convert nobody (the stamp inside the claim is the offer\'s own credits)', () => {
    expect(classify({ ...promoHolder, packs_bought_at: [iso(START + 20 * DAY)] }, START + 21 * DAY, claim, full)).toBe('o_b_converted')
    expect(classify({ ...promoHolder, packs_bought_at: [] }, START + 21 * DAY, claim, full)).toBe('o_b_done')
    expect(classify(promoHolder, START + 21 * DAY, claim, full)).toBe('o_b_done')
  })
  it('the claim stays live for the board\'s converted window from the purchase', () => {
    const boughtAt = START + 20 * DAY
    const c = { ...promoHolder, packs_bought_at: [iso(boughtAt)], last_attended_at: iso(boughtAt + 50 * DAY) }
    const days = full.converted_window_days
    expect(offerClaimLive(claim, c, boughtAt + days * DAY - 1, full)).toBe(true)
    expect(offerClaimLive(claim, c, boughtAt + days * DAY, full)).toBe(false)
  })
})
